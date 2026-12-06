import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";

import {
    AudioPlayerStatus,
    createAudioPlayer,
    createAudioResource,
    DAVESession,
    entersState,
    NoSubscriberBehavior,
    StreamType,
    TransformerType,
} from "@discordjs/voice";
import { describe, expect, it } from "vitest";

describe("controlled voice resource", () => {
    it("should_finish_real_player_when_fixture_is_consumed_offline", async () => {
        //given
        const source = createReadStream(
            new URL("../../fixtures/audio/voice-smoke.ogg", import.meta.url),
        );
        const resource = createAudioResource(source, {
            inputType: StreamType.OggOpus,
            inlineVolume: false,
        });
        const player = createAudioPlayer({
            behaviors: { noSubscriber: NoSubscriberBehavior.Play },
        });
        const errors: unknown[] = [];

        player.on("error", (cause) => errors.push(cause));

        try {
            //when
            player.play(resource);
            await entersState(player, AudioPlayerStatus.Playing, 2_000);
            await entersState(player, AudioPlayerStatus.Idle, 5_000);
            //then
            expect(errors).toEqual([]);
            expect(resource.ended).toBe(true);
            expect(resource.playbackDuration).toBeGreaterThanOrEqual(2_000);
        } finally {
            player.stop(true);
            resource.playStream.destroy();
            source.destroy();
        }
    });

    it("should_read_real_opus_packets_when_supplied_fixture_is_demuxed", async () => {
        //given
        const path = new URL(
            "../../fixtures/audio/voice-smoke.ogg",
            import.meta.url,
        );
        const bytes = await readFile(path);
        const resource = createAudioResource(createReadStream(path), {
            inputType: StreamType.OggOpus,
            inlineVolume: false,
        });
        //when
        const packets: Buffer[] = [];

        for await (const packet of resource.playStream) {
            packets.push(packet as Buffer);
        }

        //then
        expect(bytes.subarray(0, 4).toString()).toBe("OggS");
        const head = bytes.indexOf("OpusHead");

        expect(head).toBeGreaterThan(0);
        expect(bytes[head + 9]).toBe(2);
        expect(bytes.readUInt32LE(head + 12)).toBe(48_000);
        expect(packets).toHaveLength(101);
        expect(
            packets.every(
                (packet) => Buffer.isBuffer(packet) && packet.length > 0,
            ),
        ).toBe(true);
        expect(resource.edges.map((edge) => edge.type)).toEqual([
            TransformerType.OggOpusDemuxer,
        ]);
        expect(resource.encoder).toBeUndefined();
        expect(resource.volume).toBeUndefined();
        expect(resource.ended).toBe(true);
    });

    it("should_produce_no_packets_when_ogg_stream_is_corrupt", async () => {
        //given
        const resource = createAudioResource(
            Readable.from([Buffer.from("invalid ogg stream")]),
            {
                inputType: StreamType.OggOpus,
            },
        );
        //when
        const packets: unknown[] = [];

        for await (const packet of resource.playStream) {
            packets.push(packet);
        }

        //then
        // A demuxer may end without emitting an error; no Opus packets means no playable start.
        expect(packets).toHaveLength(0);
        expect(resource.playbackDuration).toBe(0);
    });

    it("should_load_dave_support_when_voice_package_is_installed", () => {
        //given
        const session = new DAVESession(
            1,
            "123456789012345678",
            "234567890123456789",
            {},
        );

        //when
        session.reinit();
        //then
        expect(session.session).toBeDefined();
        session.session?.reset();
    });
});
