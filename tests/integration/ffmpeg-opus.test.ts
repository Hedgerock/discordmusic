import { createReadStream } from "node:fs";
import { PassThrough, Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import {
    AudioPlayerStatus,
    createAudioPlayer,
    createAudioResource,
    entersState,
    NoSubscriberBehavior,
    StreamType,
} from "@discordjs/voice";
import { describe, expect, it, onTestFinished } from "vitest";

import {
    transcodeMp3,
    verifyFfmpeg,
} from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import {
    bounded,
    musicLimits,
} from "@discordmusic/adapters/music/pilot-control.js";

const executable = fileURLToPath(
    new URL(
        "../../tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe",
        import.meta.url,
    ),
);

describe("pinned FFmpeg Opus pipeline", () => {
    it("should_verify_binary_when_local_pinned_distribution_is_installed", async () => {
        //given
        const path = executable;

        //when & then
        await expect(verifyFfmpeg(path)).resolves.toBeUndefined();
    }, 20_000);

    it("should_reject_executable_when_checksum_is_unapproved", async () => {
        //given
        const path = fileURLToPath(
            new URL("../../fixtures/audio/voice-smoke.ogg", import.meta.url),
        );

        //when & then
        await expect(verifyFfmpeg(path)).rejects.toThrow("checksum");
    });

    it("should_demux_real_opus_packets_when_own_mp3_signal_is_transcoded", async () => {
        //given
        const abort = new AbortController();
        const source = createReadStream(
            new URL("../../fixtures/audio/music-pilot.mp3", import.meta.url),
        );
        const opus = transcodeMp3(source, executable, abort.signal);
        let packets: Readable | undefined = undefined;

        onTestFinished(async () => {
            packets?.destroy();
            abort.abort();
            await opus.close();
            expect(source.destroyed).toBe(true);
            expect(opus.stream.destroyed).toBe(true);
        }, musicLimits.exit * 2);
        const resource = createAudioResource(opus.stream, {
            inputType: StreamType.OggOpus,
        });

        packets = resource.playStream;
        let count = 0;

        //when
        await bounded(
            (async () => {
                for await (const packet of resource.playStream) {
                    expect((packet as Buffer).length).toBeGreaterThan(0);
                    count++;
                }
            })(),
            musicLimits.start,
            "test FFmpeg Opus packet reading",
        );
        await bounded(
            opus.completed,
            musicLimits.exit,
            "test FFmpeg process completion",
        );
        //then
        expect(count).toBeGreaterThanOrEqual(95);
        expect(count).toBeLessThanOrEqual(110);
        expect(resource.encoder).toBeUndefined();
    }, 30_000);

    it("should_finish_real_player_when_ffmpeg_output_is_played_offline", async () => {
        //given
        const abort = new AbortController();
        const opus = transcodeMp3(
            createReadStream(
                new URL(
                    "../../fixtures/audio/music-pilot.mp3",
                    import.meta.url,
                ),
            ),
            executable,
            abort.signal,
        );
        const resource = createAudioResource(opus.stream, {
            inputType: StreamType.OggOpus,
        });
        const player = createAudioPlayer({
            behaviors: { noSubscriber: NoSubscriberBehavior.Play },
        });
        const errors: unknown[] = [];

        player.on("error", (cause) => errors.push(cause));

        try {
            //when
            player.play(resource);
            await entersState(player, AudioPlayerStatus.Playing, 3_000);
            await entersState(player, AudioPlayerStatus.Idle, 5_000);
            await opus.completed;
            //then
            expect(errors).toEqual([]);
            expect(resource.playbackDuration).toBeGreaterThanOrEqual(1_900);
            expect(resource.ended).toBe(true);
        } finally {
            player.stop(true);
            resource.playStream.destroy();
            await opus.close();
        }
    });

    it("should_reject_and_cleanup_when_input_is_not_mp3", async () => {
        //given
        const opus = transcodeMp3(
            Readable.from([Buffer.from("not mp3")]),
            executable,
            new AbortController().signal,
        );

        opus.stream.resume();
        //when & then
        await expect(opus.completed).rejects.toThrow();
        await expect(opus.close()).resolves.toBeUndefined();
        expect(opus.stream.destroyed).toBe(true);
    });

    it("should_release_process_and_input_when_cancelled_while_waiting_for_bytes", async () => {
        //given
        const abort = new AbortController();
        const source = new PassThrough();
        const opus = transcodeMp3(source, executable, abort.signal);
        const rejection = expect(opus.completed).rejects.toThrow();

        //when
        abort.abort(new Error("cancelled"));
        //then
        await rejection;
        await opus.close();
        await opus.close();
        expect(source.destroyed).toBe(true);
        expect(opus.stream.destroyed).toBe(true);
    });

    it("should_reject_and_close_when_executable_is_missing", async () => {
        //given
        const source = Readable.from([Buffer.from("bytes")]);
        const opus = transcodeMp3(
            source,
            executable + ".absent",
            new AbortController().signal,
        );

        //when & then
        await expect(opus.completed).rejects.toThrow();
        await expect(opus.close()).resolves.toBeUndefined();
        expect(source.destroyed).toBe(true);
    });
});
