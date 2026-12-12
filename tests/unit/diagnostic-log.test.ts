import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";

import { describe, expect, it, vi } from "vitest";

import {
    DiagnosticLog,
    playbackFailureCode,
} from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import type { DiagnosticFields } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import { observeHttp } from "@discordmusic/adapters/diagnostics/http-diagnostics.js";
import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";

describe("bounded diagnostic records", () => {
    it.each([
        ["audio open YouTube idle", "YOUTUBE_INPUT_IDLE"],
        ["track YouTube extraction", "YOUTUBE_EXTRACTOR_EXIT"],
        ["track YouTube metadata", "YOUTUBE_METADATA_FAILURE"],
        [
            "audio open YouTube first byte (timeout)",
            "SOURCE_FIRST_BYTE_TIMEOUT",
        ],
        ["track source byte limit", "SOURCE_BYTE_LIMIT"],
        ["track source deadline", "SOURCE_DEADLINE"],
        ["track source continuity", "SOURCE_CONTINUITY_FAILED"],
        ["track source progress incomplete", "SOURCE_PROGRESS_INCOMPLETE"],
        ["track source completion (timeout)", "SOURCE_COMPLETION_TIMEOUT"],
        ["full track consumption", "AUDIO_INCOMPLETE"],
        ["audio finish (timeout)", "AUDIO_FINISH_TIMEOUT"],
        ["FFmpeg exit", "FFMPEG_EXIT"],
        ["FFmpeg spawn", "FFMPEG_SPAWN"],
        [
            "https://private.example/media?token=secret",
            "OTHER_PLAYBACK_FAILURE",
        ],
    ])("should_record_safe_code_when_playback_phase_is_%s", (phase, code) => {
        //given
        const records: Record<string, unknown>[] = [];
        const trace = new DiagnosticLog((line) =>
            records.push(JSON.parse(line)),
        ).scope({ itemId: "abc" });
        const cause = new MusicPilotFailure(phase, {
            cause: new Error("private-secret"),
        });

        //when
        trace.emit("playback.failure", {
            errorCode: playbackFailureCode(cause),
            positionMs: 46_000,
        });

        //then
        expect(records).toMatchObject([
            {
                event: "playback.failure",
                errorCode: code,
                positionMs: 46_000,
                itemId: "abc",
            },
        ]);
        expect(JSON.stringify(records)).not.toContain("private");
    });
    it("should_measure_each_phase_once_when_finish_is_repeated", () => {
        //given
        let now = 30;
        const lines: string[] = [];
        const trace = new DiagnosticLog(
            (line) => lines.push(line),
            () => now,
        ).scope({ itemId: "abc" });
        //when
        const finish = trace.span("startup");

        now = 155.25;
        finish("ok");
        finish("failed");
        //then
        expect(lines.map((line) => JSON.parse(line))).toMatchObject([
            {
                origin: "backend",
                event: "phase.start",
                itemId: "abc",
                phase: "startup",
            },
            { event: "phase.end", outcome: "ok", durationMs: 125.3 },
        ]);
        expect(lines).toHaveLength(2);
        expect(lines.every((line) => Buffer.byteLength(line) <= 2048)).toBe(
            true,
        );
    });
    it.each(["failed", "aborted", "timeout"] as const)(
        "should_preserve_failure_and_classify_outcome_when_it_is_%s",
        async (outcome) => {
            //given
            const records: unknown[] = [];
            const trace = new DiagnosticLog((line) =>
                records.push(JSON.parse(line)),
            ).scope();
            const abort = new AbortController();
            const failure =
                outcome === "timeout"
                    ? new MusicPilotFailure("input (timeout)")
                    : new Error("private-token");

            if (outcome === "aborted") {
                abort.abort(failure);
            }

            //when & then
            await expect(
                trace.run(
                    "metadata",
                    async () => {
                        throw failure;
                    },
                    abort.signal,
                ),
            ).rejects.toBe(failure);
            expect(records.at(-1)).toMatchObject({
                event: "phase.end",
                phase: "metadata",
                outcome,
            });
            expect(JSON.stringify(records)).not.toContain("private-token");
        },
    );
    it("should_keep_result_when_writer_throws", async () => {
        //given
        const trace = new DiagnosticLog(() => {
            throw new Error("broken sink");
        }).scope();

        //when & then
        await expect(trace.run("access", async () => 42)).resolves.toBe(42);
    });
    it("should_omit_private_or_invalid_fields_when_observer_receives_extra_data", () => {
        //given
        const write = vi.fn();
        const trace = new DiagnosticLog(write).scope();

        //when
        trace.emit("http.end", {
            requestId: "https://private.example/token",
            phase: "private-cookie",
            status: Infinity,
            durationMs: -1,
            cookie: "private-cookie",
            error: new Error("private-token"),
            body: { secret: "private-secret" },
            reason: "private-secret",
            opened: true,
        } as unknown as DiagnosticFields);
        //then
        const record = JSON.parse(write.mock.calls[0]![0] as string);

        expect(record).toMatchObject({ event: "http.end", opened: true });
        expect(Object.keys(record).sort()).toEqual([
            "elapsedMs",
            "event",
            "opened",
            "origin",
            "runId",
            "schema",
            "sequence",
            "timestamp",
        ]);
        expect(JSON.stringify(record)).not.toContain("private");
    });
    it.each(["finish", "close", "error", "aborted"] as const)(
        "should_record_one_http_outcome_and_remove_observers_when_terminal_event_is_%s",
        (terminal) => {
            //given
            const records: Record<string, unknown>[] = [];
            const request = Object.assign(new EventEmitter(), {
                url: "/api/health?access_token=private-token",
                method: "GET",
                headers: {
                    "x-music-trace": "43acdf53-47f8-43ce-978c-4f2251d5250a",
                    cookie: "private-cookie",
                },
            });
            const response = Object.assign(new EventEmitter(), {
                setHeader: vi.fn(),
                headersSent: true,
                statusCode: 200,
            });

            observeHttp(
                request as unknown as IncomingMessage,
                response as unknown as ServerResponse,
                new DiagnosticLog((line) => records.push(JSON.parse(line))),
            );

            //when
            if (terminal === "aborted") {
                request.emit(terminal);
            } else {
                response.emit(terminal);
            }

            response.emit("close");
            //then
            expect(records).toHaveLength(2);
            expect(records[0]).toMatchObject({
                event: "http.start",
                route: "health",
                requestId: request.headers["x-music-trace"],
            });
            expect(records[1]).toMatchObject({
                event: "http.end",
                status: 200,
                reason:
                    terminal === "finish"
                        ? "finish"
                        : terminal === "close"
                          ? "response_closed"
                          : terminal === "error"
                            ? "response_error"
                            : "request_aborted",
            });
            expect(
                response.listenerCount("finish") +
                    response.listenerCount("close") +
                    request.listenerCount("aborted"),
            ).toBe(0);
            expect(JSON.stringify(records)).not.toContain("private");
        },
    );
});
