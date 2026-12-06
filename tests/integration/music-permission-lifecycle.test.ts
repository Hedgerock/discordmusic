import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

import {
    AudioPlayerStatus,
    createAudioPlayer,
    createAudioResource,
    joinVoiceChannel,
    VoiceConnectionStatus,
} from "@discordjs/voice";
import type {
    AudioPlayer,
    AudioResource,
    VoiceConnection,
} from "@discordjs/voice";
import { ChannelType, Client, Events, Routes } from "discord.js";
import type {
    GuildMember,
    Role,
    TextChannel,
    VoiceChannel,
    VoiceState,
} from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
    AudiusSource,
    validateTrack,
} from "@discordmusic/adapters/audius/audius-source.js";
import { transcodeMp3 } from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import { runMusicSmoke } from "@discordmusic/app/run-music-smoke.js";
import { approvedMetadata } from "../support/approved-audius-metadata.js";

vi.mock("@discordjs/voice", async (original) => ({
    ...(await original<typeof import("@discordjs/voice")>()),
    createAudioPlayer: vi.fn(),
    createAudioResource: vi.fn(),
    joinVoiceChannel: vi.fn(),
}));
vi.mock("../../src/adapters/audius/audius-source.js", async (original) => ({
    ...(await original<
        typeof import("../../src/adapters/audius/audius-source.js")
    >()),
    AudiusSource: vi.fn(),
}));
vi.mock("../../src/adapters/audio/ffmpeg-opus.js", () => ({
    verifyFfmpeg: vi.fn().mockResolvedValue(undefined),
    transcodeMp3: vi.fn(),
}));

class ControlledState extends EventEmitter {
    state: { status: string };
    constructor(status: string) {
        super();
        this.state = { status };
    }
    move(status: string) {
        const previous = this.state;

        this.state = { status };
        this.emit("stateChange", previous, this.state);
        this.emit(status, previous, this.state);
    }
}

const environment = {
    DISCORD_TOKEN: "offline-fake-token",
    DISCORD_GUILD_ID: "123456789012345678",
    DISCORD_VOICE_CHANNEL_ID: "234567890123456789",
    DISCORD_TEXT_CHANNEL_ID: "345678901234567890",
    AUDIUS_TRACK_ID: "B0aN9",
};
const messageId = "456789012345678901";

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
    let sendAllowed = true;
    let speakAllowed = true;
    const textPermissions = { has: vi.fn(() => sendAllowed) };
    const guild = {
        id: environment.DISCORD_GUILD_ID,
        members: { fetchMe: vi.fn().mockResolvedValue({}) },
        voiceAdapterCreator: vi.fn(),
    };
    const voice = {
        id: environment.DISCORD_VOICE_CHANNEL_ID,
        type: ChannelType.GuildVoice,
        guild,
        permissionsFor: () => ({ has: () => speakAllowed }),
    };
    const text = {
        id: environment.DISCORD_TEXT_CHANNEL_ID,
        type: ChannelType.GuildText,
        guild,
        permissionsFor: () => textPermissions,
    };
    const member = { id: "567890123456789012", guild };

    guild.members.fetchMe.mockResolvedValue(member);
    vi.spyOn(client.channels, "fetch").mockImplementation(async (id) =>
        id === environment.DISCORD_VOICE_CHANNEL_ID
            ? (voice as unknown as VoiceChannel)
            : (text as unknown as TextChannel),
    );
    vi.spyOn(client.rest, "post").mockImplementation(async () => {
        if (!sendAllowed) {
            throw new Error("mock Discord: missing SendMessages");
        }

        return { id: messageId };
    });
    vi.spyOn(client.rest, "delete").mockResolvedValue(undefined);

    const player = Object.assign(new ControlledState(AudioPlayerStatus.Idle), {
        play: vi.fn(() => player.move(AudioPlayerStatus.Buffering)),
        stop: vi.fn(() => {
            player.move(AudioPlayerStatus.Idle);

            return true;
        }),
    });
    const connection = Object.assign(
        new ControlledState(VoiceConnectionStatus.Connecting),
        {
            subscribe: vi.fn(() => ({})),
            destroy: vi.fn(() =>
                connection.move(VoiceConnectionStatus.Destroyed),
            ),
        },
    );
    const input = new PassThrough();
    const output = new PassThrough();
    const resource = {
        playStream: new PassThrough({ objectMode: true }),
        ended: true,
        playbackDuration: 190_000,
    };
    const opus = {
        stream: output,
        completed: Promise.resolve(),
        close: vi.fn(async () => {
            output.destroy();
        }),
    };

    vi.mocked(transcodeMp3).mockReturnValue(opus);
    vi.mocked(joinVoiceChannel).mockReturnValue(
        connection as unknown as VoiceConnection,
    );
    vi.mocked(createAudioPlayer).mockReturnValue(
        player as unknown as AudioPlayer,
    );
    vi.mocked(createAudioResource).mockReturnValue(
        resource as unknown as AudioResource<null>,
    );
    const source = {
        resolve: vi
            .fn<
                (
                    _id: string,
                    _signal: AbortSignal,
                ) => Promise<ReturnType<typeof validateTrack>>
            >()
            .mockResolvedValue(validateTrack(approvedMetadata().data)),
        open: vi.fn().mockResolvedValue(input),
    };

    vi.mocked(AudiusSource).mockImplementation(function () {
        return source as unknown as AudiusSource;
    });

    return {
        client,
        text,
        voice,
        member,
        textPermissions,
        player,
        connection,
        input,
        resource,
        opus,
        source,
        denySpeak() {
            speakAllowed = false;
        },
        denySend() {
            sendAllowed = false;
        },
        execute: () => runMusicSmoke(environment, () => client),
    };
}

