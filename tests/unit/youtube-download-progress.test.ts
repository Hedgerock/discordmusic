import { describe, expect, it, vi } from "vitest";

import {
    youtubeDownloadArguments,
    YoutubeDownloadProgress,
} from "@discordmusic/adapters/youtube/download-progress.js";
import { youtubeProbeArguments } from "@discordmusic/adapters/youtube/probe-input.js";

const frame = (count: number, total: number | null, status = "downloading") =>
    Buffer.from(`DM-AUDIO ${JSON.stringify([count, total, status])}\n`);

describe("pinned YouTube progress credits", () => {
    it("should_hold_audio_until_matching_credit_when_stdout_arrives_before_stderr", async () => {
        //given
        const failed = vi.fn();
        const guard = new YoutubeDownloadProgress(failed);
        let released = false;
        const waiting = guard.authorize(4).then(() => {
            released = true;
        });

        //when
        await Promise.resolve();
        expect(released).toBe(false);
        guard.write(frame(4, 4));
        await waiting;
        guard.write(frame(4, 4, "finished"));
        guard.end();

        //then
        expect(released).toBe(true);
        expect(failed).not.toHaveBeenCalled();
        expect(() => guard.assertComplete()).not.toThrow();
    });
    it("should_parse_split_frames_and_ignore_bounded_non_protocol_stderr", async () => {
        //given
        const guard = new YoutubeDownloadProgress(vi.fn());
        const line = frame(3, 3);

        guard.write(Buffer.from("private-message-".repeat(1000) + "\n"));

        //when
        guard.write(line.subarray(0, 8));
        guard.write(line.subarray(8));
        await guard.authorize(3);
        guard.write(frame(3, 3, "finished"));
        guard.end();

        //then
        expect(() => guard.assertComplete()).not.toThrow();
    });
    it("should_reject_pending_bytes_before_release_when_download_counter_restarts", async () => {
        //given
        const failed = vi.fn();
        const guard = new YoutubeDownloadProgress(failed);

        guard.write(frame(16_384, 50_000));
        await guard.authorize(16_384);
        const blocked = expect(guard.authorize(100)).rejects.toThrow(
            "continuity",
        );

        //when
        guard.write(frame(100, 50_000));

        //then
        await blocked;
        expect(failed).toHaveBeenCalledOnce();
    });
    it.each([
        ["DM-AUDIO private-secret\n"],
        ['DM-AUDIO [16385,20000,"downloading"]\n'],
        ['DM-AUDIO [-1,20000,"downloading"]\n'],
        ['DM-AUDIO [1,0,"downloading"]\n'],
        ['DM-AUDIO [1,67108865,"downloading"]\n'],
        ['DM-AUDIO [1,10,"unknown"]\n'],
        ['DM-AUDIO [1,10,"finished"]\n'],
        ['DM-AUDIO [1,10,"downloading","private"]\n'],
        ["DM-AUDIO " + "x".repeat(600) + "\n"],
    ])("should_fail_closed_when_progress_frame_is_invalid_%s", async (line) => {
        //given
        const failed = vi.fn();
        const guard = new YoutubeDownloadProgress(failed);

        //when
        guard.write(Buffer.from(line));

        //then
        await expect(guard.authorize(1)).rejects.toThrow("continuity");
        expect(failed).toHaveBeenCalledOnce();
        expect(String(failed.mock.calls[0]![0])).not.toContain("private");
    });
    it("should_reject_credit_when_total_changes_during_the_same_download", async () => {
        //given
        const guard = new YoutubeDownloadProgress(vi.fn());

        guard.write(frame(1, 10));
        await guard.authorize(1);

        //when
        guard.write(frame(2, 11));

        //then
        await expect(guard.authorize(1)).rejects.toThrow("continuity");
    });
    it("should_release_waiter_on_cancel_and_require_finished_marker_at_eof", async () => {
        //given
        const guard = new YoutubeDownloadProgress(vi.fn());
        const blocked = expect(guard.authorize(1)).rejects.toThrow("cancelled");

        //when
        guard.abort(new Error("cancelled"));

        //then
        await blocked;
        const incomplete = new YoutubeDownloadProgress(vi.fn());

        incomplete.write(frame(1, 2));
        await incomplete.authorize(1);
        incomplete.end();
        expect(() => incomplete.assertComplete()).toThrow("incomplete");
    });
    it("should_fail_uncredited_bytes_when_stderr_ends_without_a_final_marker", async () => {
        //given
        const guard = new YoutubeDownloadProgress(vi.fn());
        const blocked = expect(guard.authorize(2)).rejects.toThrow(
            "incomplete",
        );

        //when
        guard.end();

        //then
        await blocked;
    });
    it("should_bound_audio_retries_and_preserve_metadata_policy_when_arguments_are_built", () => {
        //given & when
        const common = youtubeProbeArguments("C:/node.exe");
        const args = youtubeDownloadArguments(
            common,
            "https://www.youtube.com/watch?v=abcdefghijk",
        );

        //then
        expect(args[args.indexOf("--http-chunk-size") + 1]).toBe("262144");
        expect(args[args.indexOf("--buffer-size") + 1]).toBe("16384");
        expect(args[args.indexOf("--retries") + 1]).toBe("2");
        expect(common[common.indexOf("--retries") + 1]).toBe("0");
        expect(args[args.indexOf("--extractor-retries") + 1]).toBe("0");
        expect(args[args.indexOf("--fragment-retries") + 1]).toBe("0");
        expect(args).not.toContain("--quiet");
        expect(args).toContain("--no-resize-buffer");
        expect(args).toContain("--progress");
        expect(args.at(-2)).toBe("--");
    });
    it.each([1, 4096, 16384])(
        "should_reject_fallback_before_replacement_bytes_when_confirmed_prefix_has_%s_bytes",
        async (length) => {
            //given
            const failed = vi.fn();
            const guard = new YoutubeDownloadProgress(failed);

            guard.write(frame(length, 50000));
            await guard.authorize(length);
            const blocked = expect(guard.authorize(16384)).rejects.toThrow(
                "continuity",
            );

            //when
            guard.write(Buffer.from("[download] Unable to re"));
            guard.write(
                Buffer.from('sume\nDM-AUDIO [16384,50000,"downloading"]\n'),
            );

            //then
            await blocked;
            expect(failed).toHaveBeenCalledOnce();
            expect(() => guard.assertComplete()).toThrow("continuity");
        },
    );
    it.each(["--quiet", "-q"])(
        "should_reject_hidden_resume_control_when_common_arguments_include_%s",
        (quiet) => {
            //given
            const common = [...youtubeProbeArguments("C:/node.exe"), quiet];

            //when & then
            expect(() =>
                youtubeDownloadArguments(
                    common,
                    "https://www.youtube.com/watch?v=abcdefghijk",
                ),
            ).toThrow("download policy");
        },
    );
});
