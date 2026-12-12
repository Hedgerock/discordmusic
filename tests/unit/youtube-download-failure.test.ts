import { describe, expect, it, vi } from "vitest";

import {
    DiagnosticLog,
    playbackFailureCode,
} from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import { YoutubeDownloadProgress } from "@discordmusic/adapters/youtube/download-progress.js";

describe("safe YouTube downloader exit classification", () => {
    it.each([
        ["HTTP Error 403: Forbidden", "YOUTUBE_HTTP_FORBIDDEN"],
        ["HTTP status code: 429", "YOUTUBE_HTTP_RATE_LIMITED"],
        ["HTTP Error 503: Service Unavailable", "YOUTUBE_HTTP_SERVER_FAILURE"],
        ["HTTP Error 404: Not Found", "YOUTUBE_HTTP_REJECTED"],
        ["The read operation timed out", "YOUTUBE_NETWORK_TIMEOUT"],
        ["TimeoutError", "YOUTUBE_NETWORK_TIMEOUT"],
        [
            "Remote end closed connection without response",
            "YOUTUBE_CONNECTION_CLOSED",
        ],
        ["Connection reset by peer", "YOUTUBE_CONNECTION_CLOSED"],
        [
            "IncompleteRead(24 bytes read, 8192 more expected)",
            "YOUTUBE_CONNECTION_CLOSED",
        ],
        ["Content too short", "YOUTUBE_DOWNLOAD_INCOMPLETE"],
        ["Broken pipe: errno 32", "YOUTUBE_OUTPUT_CLOSED"],
        ["Sign in to confirm you are not a bot", "YOUTUBE_ACCESS_CONFIRMATION"],
        ["Requested format is not available", "YOUTUBE_FORMAT_UNAVAILABLE"],
        ["Unexpected provider failure", "YOUTUBE_EXTRACTOR_EXIT"],
    ])(
        "should_publish_only_static_code_when_stderr_contains_%s",
        (message, code) => {
            //given
            const failed = vi.fn();
            const guard = new YoutubeDownloadProgress(failed);
            const records: string[] = [];
            const trace = new DiagnosticLog((line) =>
                records.push(line),
            ).scope();
            const raw = `ERROR: ${message}; https://private.example/media?token=private-credential\r\n`;

            //when
            const midpoint = Math.floor(raw.length / 2);

            guard.write(Buffer.from(raw.slice(0, midpoint)));
            guard.write(Buffer.from(raw.slice(midpoint)));
            guard.end();
            const failure = guard.extractionFailure(1);

            trace.emit("playback.failure", {
                errorCode: playbackFailureCode(failure),
                positionMs: 95_700,
            });

            //then
            expect(records).toHaveLength(1);
            expect(JSON.parse(records[0]!)).toMatchObject({
                event: "playback.failure",
                errorCode: code,
                positionMs: 95_700,
            });
            expect(records[0]).not.toContain("private");
            expect(failure.message).not.toContain("private");
            expect(failed).not.toHaveBeenCalled();
        },
    );
    it("should_ignore_text_hints_when_zero_exit_has_complete_progress", async () => {
        //given
        const failed = vi.fn();
        const guard = new YoutubeDownloadProgress(failed);

        //when
        guard.write(Buffer.from('DM-AUDIO [2,2,"downloading"]\n'));
        await guard.authorize(2);
        guard.write(
            Buffer.from(
                'previous network timeout warning\nDM-AUDIO [2,2,"finished"]\n',
            ),
        );
        guard.end();

        //then
        expect(() => guard.assertComplete()).not.toThrow();
        expect(failed).not.toHaveBeenCalled();
    });
    it("should_keep_specific_http_status_when_later_lines_report_generic_transport_error", () => {
        //given
        const guard = new YoutubeDownloadProgress(vi.fn());

        //when
        guard.write(
            Buffer.from(
                "ERROR: HTTP Error 403: Forbidden\nConnection reset by peer\n",
            ),
        );

        //then
        expect(playbackFailureCode(guard.extractionFailure(1))).toBe(
            "YOUTUBE_HTTP_FORBIDDEN",
        );
    });
    it("should_inspect_last_unterminated_line_at_stderr_eof", () => {
        //given
        const guard = new YoutubeDownloadProgress(vi.fn());

        //when
        guard.write(Buffer.from("ERROR: The read operation timed out"));
        guard.end();

        //then
        expect(playbackFailureCode(guard.extractionFailure(1))).toBe(
            "YOUTUBE_NETWORK_TIMEOUT",
        );
    });
    it("should_keep_bounded_static_hint_when_an_oversized_message_is_dropped", () => {
        //given
        const guard = new YoutubeDownloadProgress(vi.fn());

        //when
        guard.write(
            Buffer.from(
                "ERROR: Remote end closed connection: " +
                    "private".repeat(100_000),
            ),
        );
        guard.write(Buffer.from("\nUnclassified final line\n"));

        //then
        expect(playbackFailureCode(guard.extractionFailure(1))).toBe(
            "YOUTUBE_CONNECTION_CLOSED",
        );
        expect(guard.extractionFailure(1).message).not.toContain("private");
    });
    it("should_keep_unknown_exit_as_generic_failure_and_distinguish_signal_exit", () => {
        //given
        const guard = new YoutubeDownloadProgress(vi.fn());

        //when
        guard.write(Buffer.from("Unknown private error\n"));

        //then
        expect(playbackFailureCode(guard.extractionFailure(2))).toBe(
            "YOUTUBE_EXTRACTOR_EXIT",
        );
        expect(playbackFailureCode(guard.extractionFailure(null))).toBe(
            "YOUTUBE_PROCESS_INTERRUPTED",
        );
    });
    it("should_preserve_protocol_failure_when_provider_text_arrives_after_rollback", async () => {
        //given
        const failed = vi.fn();
        const guard = new YoutubeDownloadProgress(failed);

        guard.write(Buffer.from('DM-AUDIO [2,2,"downloading"]\n'));
        await guard.authorize(2);

        //when
        guard.write(
            Buffer.from('DM-AUDIO [1,2,"downloading"]\nHTTP Error 403\n'),
        );

        //then
        expect(failed).toHaveBeenCalledOnce();
        expect(playbackFailureCode(failed.mock.calls[0]![0])).toBe(
            "SOURCE_CONTINUITY_FAILED",
        );
    });
});
