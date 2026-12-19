import { PassThrough } from "node:stream";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { YoutubeMusicSource } from "@discordmusic/adapters/youtube/music-source.js";
import {
    YoutubeExtractor,
    youtubeTrack,
} from "@discordmusic/adapters/youtube/source-metadata.js";
import {
    startYoutubeProcess,
    stopYoutubeProcess,
} from "@discordmusic/adapters/youtube/probe-process.js";

vi.mock("@discordmusic/adapters/youtube/probe-process.js", () => ({
    startYoutubeProcess: vi.fn(),
    stopYoutubeProcess: vi.fn(),
}));

describe("YouTube source deadlines and process exit", () => {
    async function openSource() {
        const extractor = new YoutubeExtractor({ executable: "unused" });

        vi.spyOn(extractor, "metadata").mockResolvedValue({
            id: "abcdefghijk",
            title: "Own signal",
            duration: 2,
            availability: "public",
        });
        const card = youtubeTrack({
            videoId: "abcdefghijk",
            title: "Own signal",
            durationSeconds: 2,
        });
        const source = new YoutubeMusicSource(extractor, card);
        const stdout = new PassThrough();
        const stdin = new PassThrough();
        const stderr = new PassThrough();
        let exit: (code: number | null) => void = () => {};
        const closed = new Promise<number | null>((resolve) => {
            exit = resolve;
        });

        vi.mocked(startYoutubeProcess).mockReturnValue({
            child: { stdout, stdin, stderr },
            closed,
        } as unknown as ReturnType<typeof startYoutubeProcess>);
        vi.mocked(stopYoutubeProcess)
            .mockClear()
            .mockImplementation(async () => {
                exit(null);
                await closed;
            });
        vi.useFakeTimers();
        onTestFinished(async () => {
            vi.useRealTimers();
            await source.close();
            vi.restoreAllMocks();
        });
        const signal = new AbortController().signal;
        const opening = source.open(
            await source.resolve("abcdefghijk", signal),
            signal,
        );

        return { source, extractor, opening, stdout, stderr };
    }

    it("should_stop_the_downloader_at_20_seconds_when_no_first_byte_arrives", async () => {
        //given
        const { opening } = await openSource();
        const timeout = expect(opening).rejects.toMatchObject({
            phase: "audio open YouTube first byte (timeout)",
        });

        //when
        await vi.advanceTimersByTimeAsync(19_999);
        expect(stopYoutubeProcess).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);

        //then
        await timeout;
        expect(stopYoutubeProcess).toHaveBeenCalledOnce();
    });

    it("should_disarm_network_idle_after_eof_but_wait_for_process_exit_before_source_completion", async () => {
        //given
        const { source, extractor, opening, stdout, stderr } =
            await openSource();

        stderr.end(
            'DM-AUDIO [10,10,"downloading"]\nDM-AUDIO [10,10,"finished"]\n',
        );
        stdout.end(Buffer.from("own-signal"));
        const stream = await opening;
        const errors: Error[] = [];

        stream.on("error", (cause) => errors.push(cause));
        let completed = false;
        const completion = source.finished().then(
            () => {
                completed = true;
            },
            () => {},
        );

        stream.resume();
        await vi.waitFor(() => expect(stdout.readableEnded).toBe(true));

        //when
        await vi.advanceTimersByTimeAsync(60_001);

        //then
        expect(errors).toEqual([]);
        expect(completed).toBe(false);
        expect(stopYoutubeProcess).not.toHaveBeenCalled();
        await source.close();
        await completion;
        expect(completed).toBe(false);
        expect(stopYoutubeProcess).toHaveBeenCalledOnce();
        const leases = Array.from({ length: 8 }, () => extractor.claim());

        expect(() => extractor.claim()).toThrow("SOURCE_BUSY");
        leases.forEach((release) => release());
    });
});
