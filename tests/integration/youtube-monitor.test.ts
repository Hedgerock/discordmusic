import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { BackendLogFiles } from "@discordmusic/adapters/diagnostics/backend-log-files.js";
import { BackendMetrics } from "@discordmusic/adapters/diagnostics/backend-metrics.js";
import { YoutubeDataUsage } from "@discordmusic/adapters/diagnostics/youtube-data-usage.js";
import {
    trackYoutubeUsage,
    youtubeReport,
} from "@discordmusic/monitor-youtube.js";

const at = Date.parse("2026-03-09T06:59:50Z");

function snapshot(now = at) {
    const usage = new YoutubeDataUsage(null, () => now);

    usage.observe("playlistItems.list")()(null);

    return {
        schema: 1,
        timestamp: new Date(now).toISOString(),
        backend: "running",
        youtubeDataApi: usage.snapshot(),
    };
}

describe("local YouTube monitor", () => {
    it("should_show_only_safe_fields_from_the_backend_snapshot_without_loading_credentials", async () => {
        //given
        const cwd = mkdtempSync(join(tmpdir(), "youtube-monitor-"));

        onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
        const files = new BackendLogFiles(join(cwd, "logs", "backend"));
        const metrics = new BackendMetrics();

        metrics.observe("backend.ready");
        metrics.enableYoutubeUsage(2345).observe("videos.list")()(
            "YOUTUBE_QUOTA_EXCEEDED",
        );
        const input = metrics.snapshot();

        Object.assign(input.youtubeDataApi!.outcomes, {
            privateField: "private-value",
        });
        Object.assign(input.youtubeDataApi!, { secret: "private-key" });
        writeFileSync(join(cwd, ".env"), "YOUTUBE_DATA_DAILY_LIMIT=998877\n");
        await files.writeMetrics(input);

        //when
        const output = execFileSync(
            process.execPath,
            [resolve("src/monitor-youtube.ts"), "--once"],
            {
                encoding: "utf8",
                cwd,
                windowsHide: true,
                timeout: 8000,
            },
        );

        //then
        expect(JSON.parse(output)).toMatchObject({
            status: "ready",
            source: "backend_process_estimate",
            estimatedUnits: 1,
            configuredDailyLimit: 2345,
            outcomes: { quotaExceeded: 1 },
        });
        expect(output).not.toMatch(/private|secret|998877|percent|remaining/i);
        expect(readdirSync(join(cwd, "logs"))).toEqual(["backend"]);
    });

    it.each([
        ["missing usage", { youtubeDataApi: undefined }, "no_data"],
        ["unsupported schema", { schema: 2 }, "invalid"],
        ["stopped backend", { backend: "stopped" }, "inactive"],
        [
            "old report",
            { timestamp: new Date(at - 30_001).toISOString() },
            "stale",
        ],
        [
            "future report",
            { timestamp: new Date(at + 30_000).toISOString() },
            "stale",
        ],
    ] as const)("should_withhold_usage_for_%s", (_, change, status) => {
        //when
        const report = youtubeReport(
            JSON.stringify({ ...snapshot(), ...change }),
            at,
        );

        //then
        expect(report).toEqual({ status });
    });

    it.each([
        { source: "cloud" },
        { pending: -1 },
        { configuredDailyLimit: 0 },
        { configuredDailyLimit: "10000" },
        { observedSince: "2026-03-09T07:00:00.000Z" },
        { nextResetAt: "2026-03-09T08:00:00.000Z" },
        { pacificDate: "2025-01-01" },
        { estimatedUnits: 3 },
        { pending: 1 },
    ])("should_reject_inconsistent_or_unverified_data_%#", (change) => {
        //given
        const input = snapshot();

        Object.assign(input.youtubeDataApi, change);

        //when
        const report = youtubeReport(JSON.stringify(input), at);

        //then
        expect(report).toEqual({ status: "invalid" });
    });

    it("should_expire_yesterdays_snapshot_at_midnight_before_the_next_write", () => {
        //when
        const report = youtubeReport(JSON.stringify(snapshot()), at + 10_000);

        //then
        expect(report).toEqual({ status: "stale" });
    });

    it("should_only_report_changes_and_reset_the_baseline_after_interruption", () => {
        //given
        const tracker = trackYoutubeUsage();
        const input = snapshot();
        const read = () => youtubeReport(JSON.stringify(input), at);

        expect(tracker.update(read())).toContain("не задан");
        expect(tracker.update(read())).toBeUndefined();
        input.youtubeDataApi.requests["videos.list"]++;
        input.youtubeDataApi.estimatedUnits++;
        input.youtubeDataApi.pending++;
        expect(tracker.update(read())).toContain("прирост +1");

        //when
        tracker.mark();
        input.youtubeDataApi.pending--;
        input.youtubeDataApi.outcomes.timeout++;
        const updated = tracker.update(read());

        //then
        expect(updated).toContain("прирост +0");
        expect(updated).toContain("timeout=1");
        expect(tracker.update({ status: "stale" })).toContain("устарел");
        expect(tracker.update({ status: "stale" })).toBeUndefined();
        expect(tracker.update(read())).toContain("прирост +0");
    });
});