describe("music pilot permission lifecycle", () => {
    beforeEach(() => vi.clearAllMocks());

    it.each([
        "channel_update",
        "role_update",
        "role_delete",
        "member_update",
        "server_mute",
        "source_abort_error",
        "message_cleanup_failure",
    ])(
        "should_cancel_and_clean_session_when_%s_revokes_voice_access",
        async (event) => {
            //given
            const context = setup();
            const result = context.execute().then(
                () => ({ status: "completed" as const }),
                (cause: unknown) => ({ status: "failed" as const, cause }),
            );

            await vi.waitFor(() =>
                expect(joinVoiceChannel).toHaveBeenCalledOnce(),
            );
            context.connection.move(VoiceConnectionStatus.Ready);
            await vi.waitFor(() =>
                expect(context.player.play).toHaveBeenCalledOnce(),
            );
            context.player.move(AudioPlayerStatus.Playing);
            await Promise.resolve();
            await Promise.resolve();

            if (event === "message_cleanup_failure") {
                vi.mocked(context.client.rest.delete).mockRejectedValueOnce(
                    new Error("private cleanup details"),
                );
            }

            if (event === "source_abort_error") {
                context.source.resolve.mock.calls[0]![1].addEventListener(
                    "abort",
                    () => {
                        context.input.emit(
                            "error",
                            new Error("secondary input cancellation"),
                        );
                    },
                    { once: true },
                );
            }

            //when
            context.denySpeak();
            const role = { guild: context.voice.guild } as unknown as Role;

            if (
                [
                    "channel_update",
                    "source_abort_error",
                    "message_cleanup_failure",
                ].includes(event)
            ) {
                context.client.emit(
                    Events.ChannelUpdate,
                    context.voice as unknown as VoiceChannel,
                    context.voice as unknown as VoiceChannel,
                );
            }

            if (event === "role_update") {
                context.client.emit(Events.GuildRoleUpdate, role, role);
            }

            if (event === "role_delete") {
                context.client.emit(Events.GuildRoleDelete, role);
            }

            if (event === "member_update") {
                context.client.emit(
                    Events.GuildMemberUpdate,
                    context.member as unknown as GuildMember,
                    context.member as unknown as GuildMember,
                );
            }

            if (event === "server_mute") {
                context.client.emit(
                    Events.VoiceStateUpdate,
                    {} as VoiceState,
                    {
                        guild: context.voice.guild,
                        id: context.member.id,
                        channelId: context.voice.id,
                        serverMute: true,
                    } as unknown as VoiceState,
                );
            }

            try {
                //then
                await vi.waitFor(
                    () => expect(context.player.stop).toHaveBeenCalledOnce(),
                    {
                        timeout: 500,
                    },
                );
                expect(await result).toMatchObject({
                    status: "failed",
                    cause:
                        event === "message_cleanup_failure"
                            ? {
                                  phase: "music playback; cleanup incomplete",
                                  cause: {
                                      phase: "voice channel permissions revoked",
                                  },
                              }
                            : {
                                  phase:
                                      event === "server_mute"
                                          ? "voice playback muted"
                                          : "voice channel permissions revoked",
                              },
                });
                expect(context.input.destroyed).toBe(true);
                expect(context.resource.playStream.destroyed).toBe(true);
                expect(context.opus.close).toHaveBeenCalledOnce();
                expect(context.connection.destroy).toHaveBeenCalledOnce();
                expect(context.client.rest.delete).toHaveBeenCalledOnce();
                expect(context.client.destroy).toHaveBeenCalledOnce();
                expect(context.client.listenerCount(Events.ChannelUpdate)).toBe(
                    0,
                );
            } finally {
                // Release the controlled player even when the regression is still present.
                context.player.move(AudioPlayerStatus.Idle);
                await result;
            }
        },
    );

    it("should_reject_before_publication_when_send_is_denied_at_start", async () => {
        //given
        const context = setup();

        context.denySend();
        //when & then
        await expect(context.execute()).rejects.toThrow(
            "text channel permissions",
        );
        expect(context.client.rest.post).not.toHaveBeenCalled();
        expect(joinVoiceChannel).not.toHaveBeenCalled();
        expect(context.client.destroy).toHaveBeenCalledOnce();
    });

    it("should_avoid_publication_and_join_when_access_is_revoked_during_metadata_loading", async () => {
        //given
        const context = setup();
        let completeMetadata: (
            track: ReturnType<typeof validateTrack>,
        ) => void = () => {};

        context.source.resolve.mockReturnValueOnce(
            new Promise((resolve) => {
                completeMetadata = resolve;
            }),
        );
        const result = context.execute();
        const rejection = expect(result).rejects.toMatchObject({
            phase: "voice channel permissions revoked",
        });

        await vi.waitFor(() =>
            expect(context.source.resolve).toHaveBeenCalledOnce(),
        );
        //when
        context.denySpeak();
        context.client.emit(
            Events.ChannelUpdate,
            context.voice as unknown as VoiceChannel,
            context.voice as unknown as VoiceChannel,
        );
        //then
        await rejection;
        completeMetadata(validateTrack(approvedMetadata().data));
        await Promise.resolve();
        expect(context.client.rest.post).not.toHaveBeenCalled();
        expect(joinVoiceChannel).not.toHaveBeenCalled();
        expect(context.client.destroy).toHaveBeenCalledOnce();
        expect(context.client.listenerCount(Events.ChannelUpdate)).toBe(0);
    });

    it("should_finish_and_delete_own_credit_when_send_is_revoked_after_publication", async () => {
        //given
        const context = setup();
        let finished = false;
        const result = context.execute().then(() => {
            finished = true;
        });

        await vi.waitFor(() => expect(joinVoiceChannel).toHaveBeenCalledOnce());
        context.connection.move(VoiceConnectionStatus.Ready);
        await vi.waitFor(() =>
            expect(context.player.play).toHaveBeenCalledOnce(),
        );
        context.player.move(AudioPlayerStatus.Playing);
        await Promise.resolve();
        await Promise.resolve();
        expect(context.client.rest.post).toHaveBeenCalledOnce();
        const signal = context.source.resolve.mock.calls[0]![1];

        //when
        context.denySend();
        context.client.emit(
            Events.ChannelUpdate,
            { ...context.text } as unknown as TextChannel,
            context.text as unknown as TextChannel,
        );
        await Promise.resolve();
        //then
        expect(signal.aborted).toBe(false);
        expect(finished).toBe(false);
        expect(context.player.stop).not.toHaveBeenCalled();
        expect(context.client.rest.delete).not.toHaveBeenCalled();
        context.player.move(AudioPlayerStatus.Idle);
        await expect(result).resolves.toBeUndefined();
        expect(context.client.rest.delete).toHaveBeenCalledExactlyOnceWith(
            Routes.channelMessage(
                environment.DISCORD_TEXT_CHANNEL_ID,
                messageId,
            ),
            { signal: expect.any(AbortSignal) },
        );
        expect(context.client.rest.post).toHaveBeenCalledOnce();
        expect(context.player.stop).toHaveBeenCalledOnce();
        expect(context.opus.close).toHaveBeenCalledOnce();
        expect(context.connection.destroy).toHaveBeenCalledOnce();
        expect(context.client.destroy).toHaveBeenCalledOnce();
        expect(context.input.destroyed).toBe(true);
        expect(context.resource.playStream.destroyed).toBe(true);
        expect(context.textPermissions.has).toHaveBeenCalledOnce();
    });
});
