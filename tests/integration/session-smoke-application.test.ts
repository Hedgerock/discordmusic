import { afterEach, describe, expect, it, vi } from "vitest";

import { ChangeQueue } from "@discordmusic/core/use-case/change-queue.js";
import { StartPlaylistPlayback } from "@discordmusic/core/use-case/start-playlist-playback.js";
import { PlaybackSessions } from "@discordmusic/adapters/session/playback-sessions.js";
import { sessionTrack } from "@discordmusic/adapters/discord/session-runner.js";
import {
    ReadPlayback,
    SetPlaybackPaused,
    StartPlayback,
    StopPlayback,
} from "@discordmusic/core/use-case/control-playback.js";
import {
    readSessionSmokeConfig,
    runSessionSmoke,
} from "@discordmusic/app/run-session-smoke.js";
import { startMusicBackend } from "@discordmusic/app/start-music-backend.js";
import type { MusicBackend } from "@discordmusic/app/start-music-backend.js";
import { sessionRequest as request } from "../support/session-fixture.js";

vi.mock("../../src/app/start-music-backend.js", () => ({
    startMusicBackend: vi.fn(),
}));
const environment = {
    DISCORD_TOKEN: "private-token",
    DISCORD_GUILD_ID: request.guildId,
    DISCORD_TEXT_CHANNEL_ID: "345678901234567890",
    DISCORD_VOICE_CHANNEL_ID: request.voiceChannelId,
    DISCORD_TEST_USER_ID: request.actorId,
};

function setup(firstFails = false) {
    let starts = 0;
    const sessions = new PlaybackSessions({
        guildIds: [request.guildId],
        tracks: [sessionTrack],
        isReady: () => true,
        run: async (_request, signal, state) => {
            starts += 1;

            if (firstFails) {
                return { outcome: "failed", cleanupComplete: true };
            }

            if (starts === 1) {
                return { outcome: "completed", cleanupComplete: true };
            }

            state("playing");

            return new Promise((resolve) =>
                signal.addEventListener(
                    "abort",
                    () =>
                        resolve({ outcome: "stopped", cleanupComplete: true }),
                    { once: true },
                ),
            );
        },
    });
    const access = {
        check: vi.fn().mockResolvedValue({
            status: "available",
            actorVoiceChannelId: request.voiceChannelId,
            canView: true,
            canConnect: true,
            botCanPlay: true,
        }),
    };
    const commands = {
        startPlaylist: new StartPlaylistPlayback(access, {
            startPlaylist: () => ({
                status: "rejected",
                code: "PLAYBACK_NOT_READY",
            }),
        }),
        queue: new ChangeQueue(access, {
            read: (id) => sessions.read(id),
            mutateQueue: () => ({
                status: "rejected",
                code: "PLAYBACK_NOT_READY",
            }),
        }),
        pause: new SetPlaybackPaused(access, sessions),
        start: new StartPlayback(access, sessions),
        stop: new StopPlayback(access, sessions),
        read: new ReadPlayback(access, sessions),
    };
    const close = vi.fn(() => sessions.close());
    const backend: MusicBackend = {
        commands,
        close,
        isReady: () => true,
        readSnapshot: (guildId: string) => sessions.read(guildId),
        address: { port: 0, address: "127.0.0.1", family: "IPv4" },
    };

    vi.mocked(startMusicBackend).mockResolvedValue(backend);

    return { sessions, commands, close };
}
describe("two-session diagnostic orchestration", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });
    it("should_complete_then_stop_another_session_when_runtime_is_reused", async () => {
        //given
        vi.useFakeTimers();
        vi.spyOn(console, "info").mockImplementation(() => {});
        const context = setup();
        const start = vi.spyOn(context.commands.start, "execute");
        const stop = vi.spyOn(context.commands.stop, "execute");
        //when
        const result = runSessionSmoke(environment);

        await vi.advanceTimersByTimeAsync(5_000);
        await result;
        //then
        expect(startMusicBackend).toHaveBeenCalledOnce();
        expect(start).toHaveBeenCalledTimes(2);
        expect(start.mock.calls[0]?.[0].requestId).not.toBe(
            start.mock.calls[1]?.[0].requestId,
        );
        expect(stop).toHaveBeenCalledOnce();
        expect(context.sessions.read(request.guildId)).toMatchObject({
            state: "stopped",
            cleanupComplete: true,
        });
        expect(context.close).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_close_runtime_without_second_start_when_first_track_fails", async () => {
        //given
        vi.useFakeTimers();
        const context = setup(true);
        const start = vi.spyOn(context.commands.start, "execute");
        const result = runSessionSmoke(environment);
        const rejection = expect(result).rejects.toThrow(
            "unexpected session result",
        );

        //when
        await vi.advanceTimersByTimeAsync(500);
        //then
        await rejection;
        expect(start).toHaveBeenCalledOnce();
        expect(context.close).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_require_own_test_user_and_use_ephemeral_port_when_smoke_is_configured", () => {
        //given & when
        const config = readSessionSmokeConfig({
            ...environment,
            SERVER_PORT: "3001",
        });

        //then
        expect(config.backend.port).toBe(0);
        expect(config.actorId).toBe(request.actorId);
        expect(() =>
            readSessionSmokeConfig({
                ...environment,
                DISCORD_TEST_USER_ID: "",
            }),
        ).toThrow("DISCORD_TEST_USER_ID");
    });
});
