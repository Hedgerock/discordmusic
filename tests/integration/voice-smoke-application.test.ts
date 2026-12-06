import { ChannelType, Client, Events, PermissionFlagsBits } from "discord.js";
import type { VoiceChannel } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    runVoiceSmoke,
    voiceSmokeClientTimeouts,
} from "@discordmusic/app/run-voice-smoke.js";
import { VoiceSmokePlayback } from "@discordmusic/adapters/discord/voice-smoke-playback.js";

const controlled = vi.hoisted(() => ({
    requestPlayback: vi.fn<() => Promise<void>>(),
}));

vi.mock("../../src/adapters/discord/voice-smoke-playback.js", () => ({
    VoiceSmokePlayback: vi.fn(function () {
        return { requestPlayback: controlled.requestPlayback };
    }),
}));

const environment = {
    DISCORD_TOKEN: "secret-local-token",
    DISCORD_GUILD_ID: "123456789012345678",
    DISCORD_VOICE_CHANNEL_ID: "234567890123456789",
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
    const permissions = { has: vi.fn(() => true) };
    const channel = {
        type: ChannelType.GuildVoice,
        guild: {
            id: environment.DISCORD_GUILD_ID,
            members: { fetchMe: vi.fn().mockResolvedValue({}) },
            voiceAdapterCreator: vi.fn(),
        },
        permissionsFor: vi.fn(() => permissions),
    };

    vi.spyOn(client.channels, "fetch").mockResolvedValue(
        channel as unknown as VoiceChannel,
    );

    return { client, channel, permissions, createClient: vi.fn(() => client) };
}

describe("voice smoke application assembly", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        controlled.requestPlayback.mockResolvedValue(undefined);
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it("should_forward_one_fixed_fixture_request_when_client_and_channel_are_ready", async () => {
        //given
        const context = setup();

        //when
        await runVoiceSmoke(environment, context.createClient);
        //then
        expect(context.client.login).toHaveBeenCalledWith(
            environment.DISCORD_TOKEN,
        );
        expect(context.permissions.has).toHaveBeenCalledWith([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.Speak,
        ]);
        expect(controlled.requestPlayback).toHaveBeenCalledExactlyOnceWith({
            guildId: environment.DISCORD_GUILD_ID,
            voiceChannelId: environment.DISCORD_VOICE_CHANNEL_ID,
            trackReference: "fixture:voice-smoke",
        });
        expect(VoiceSmokePlayback).toHaveBeenCalledWith(
            expect.objectContaining({
                sourcePath: new URL(
                    "../../fixtures/audio/voice-smoke.ogg",
                    import.meta.url,
                ),
            }),
        );
        expect(context.client.destroy).toHaveBeenCalledOnce();
    });

    it("should_avoid_client_creation_when_configuration_is_invalid", async () => {
        //given
        const createClient = vi.fn();

        //when & then
        await expect(runVoiceSmoke({}, createClient)).rejects.toThrow(
            "DISCORD_TOKEN",
        );
        expect(createClient).not.toHaveBeenCalled();
    });

    it.each(["missing", "stage", "wrong guild", "permissions", "fetch error"])(
        "should_close_client_without_playback_when_channel_has_%s",
        async (kind) => {
            //given
            const context = setup();

            if (kind === "missing") {
                vi.mocked(context.client.channels.fetch).mockResolvedValueOnce(
                    null,
                );
            }

            if (kind === "stage") {
                context.channel.type = ChannelType.GuildStageVoice;
            }

            if (kind === "wrong guild") {
                context.channel.guild.id = "345678901234567890";
            }

            if (kind === "permissions") {
                context.permissions.has.mockReturnValue(false);
            }

            if (kind === "fetch error") {
                vi.mocked(context.client.channels.fetch).mockRejectedValueOnce(
                    new Error("unknown channel"),
                );
            }

            //when & then
            await expect(
                runVoiceSmoke(environment, context.createClient),
            ).rejects.toThrow("Voice smoke failed");
            expect(controlled.requestPlayback).not.toHaveBeenCalled();
            expect(context.client.destroy).toHaveBeenCalledOnce();
        },
    );

    it("should_keep_primary_cause_private_when_login_and_cleanup_fail", async () => {
        //given
        const context = setup();
        const primary = new Error(
            `SDK request includes ${environment.DISCORD_TOKEN}`,
        );

        vi.mocked(context.client.login).mockRejectedValueOnce(primary);
        vi.mocked(context.client.destroy).mockRejectedValueOnce(
            new Error("cleanup failure"),
        );
        //when
        const failure: unknown = await runVoiceSmoke(
            environment,
            context.createClient,
        ).catch((cause: unknown) => cause);

        //then
        expect(failure).toMatchObject({ cause: primary });
        expect((failure as Error).message).not.toContain(
            environment.DISCORD_TOKEN,
        );
        expect(controlled.requestPlayback).not.toHaveBeenCalled();
        expect(context.client.destroy).toHaveBeenCalledOnce();
    });

    it("should_cancel_and_await_port_cleanup_when_gateway_fails_during_playback", async () => {
        //given
        const context = setup();
        const primary = new Error("gateway failed");

        controlled.requestPlayback.mockImplementationOnce(() => {
            const options = vi.mocked(VoiceSmokePlayback).mock.calls[0]?.[0];

            return new Promise((_, reject) => {
                options?.signal?.addEventListener(
                    "abort",
                    () => reject(options.signal?.reason),
                    {
                        once: true,
                    },
                );
            });
        });
        const result = runVoiceSmoke(environment, context.createClient);
        const rejection = expect(result).rejects.toMatchObject({
            cause: primary,
        });

        await vi.waitFor(() =>
            expect(controlled.requestPlayback).toHaveBeenCalledOnce(),
        );
        //when
        context.client.emit(Events.ShardError, primary, 0);
        //then
        await rejection;
        expect(context.client.destroy).toHaveBeenCalledOnce();
    });

    it("should_stop_preparation_when_client_ready_times_out", async () => {
        //given
        vi.useFakeTimers();
        const context = setup();

        vi.mocked(context.client.login).mockResolvedValueOnce(
            environment.DISCORD_TOKEN,
        );
        const result = runVoiceSmoke(environment, context.createClient);
        const rejection = expect(result).rejects.toThrow("timeout");

        //when
        await vi.advanceTimersByTimeAsync(voiceSmokeClientTimeouts.prepare);
        await rejection;
        context.client.emit(Events.ClientReady, context.client as Client<true>);
        //then
        expect(context.client.channels.fetch).not.toHaveBeenCalled();
        expect(controlled.requestPlayback).not.toHaveBeenCalled();
        expect(context.client.destroy).toHaveBeenCalledOnce();
        expect(context.client.listenerCount(Events.ClientReady)).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("should_bound_cleanup_wait_when_client_destroy_does_not_settle", async () => {
        //given
        vi.useFakeTimers();
        const context = setup();

        vi.mocked(context.client.destroy).mockReturnValueOnce(
            new Promise(() => {}),
        );
        const result = runVoiceSmoke(environment, context.createClient);
        const rejection = expect(result).rejects.toThrow(
            "Discord cleanup (timeout)",
        );

        //when
        await vi.advanceTimersByTimeAsync(voiceSmokeClientTimeouts.cleanup);
        //then
        await rejection;
        expect(controlled.requestPlayback).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });
});
