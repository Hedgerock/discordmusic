import {
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { BackendLogFiles } from "@discordmusic/adapters/diagnostics/backend-log-files.js";
import { BackendMetrics } from "@discordmusic/adapters/diagnostics/backend-metrics.js";
import { startMetricsReporter } from "@discordmusic/adapters/diagnostics/metrics-reporter.js";
import { deferred } from "../support/session-fixture.js";

function directory() {
    const root = mkdtempSync(join(tmpdir(), "music-metrics-"));

    onTestFinished(() => rmSync(root, { recursive: true, force: true }));

    return root;
}

describe("Local playback metrics", () => {
    it("should_write_only_aggregate_youtube_usage_to_the_local_snapshot", async () => {
        //given
        const root = directory();
        const files = new BackendLogFiles(root);
        const metrics = new BackendMetrics();
        const usage = metrics.enableYoutubeUsage(500);

        usage.observe("playlistItems.list")()(null);
        usage.observe("videos.list")()("YOUTUBE_QUOTA_EXCEEDED");

        //when
        await files.writeMetrics(metrics.snapshot());
        const json = readFileSync(join(root, "metrics.json"), "utf8");

        //then
        expect(JSON.parse(json)).toMatchObject({
            youtubeDataApi: {
                source: "backend_process_estimate",
                configuredDailyLimit: 500,
                estimatedUnits: 2,
                requests: { "playlistItems.list": 1, "videos.list": 1 },
                outcomes: { received: 1, quotaExceeded: 1 },
            },
            failures: { source: 0, playback: 0 },
        });
        expect(json).not.toMatch(
            /YOUTUBE_QUOTA_EXCEEDED|guildId|playlistId|remaining|percent/i,
        );
    });

    it("should_record_only_first_playing_per_attempt_when_starts_overlap_or_resume", () => {
        //given
        let now = 10;
        const metrics = new BackendMetrics(() => now);
        const first = metrics.measureStart();

        now = 30;
        const other = metrics.measureStart();

        metrics.measureStart();
        expect(metrics.snapshot().startup).toEqual({
            count: 0,
            meanMs: null,
            maxMs: null,
            lastMs: null,
        });

        //when
        now = 50;
        other();
        now = 100;
        first();
        now = 10_000;
        other();
        first();

        //then
        expect(metrics.snapshot().startup).toEqual({
            count: 2,
            meanMs: 55,
            maxMs: 90,
            lastMs: 90,
        });
    });

    it("should_age_out_failures_by_second_without_resetting_process_totals_when_idle", () => {
        //given
        let now = 0;
        const metrics = new BackendMetrics(() => now);

        metrics.observe("source.skipped");
        metrics.observe("source.failed");
        now = 1000;
        metrics.observe("playback.failed");
        metrics.observe("discord.disconnected");

        //when
        now = 59_999;
        expect(metrics.snapshot().failures.last60s).toBe(3);
        now = 60_000;
        expect(metrics.snapshot().failures.last60s).toBe(1);
        now = 61_000;

        //then
        expect(metrics.snapshot().failures).toEqual({
            skipped: 1,
            source: 1,
            playback: 1,
            last60s: 0,
        });
        expect(new BackendMetrics().snapshot().failures).toEqual({
            skipped: 0,
            source: 0,
            playback: 0,
            last60s: 0,
        });
    });

    it("should_replace_one_snapshot_and_keep_it_through_daily_rotation", async () => {
        //given
        const root = directory();
        const files = new BackendLogFiles(root);
        const metrics = new BackendMetrics();

        await files.writeMetrics(metrics.snapshot());
        metrics.observe("backend.ready");
        metrics.sessionStarted();
        const latest = metrics.snapshot();

        //when
        await files.writeMetrics(latest);
        await files.prune("2030-01-01T00:00:00.000Z");

        //then
        expect(readdirSync(root)).toEqual(["metrics.json"]);
        expect(
            JSON.parse(readFileSync(join(root, "metrics.json"), "utf8")),
        ).toEqual({
            schema: 1,
            timestamp: latest.timestamp,
            backend: "running",
            discord: "connected",
            disconnects: 0,
            activeSessions: 1,
            sessionCleanupFailures: 0,
            failures: { skipped: 0, source: 0, playback: 0, last60s: 0 },
            startup: { count: 0, meanMs: null, maxMs: null, lastMs: null },
        });
    });

    it("should_remove_temporary_output_when_snapshot_replacement_fails", async () => {
        //given
        const root = directory();
        const files = new BackendLogFiles(root);

        mkdirSync(join(root, "metrics.json"));

        //when
        await expect(
            files.writeMetrics(new BackendMetrics().snapshot()),
        ).rejects.toThrow();

        //then
        expect(readdirSync(root)).toEqual(["metrics.json"]);
    });

    it("should_skip_busy_ticks_and_flush_final_state_once_when_shutdown_overlaps_a_write", async () => {
        //given
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const gate = deferred<void>();
        const metrics = new BackendMetrics();
        const save = vi.fn(async () => gate.promise);
        const close = startMetricsReporter(metrics, save);

        //when
        metrics.observe("backend.ready");
        await vi.advanceTimersByTimeAsync(60_000);
        expect(save).toHaveBeenCalledTimes(1);
        metrics.observe("backend.stopped");
        const closing = close();

        expect(close()).toBe(closing);
        gate.resolve();
        await closing;
        await vi.advanceTimersByTimeAsync(10_000);

        //then
        expect(save).toHaveBeenCalledTimes(2);
        expect(save).toHaveBeenLastCalledWith(
            expect.objectContaining({ backend: "stopped" }),
        );
        expect(vi.getTimerCount()).toBe(0);
    });

    it("should_retry_on_schedule_and_warn_once_without_private_errors_when_storage_recovers", async () => {
        //given
        vi.useFakeTimers();
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

        onTestFinished(() => {
            vi.useRealTimers();
            warn.mockRestore();
        });
        const metrics = new BackendMetrics();
        const save = vi
            .fn<() => Promise<void>>()
            .mockRejectedValueOnce(new Error("secret-token"))
            .mockRejectedValueOnce(new Error("secret-path"))
            .mockResolvedValue(undefined);
        const close = startMetricsReporter(metrics, save);

        //when
        metrics.observe("backend.ready");
        metrics.observe("source.failed");
        await vi.advanceTimersByTimeAsync(10_000);
        expect(save).toHaveBeenCalledTimes(3);
        expect(save).toHaveBeenLastCalledWith(
            expect.objectContaining({
                backend: "running",
                failures: { skipped: 0, source: 1, playback: 0, last60s: 1 },
            }),
        );
        await close();

        //then
        expect(warn).toHaveBeenCalledOnce();
        expect(JSON.stringify(warn.mock.calls)).not.toContain("secret");
    });
});
