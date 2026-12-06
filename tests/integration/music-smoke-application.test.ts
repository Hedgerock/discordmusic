import { ChannelType, Client, Events } from "discord.js";
import type { TextChannel, VoiceChannel } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MusicSmokePlayback } from "@discordmusic/adapters/discord/music-smoke-playback.js";
import { verifyFfmpeg } from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import { runMusicSmoke } from "@discordmusic/app/run-music-smoke.js";

const controlled = vi.hoisted(() => ({
    request: vi.fn<() => Promise<void>>(),
}));

vi.mock("../../src/adapters/discord/music-smoke-playback.js", () => ({
    MusicSmokePlayback: vi.fn(function () {
        return { requestPlayback: controlled.request };
    }),
}));
vi.mock("../../src/adapters/audio/ffmpeg-opus.js", () => ({
    verifyFfmpeg: vi.fn().mockResolvedValue(undefined),
}));
const environment = {
    DISCORD_TOKEN: "private-token",
    DISCORD_GUILD_ID: "123456789012345678",
    DISCORD_VOICE_CHANNEL_ID: "234567890123456789",
    DISCORD_TEXT_CHANNEL_ID: "345678901234567890",
    AUDIUS_TRACK_ID: "B0aN9",
};

function setup() {
    const client = new Client({
        intents: [],
        rest: { hashSweepInterval: 0, handlerSweepInterval: 0 },
    });

    vi.spyOn(client, "destroy").mockResolvedValue();
    vi.spyOn(client, "login").mockImplementation(async () => {
        client.emit(Events.ClientReady, client as Client<true>);

        return environment.DISCORD_TOKEN;
    });
    const voicePermissions = { has: vi.fn(() => true) };
    const textPermissions = { has: vi.fn(() => true) };
    const guild = {
        id: environment.DISCORD_GUILD_ID,
        members: { fetchMe: vi.fn().mockResolvedValue({}) },
        voiceAdapterCreator: vi.fn(),
    };
    const voice = {
        type: ChannelType.GuildVoice,
        guild,
        permissionsFor: () => voicePermissions,
    };
    const text = {
        type: ChannelType.GuildText,
        guild,
        permissionsFor: () => textPermissions,
    };

    vi.spyOn(client.channels, "fetch").mockImplementation(async (id) =>
        id === environment.DISCORD_VOICE_CHANNEL_ID
            ? (voice as unknown as VoiceChannel)
            : (text as unknown as TextChannel),
    );

    return {
        client,
        voice,
        text,
        voicePermissions,
        textPermissions,
        createClient: vi.fn(() => client),
    };
}

describe("music smoke application assembly", () => {
    afterEach(() => {
        vi.useRealTimers();
    });
    it("should_close_client_when_ready_event_times_out", async () => {
        //given
        vi.useFakeTimers();
        const context = setup();

        vi.mocked(context.client.login).mockResolvedValueOnce(
            environment.DISCORD_TOKEN,
        );
        const result = runMusicSmoke(environment, context.createClient);
        const rejection = expect(result).rejects.toThrow("timeout");

        //when
        await vi.advanceTimersByTimeAsync(20_000);
        //then
        await rejection;
        expect(context.client.destroy).toHaveBeenCalledOnce();
        expect(controlled.request).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    beforeEach(() => {
        vi.clearAllMocks();
        controlled.request.mockResolvedValue(undefined);
    });

    it("should_forward_one_music_request_when_both_channels_are_ready", async () => {
        //given
        const context = setup();

        //when
        await runMusicSmoke(environment, context.createClient);
        //then
        expect(verifyFfmpeg).toHaveBeenCalledOnce();
        expect(controlled.request).toHaveBeenCalledExactlyOnceWith({
            guildId: environment.DISCORD_GUILD_ID,
            voiceChannelId: environment.DISCORD_VOICE_CHANNEL_ID,
            trackReference: "audius:B0aN9",
        });
        expect(context.client.destroy).toHaveBeenCalledOnce();
    });

    it("should_avoid_client_when_configuration_is_invalid", async () => {
        //given
        const createClient = vi.fn();

        //when & then
        await expect(runMusicSmoke({}, createClient)).rejects.toThrow();
        expect(createClient).not.toHaveBeenCalled();
        expect(verifyFfmpeg).not.toHaveBeenCalled();
    });

    it("should_avoid_client_when_ffmpeg_verification_fails", async () => {
        //given
        const createClient = vi.fn();

        vi.mocked(verifyFfmpeg).mockRejectedValueOnce(
            new Error("binary absent"),
        );
        //when & then
        await expect(runMusicSmoke(environment, createClient)).rejects.toThrow(
            "binary absent",
        );
        expect(createClient).not.toHaveBeenCalled();
    });

    it.each(["voice", "text", "text type", "other guild"])(
        "should_avoid_playback_when_%s_is_invalid",
        async (phase) => {
            //given
            const context = setup();

            if (phase === "voice") {
                context.voicePermissions.has.mockReturnValue(false);
            }

            if (phase === "text") {
                context.textPermissions.has.mockReturnValue(false);
            }

            if (phase === "text type") {
                context.text.type = ChannelType.DM;
            }

            if (phase === "other guild") {
                context.text.guild = {
                    ...context.text.guild,
                    id: "999999999999999999",
                };
            }

            //when & then
            await expect(
                runMusicSmoke(environment, context.createClient),
            ).rejects.toThrow();
            expect(controlled.request).not.toHaveBeenCalled();
            expect(context.client.destroy).toHaveBeenCalledOnce();
        },
    );

    it("should_cancel_port_and_preserve_private_primary_cause_when_gateway_fails", async () => {
        //given
        const context = setup();
        const cause = new Error(`SDK contains ${environment.DISCORD_TOKEN}`);

        controlled.request.mockImplementationOnce(() => {
            const signal =
                vi.mocked(MusicSmokePlayback).mock.calls[0]?.[0].signal;

            return new Promise((_, reject) => {
                signal?.addEventListener("abort", () => reject(signal.reason), {
                    once: true,
                });
            });
        });
        const result = runMusicSmoke(environment, context.createClient);
        const rejection = expect(result).rejects.toMatchObject({
            cause,
            message: "Music pilot failed during music playback.",
        });

        await vi.waitFor(() =>
            expect(controlled.request).toHaveBeenCalledOnce(),
        );
        //when
        context.client.emit(Events.ShardError, cause, 0);
        //then
        await rejection;
        expect(context.client.destroy).toHaveBeenCalledOnce();
    });
});
