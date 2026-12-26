import {
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";
import {
    BackendLog,
    startupFailure,
} from "@discordmusic/adapters/diagnostics/backend-log.js";
import type { BackendEvent } from "@discordmusic/adapters/diagnostics/backend-log.js";
import { BackendLogFiles } from "@discordmusic/adapters/diagnostics/backend-log-files.js";
import { deferred } from "../support/session-fixture.js";

function directory() {
    const root = mkdtempSync(join(tmpdir(), "music-backend-log-"));

    onTestFinished(() => rmSync(root, { recursive: true, force: true }));

    return root;
}

describe("Local backend log", () => {
    it("should_write_only_allowed_events_and_fields_when_input_contains_private_values", async () => {
        //given
        const root = directory();
        const log = new BackendLog(new BackendLogFiles(root));
        const hidden =
            "Cookie: dm_session=private\nhttps://example.invalid/?token=secret";

        //when
        log.emit("backend.starting");
        log.emit(hidden as BackendEvent);
        log.emit("__proto__" as BackendEvent);
        log.emit("toString" as BackendEvent);
        log.emit(startupFailure(hidden));
        log.emit(startupFailure("configuration: " + hidden));
        log.sessionEnded(true, hidden);
        log.emit("source.skipped");
        await log.close();
        log.emit("backend.ready");
        const text = readdirSync(root)
            .sort()
            .map((file) => readFileSync(join(root, file), "utf8"))
            .join("");

        //then
        expect(text).not.toMatch(
            /private|secret|Cookie|example\.invalid|__proto__|toString/,
        );
        expect(
            text
                .trim()
                .split("\n")
                .map((line) => JSON.parse(line)),
        ).toEqual(
            [
                ["backend.starting", "info"],
                ["startup.failed", "error"],
                ["startup.configuration_failed", "error"],
                ["playback.failed", "error"],
                ["session.cleaned", "info"],
                ["source.skipped", "warn"],
            ].map(([event, level]) => ({
                schema: 1,
                timestamp: expect.stringMatching(
                    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/,
                ),
                level,
                event,
            })),
        );
    });

    it("should_distinguish_the_youtube_startup_deadline_from_other_failures", () => {
        //given
        const phase = "YouTube verification";
        const deadline = new MusicPilotFailure(
            "YouTube verification (timeout)",
        );

        //when & then
        expect(startupFailure(phase, deadline)).toBe("startup.youtube_timeout");
        expect(startupFailure(phase, new Error(deadline.message))).toBe(
            "startup.youtube_failed",
        );
        expect(
            startupFailure(phase, new MusicPilotFailure("private data")),
        ).toBe("startup.youtube_failed");
    });

    it.each([
        ["FFmpeg verification", "startup.ffmpeg_failed"],
        ["YouTube verification", "startup.youtube_failed"],
        ["HTTP startup", "startup.http_failed"],
        ["guild text channel verification", "startup.settings_failed"],
        ["guild settings save", "startup.settings_failed"],
        ["Discord connection", "startup.discord_failed"],
    ])(
        "should_classify_startup_without_exception_details_when_phase_is_%s",
        (phase, expected) => {
            //given & when
            const event = startupFailure(phase);

            //then
            expect(event).toBe(expected);
        },
    );

    it("should_rotate_before_crossing_one_mib_and_replace_the_previous_copy", async () => {
        //given
        const root = directory();
        const files = new BackendLogFiles(root);
        const now = "2026-01-01T10:02:00.000Z";
        const active = join(root, "2026-01-01.jsonl");
        const previous = join(root, "2026-01-01.previous.jsonl");
        const boundary = "é\n";
        const prefix = "x".repeat(1024 * 1024 - Buffer.byteLength(boundary));

        writeFileSync(active, prefix);
        writeFileSync(previous, "old");

        //when
        await files.append(now, boundary);
        expect(readFileSync(previous, "utf8")).toBe("old");
        await files.append(now, "next\n");

        //then
        expect(readFileSync(active, "utf8")).toBe("next\n");
        expect(readFileSync(previous, "utf8") === prefix + boundary).toBe(true);
        expect(readdirSync(root)).toHaveLength(2);
    });

    it("should_expire_only_backend_files_after_seven_utc_dates_even_without_playback", async () => {
        //given
        const root = directory();
        const files = new BackendLogFiles(root);

        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        vi.setSystemTime(new Date("2026-01-01T23:35:00.000Z"));

        for (const name of [
            "2025-12-25.jsonl",
            "2025-12-26.jsonl",
            "2025-12-26.previous.jsonl",
            "2025-12-27.jsonl",
            "2025-12-24.jsonl.bak",
            "monitor.jsonl",
        ]) {
            writeFileSync(join(root, name), "");
        }

        //when
        const log = new BackendLog(files);

        log.emit("backend.ready");
        await vi.advanceTimersByTimeAsync(3600000);
        await log.close();

        //then
        expect(vi.getTimerCount()).toBe(0);
        expect(readdirSync(root).sort()).toEqual([
            "2025-12-24.jsonl.bak",
            "2025-12-27.jsonl",
            "2026-01-01.jsonl",
            "monitor.jsonl",
        ]);
    });

    it("should_bound_pending_work_and_drain_in_order_when_disk_writes_stall", async () => {
        //given
        const gate = deferred<void>();
        const warn = vi.fn();
        const writes: string[] = [];
        const log = new BackendLog(
            {
                prune: async () => {},
                append: async (_timestamp, line) => {
                    await gate.promise;
                    writes.push(JSON.parse(line).event);
                },
            },
            warn,
        );

        //when
        log.emit("backend.ready");

        for (let n = 0; n < 1000; n++) {
            log.emit("session.cleaned");
        }

        log.emit("source.skipped");
        const closed = log.close();

        expect(log.metrics.snapshot().failures.skipped).toBe(1);
        expect(writes).toEqual([]);
        gate.resolve();
        await closed;
        await log.close();

        //then
        expect(warn).toHaveBeenCalledOnce();
        expect(writes[0]).toBe("backend.ready");
        expect(writes.length).toBeGreaterThan(1);
        expect(writes.length).toBeLessThanOrEqual(256);
    });

    it("should_resume_writing_after_a_storage_error_and_suppress_private_messages", async () => {
        //given
        const writes: string[] = [];
        const warning = vi.spyOn(console, "warn").mockImplementation(() => {});

        onTestFinished(() => {
            warning.mockRestore();
        });
        const log = new BackendLog({
            prune: async () => {
                throw new Error("private-path");
            },
            append: async (_timestamp, line) => {
                if (line.includes("backend.starting")) {
                    throw new Error("secret-token");
                }

                writes.push(JSON.parse(line).event);
            },
        });

        //when
        log.emit("backend.starting");
        log.emit("backend.ready");
        await log.close();

        //then
        expect(warning).toHaveBeenCalledExactlyOnceWith(
            "Backend log incomplete. Check local log storage and load.",
        );
        expect(writes).toEqual(["backend.ready"]);
    });
});
