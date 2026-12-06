import { ChannelType, Client, Events } from "discord.js";
import type { GuildMember, VoiceChannel, VoiceState } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MusicPlayback } from "@discordmusic/adapters/discord/music-playback.js";
import type { MusicPlaybackOptions } from "@discordmusic/adapters/discord/music-playback.js";
import {
    createDiscordSessionRunner,
    sessionTrack,
} from "@discordmusic/adapters/discord/session-runner.js";
import { prepareSessionChannels } from "@discordmusic/adapters/discord/session-channels.js";
import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";
import type { SessionPlayerControl } from "@discordmusic/adapters/session/playback-sessions.js";
import {
    SessionStop,
    SessionUnavailable,
} from "@discordmusic/adapters/session/playback-sessions.js";
import { sessionRequest as request } from "../support/session-fixture.js";

const controlled = vi.hoisted(() => ({
    cleanupIncomplete: false,
    failureBeforeCleanup: false,
    pause: vi.fn(() => true),
    resume: vi.fn(() => true),
    positionMs: vi.fn(() => 12_000),
    request: vi.fn<(options: MusicPlaybackOptions) => Promise<void>>(),
}));

vi.mock("../../src/adapters/discord/music-playback.js", () => ({
    MusicPlayback: vi.fn(function (options: MusicPlaybackOptions) {
        return {
            pause: controlled.pause,
            resume: controlled.resume,
            positionMs: controlled.positionMs,
            requestPlayback: () => controlled.request(options),
            get cleanupIncomplete() {
                return controlled.cleanupIncomplete;
            },
            get failureBeforeCleanup() {
                return controlled.failureBeforeCleanup;
            },
        };
    }),
}));
vi.mock("../../src/adapters/discord/session-channels.js", () => ({
    prepareSessionChannels: vi.fn(),
}));
function setup() {
    const client = new Client({
        intents: [],
        rest: { hashSweepInterval: 0, handlerSweepInterval: 0 },
    });
    const guild = { id: request.guildId, voiceAdapterCreator: vi.fn() };
    const permissions = { has: vi.fn(() => true) };
    const voice = {
        id: request.voiceChannelId,
        guild,
        type: ChannelType.GuildVoice,
        permissionsFor: () => permissions,
    } as unknown as VoiceChannel;
    const member = { id: "bot", guild } as unknown as GuildMember;

    vi.mocked(prepareSessionChannels).mockResolvedValue({
        voice,
        member,
        text: {} as Awaited<ReturnType<typeof prepareSessionChannels>>["text"],
    });
    const verify = vi.fn().mockResolvedValue(undefined);
    const cancellation = new AbortController();
    const state = vi.fn();
    const run = createDiscordSessionRunner(client, {
        guilds: [{ guildId: request.guildId, textChannelId: "fixed-text" }],
        ffmpegPath: "approved-binary",
        verify,
    });

    return {
        client,
        guild,
        voice,
        member,
        permissions,
        verify,
        cancellation,
        state,
        execute: (attach?: (control: SessionPlayerControl) => void) =>
            run(request, cancellation.signal, state, attach),
    };
}
describe("Discord session runner cleanup and cancellation", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        controlled.cleanupIncomplete = false;
        controlled.failureBeforeCleanup = false;
        controlled.request.mockImplementation(async (options) => {
            options.onState?.("playing");
        });
    });
    it("should_reverify_binary_and_release_watchers_when_sequential_sessions_complete", async () => {
        //given
        const context = setup();
        //when
        const first = await context.execute();
        const second = await context.execute();

        //then
        expect(first).toEqual({ outcome: "completed", cleanupComplete: true });
        expect(second).toEqual(first);
        expect(context.verify).toHaveBeenCalledTimes(2);
        expect(MusicPlayback).toHaveBeenCalledTimes(2);
        expect(context.client.listenerCount(Events.ChannelUpdate)).toBe(0);
        expect(context.client.listenerCount(Events.VoiceStateUpdate)).toBe(0);
        expect(context.state).toHaveBeenCalledWith("playing");
        expect(context.state).toHaveBeenLastCalledWith("stopping");
        expect(Object.keys(sessionTrack).sort()).toEqual([
            "artist",
            "attribution",
            "durationSeconds",
            "title",
            "trackReference",
        ]);
    });
    it("should_stop_before_effects_when_preparation_is_already_cancelled", async () => {
        //given
        const context = setup();

        context.cancellation.abort(new SessionStop());
        //when
        const result = await context.execute();

        //then
        expect(result).toEqual({ outcome: "stopped", cleanupComplete: true });
        expect(context.verify).not.toHaveBeenCalled();
        expect(MusicPlayback).not.toHaveBeenCalled();
    });
    it.each(["permission", "mute"])(
        "should_fail_and_remove_watchers_when_voice_%s_changes",
        async (condition) => {
            //given
            const context = setup();

            controlled.request.mockImplementation(
                (options) =>
                    new Promise((_, reject) =>
                        options.signal.addEventListener(
                            "abort",
                            () => reject(options.signal.reason),
                            {
                                once: true,
                            },
                        ),
                    ),
            );
            const result = context.execute();

            await vi.waitFor(() =>
                expect(controlled.request).toHaveBeenCalledOnce(),
            );

            //when
            if (condition === "permission") {
                context.permissions.has.mockReturnValue(false);
                context.client.emit(
                    Events.ChannelUpdate,
                    context.voice,
                    context.voice,
                );
            } else {
                const next = {
                    id: context.member.id,
                    guild: context.guild,
                    channelId: request.voiceChannelId,
                    serverMute: true,
                } as unknown as VoiceState;

                context.client.emit(Events.VoiceStateUpdate, next, next);
            }

            //then
            expect(await result).toMatchObject({
                outcome: "failed",
                cleanupComplete: true,
                error: {
                    code:
                        condition === "permission"
                            ? "VOICE_ACCESS_REVOKED"
                            : "SERVER_MUTED",
                },
            });
            expect(context.client.listenerCount(Events.ChannelUpdate)).toBe(0);
            expect(context.client.listenerCount(Events.VoiceStateUpdate)).toBe(
                0,
            );
        },
    );
    it("should_cancel_paused_playback_when_voice_permission_is_revoked", async () => {
        //given
        const app = setup();
        let control: SessionPlayerControl | undefined;

        controlled.request.mockImplementation(
            (options) =>
                new Promise((_, reject) =>
                    options.signal.addEventListener(
                        "abort",
                        () => reject(options.signal.reason),
                        {
                            once: true,
                        },
                    ),
                ),
        );
        const result = app.execute((value) => {
            control = value;
        });

        await vi.waitFor(() => expect(control).toBeDefined());
        expect(control!.pause()).toBe(true);
        expect(control!.positionMs()).toBe(12_000);
        //when
        app.permissions.has.mockReturnValue(false);
        app.client.emit(Events.ChannelUpdate, app.voice, app.voice);
        //then
        expect(await result).toMatchObject({
            outcome: "failed",
            cleanupComplete: true,
            error: { code: "VOICE_ACCESS_REVOKED" },
        });
        expect(app.client.listenerCount(Events.ChannelUpdate)).toBe(0);
        expect(controlled.pause).toHaveBeenCalledOnce();
    });
    it("should_publish_a_controlled_error_when_pause_deadline_expires", async () => {
        //given
        const app = setup();

        controlled.request.mockRejectedValue(
            new MusicPilotFailure("pause (timeout)"),
        );
        //when
        const result = await app.execute();

        //then
        expect(result).toMatchObject({
            outcome: "failed",
            cleanupComplete: true,
            error: { code: "PAUSE_EXPIRED" },
        });
    });
    it("should_preserve_controlled_stop_when_cancellation_arrives_during_cleanup", async () => {
        //given
        const context = setup();

        controlled.request.mockImplementation(async (options) => {
            options.onState?.("stopping");
            context.cancellation.abort(new SessionStop());
        });
        //when
        const result = await context.execute();

        //then
        expect(result).toEqual({ outcome: "stopped", cleanupComplete: true });
    });
    it("should_report_discord_loss_when_runtime_cancels_session", async () => {
        //given
        const context = setup();

        controlled.request.mockImplementation(async () => {
            throw new SessionUnavailable({ cause: new Error("private-token") });
        });
        //when
        const result = await context.execute();

        //then
        expect(result).toMatchObject({
            outcome: "failed",
            cleanupComplete: true,
            error: {
                code: "DISCORD_UNAVAILABLE",
                message: "Discord runtime is unavailable.",
            },
        });
        expect(JSON.stringify(result.error)).not.toContain("private");
    });
    it("should_report_cleanup_failure_when_playback_itself_succeeded", async () => {
        //given
        const context = setup();

        controlled.cleanupIncomplete = true;
        controlled.request.mockRejectedValue(
            new Error("private deletion failure"),
        );
        //when
        const result = await context.execute();

        //then
        expect(result).toMatchObject({
            outcome: "failed",
            cleanupComplete: false,
            error: { code: "CLEANUP_INCOMPLETE" },
        });
    });
    it("should_preserve_primary_failure_when_cleanup_also_fails", async () => {
        //given
        const context = setup();

        controlled.cleanupIncomplete = true;
        controlled.failureBeforeCleanup = true;
        const cause = new MusicPilotFailure("track resolution", {
            cause: new Error("private URL"),
        });

        controlled.request.mockRejectedValue(cause);
        //when
        const result = await context.execute();

        //then
        expect(result).toMatchObject({
            outcome: "failed",
            cleanupComplete: false,
            error: { code: "SOURCE_UNAVAILABLE" },
            cause,
        });
        expect(JSON.stringify(result.error)).not.toContain("private");
    });
});
