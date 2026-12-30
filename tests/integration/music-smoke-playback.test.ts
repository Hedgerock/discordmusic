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
    DiscordGatewayAdapterCreator,
    VoiceConnection,
} from "@discordjs/voice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MusicSmokePlayback } from "@discordmusic/adapters/discord/music-smoke-playback.js";
import { transcodeMp3 } from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import { createRequestPlayback } from "@discordmusic/app/create-request-playback.js";
import { musicLimits } from "@discordmusic/adapters/music/pilot-control.js";
import { validateTrack } from "@discordmusic/adapters/audius/audius-source.js";
import { approvedMetadata } from "../support/approved-audius-metadata.js";
import { deferred } from "../support/session-fixture.js";

vi.mock("@discordjs/voice", async (original) => ({
    ...(await original<typeof import("@discordjs/voice")>()),
    createAudioPlayer: vi.fn(),
    createAudioResource: vi.fn(),
    joinVoiceChannel: vi.fn(),
}));
vi.mock("../../src/adapters/audio/ffmpeg-opus.js", () => ({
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
const request = {
    guildId: "123456789012345678",
    voiceChannelId: "234567890123456789",
    trackReference: "audius:B0aN9",
};

function setup() {
    const abort = new AbortController();
    const player = Object.assign(new ControlledState(AudioPlayerStatus.Idle), {
        play: vi.fn(() => {
            player.move(AudioPlayerStatus.Buffering);
        }),
        pause: vi.fn(() => {
            player.move(AudioPlayerStatus.Paused);

            return true;
        }),
        unpause: vi.fn(() => {
            player.move(AudioPlayerStatus.Playing);

            return true;
        }),
        stop: vi.fn(() => {
            player.move(AudioPlayerStatus.Idle);

            return true;
        }),
    });
    const connection = Object.assign(
        new ControlledState(VoiceConnectionStatus.Connecting),
        {
            subscribe: vi.fn(() => ({})),
            destroy: vi.fn(() => {
                connection.move(VoiceConnectionStatus.Destroyed);
            }),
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
            .fn()
            .mockResolvedValue(validateTrack(approvedMetadata().data)),
        open: vi.fn().mockResolvedValue(input),
    };
    const message = { close: vi.fn().mockResolvedValue(undefined) };
    const announce = vi.fn().mockResolvedValue(message);
    const port = new MusicSmokePlayback({
        ...request,
        trackId: "B0aN9",
        ffmpegPath: "approved-ffmpeg.exe",
        adapterCreator: vi.fn() as DiscordGatewayAdapterCreator,
        source,
        announce,
        signal: abort.signal,
    });

    return {
        abort,
        player,
        connection,
        input,
        output,
        resource,
        opus,
        source,
        message,
        announce,
        port,
        execute: () => createRequestPlayback(port).execute(request),
    };
}
async function ready(context: ReturnType<typeof setup>) {
    await vi.waitFor(() => expect(joinVoiceChannel).toHaveBeenCalledOnce());
    context.connection.move(VoiceConnectionStatus.Ready);
    await vi.waitFor(() => expect(context.player.play).toHaveBeenCalledOnce());
    context.player.move(AudioPlayerStatus.Playing);
    await Promise.resolve();
    await Promise.resolve();
}

describe("one complete music playback through the core boundary", () => {
    it("should_keep_audio_resource_connection_and_attribution_when_paused_then_resumed", async () => {
        //given
        const context = setup();
        const result = context.execute();

        await ready(context);
        context.resource.playbackDuration = 12_000;
        //when
        expect(context.port.pause()).toBe(true);
        expect(context.port.positionMs()).toBe(12_000);
        //then
        expect(context.player.pause).toHaveBeenCalledWith(true);
        expect(context.connection.destroy).not.toHaveBeenCalled();
        expect(context.message.close).not.toHaveBeenCalled();
        expect(context.port.resume()).toBe(true);
        expect(createAudioPlayer).toHaveBeenCalledOnce();
        expect(createAudioResource).toHaveBeenCalledOnce();
        expect(context.source.open).toHaveBeenCalledOnce();
        context.resource.playbackDuration = 190_000;
        context.player.move(AudioPlayerStatus.Idle);
        expect(await result).toEqual({ status: "accepted" });
        expect(context.message.close).toHaveBeenCalledOnce();
        expect(context.connection.destroy).toHaveBeenCalledOnce();
        expect(context.port.pause()).toBe(false);
    });
    it("should_release_audio_and_attribution_when_cancelled_during_pause", async () => {
        //given
        const context = setup();
        const result = context.execute();

        await ready(context);
        context.port.pause();
        //when
        context.abort.abort(new Error("cancel during pause"));
        //then
        expect(await result).toMatchObject({ status: "failed" });
        expect(context.player.stop).toHaveBeenCalledOnce();
        expect(context.message.close).toHaveBeenCalledOnce();
        expect(context.connection.destroy).toHaveBeenCalledOnce();
        expect(context.opus.close).toHaveBeenCalledOnce();
    });

    it("should_bound_ffmpeg_completion_when_idle_arrives_but_process_does_not_exit", async () => {
        //given
        vi.useFakeTimers();
        const context = setup();

        context.opus.completed = new Promise(() => {});
        const result = context.execute();

        await vi.advanceTimersByTimeAsync(0);
        context.connection.move(VoiceConnectionStatus.Ready);
        await vi.advanceTimersByTimeAsync(0);
        context.player.move(AudioPlayerStatus.Playing);
        await vi.advanceTimersByTimeAsync(0);
        //when
        context.player.move(AudioPlayerStatus.Idle);
        await vi.advanceTimersByTimeAsync(musicLimits.exit);
        //then
        expect(await result).toMatchObject({
            status: "failed",
            cause: { phase: "FFmpeg completion (timeout)" },
        });
        expect(context.opus.close).toHaveBeenCalledOnce();
        expect(context.message.close).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("should_bound_publication_and_cleanup_when_remote_write_never_settles", async () => {
        //given
        vi.useFakeTimers();
        const context = setup();

        context.announce.mockReturnValueOnce(new Promise(() => {}));
        const result = context.execute();

        await vi.advanceTimersByTimeAsync(0);
        //when
        await vi.advanceTimersByTimeAsync(
            musicLimits.message + musicLimits.cleanup,
        );
        //then
        expect(await result).toMatchObject({
            status: "failed",
            cause: { phase: "attribution publication (timeout)" },
        });
        expect(context.port.cleanupIncomplete).toBe(true);
        expect(joinVoiceChannel).not.toHaveBeenCalled();
        expect(context.announce).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it("should_accept_only_after_full_consumption_and_cleanup_when_cycle_finishes", async () => {
        //given
        const context = setup();
        let finished = false;
        const result = context.execute().then((value) => {
            finished = true;

            return value;
        });

        //when
        await ready(context);
        expect(finished).toBe(false);
        context.player.move(AudioPlayerStatus.Idle);
        //then
        expect(await result).toEqual({ status: "accepted" });
        expect(context.source.resolve).toHaveBeenCalledExactlyOnceWith(
            "B0aN9",
            expect.any(AbortSignal),
        );
        expect(context.announce.mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(joinVoiceChannel).mock.invocationCallOrder[0]!,
        );
        expect(context.source.open).toHaveBeenCalledOnce();
        expect(context.player.play).toHaveBeenCalledOnce();
        expect(context.opus.close).toHaveBeenCalledOnce();
        expect(context.input.destroyed).toBe(true);
        expect(context.resource.playStream.destroyed).toBe(true);
        expect(context.connection.destroy).toHaveBeenCalledOnce();
        expect(context.message.close).toHaveBeenCalledOnce();
        expect(context.connection.listenerCount("stateChange")).toBe(0);
        await expect(context.port.requestPlayback(request)).rejects.toThrow(
            "one request",
        );
        expect(joinVoiceChannel).toHaveBeenCalledOnce();
    });

    it("should_wait_for_attribution_when_publication_is_pending", async () => {
        //given
        const context = setup();
        let publish: (message: typeof context.message) => void = () => {};

        context.announce.mockReturnValueOnce(
            new Promise((resolve) => {
                publish = resolve;
            }),
        );
        const result = context.execute();

        await vi.waitFor(() => expect(context.announce).toHaveBeenCalledOnce());
        //when
        expect(joinVoiceChannel).not.toHaveBeenCalled();
        publish(context.message);
        await ready(context);
        context.player.move(AudioPlayerStatus.Idle);
        //then
        expect(await result).toEqual({ status: "accepted" });
    });

    it.each(["resolve", "announce"])(
        "should_avoid_voice_when_%s_fails",
        async (phase) => {
            //given
            const context = setup();
            const cause = new Error(phase);

            if (phase === "resolve") {
                context.source.resolve.mockRejectedValueOnce(cause);
            } else {
                context.announce.mockRejectedValueOnce(cause);
            }

            //when
            const result = await context.execute();

            //then
            expect(result).toEqual({ status: "failed", cause });
            expect(joinVoiceChannel).not.toHaveBeenCalled();
            expect(transcodeMp3).not.toHaveBeenCalled();
        },
    );

    it.each(["deleted", "unknown", "delete_failed"])(
        "should_require_proof_of_late_publication_cleanup_when_%s",
        async (outcome) => {
            //given
            vi.useFakeTimers();
            const context = setup();
            const send = deferred<typeof context.message>();

            context.announce.mockReturnValueOnce(send.promise);
            const result = context.execute();

            await vi.advanceTimersByTimeAsync(
                musicLimits.message + musicLimits.cleanup + 1,
            );
            expect(await result).toMatchObject({ status: "failed" });
            const confirmed = context.port.confirmCleanup();

            //when
            if (outcome === "unknown") {
                send.reject(new Error("no response"));
            } else {
                if (outcome === "delete_failed") {
                    context.message.close.mockRejectedValueOnce(
                        new Error("delete failed"),
                    );
                }

                send.resolve(context.message);
            }

            //then
            expect(await confirmed).toBe(outcome === "deleted");
            expect(context.message.close).toHaveBeenCalledTimes(
                outcome === "unknown" ? 0 : 1,
            );
            expect(joinVoiceChannel).not.toHaveBeenCalled();
        },
    );

    it("should_release_late_message_when_cancelled_during_publication", async () => {
        //given
        const context = setup();
        let publish: (message: typeof context.message) => void = () => {};

        context.announce.mockReturnValueOnce(
            new Promise((resolve) => {
                publish = resolve;
            }),
        );
        const result = context.execute();

        await vi.waitFor(() => expect(context.announce).toHaveBeenCalledOnce());
        const cause = new Error("gateway closed");

        //when
        context.abort.abort(cause);
        publish(context.message);
        //then
        expect(await result).toEqual({ status: "failed", cause });
        expect(context.message.close).toHaveBeenCalledOnce();
        expect(joinVoiceChannel).not.toHaveBeenCalled();
    });

    it("should_release_message_and_connection_when_audio_open_fails", async () => {
        //given
        const context = setup();
        const cause = new Error("upstream failed");

        context.source.open.mockRejectedValueOnce(cause);
        const result = context.execute();

        await vi.waitFor(() => expect(joinVoiceChannel).toHaveBeenCalledOnce());
        //when
        context.connection.move(VoiceConnectionStatus.Ready);
        //then
        expect(await result).toEqual({ status: "failed", cause });
        expect(context.connection.destroy).toHaveBeenCalledOnce();
        expect(context.message.close).toHaveBeenCalledOnce();
        expect(context.player.play).not.toHaveBeenCalled();
    });

    it.each(["player", "connection", "ffmpeg", "cancel", "input"])(
        "should_preserve_error_when_%s_fails_before_late_idle",
        async (phase) => {
            //given
            const context = setup();
            const cause = new Error(phase);
            let rejectProcess: (cause: unknown) => void = () => {};

            context.opus.completed = new Promise((_, reject) => {
                rejectProcess = reject;
            });
            context.message.close.mockRejectedValueOnce(
                new Error("secondary cleanup failure"),
            );
            const result = context.execute();

            await ready(context);

            //when
            if (phase === "player") {
                context.player.emit("error", cause);
            }

            if (phase === "connection") {
                context.connection.emit("error", cause);
            }

            if (phase === "ffmpeg") {
                rejectProcess(cause);
            }

            if (phase === "cancel") {
                context.abort.abort(cause);
            }

            if (phase === "input") {
                context.input.emit("error", cause);
            }

            context.player.move(AudioPlayerStatus.Idle);
            //then
            expect(await result).toEqual({ status: "failed", cause });
            expect(context.opus.close).toHaveBeenCalledOnce();
            expect(context.connection.destroy).toHaveBeenCalledOnce();
            expect(context.message.close).toHaveBeenCalledOnce();
            context.player.emit("error", new Error("late event"));
            expect(context.port.cleanupIncomplete).toBe(true);
            context.connection.move(VoiceConnectionStatus.Ready);
            expect(context.player.play).toHaveBeenCalledOnce();
        },
    );

    it.each([0, 2_000, 180_000, 210_000])(
        "should_reject_short_or_wrong_duration_when_consumed_ms_is_%s",
        async (duration) => {
            //given
            const context = setup();

            context.resource.playbackDuration = duration;
            const result = context.execute();

            await ready(context);
            //when
            context.player.move(AudioPlayerStatus.Idle);
            //then
            expect(await result).toMatchObject({
                status: "failed",
                cause: { phase: "full track consumption" },
            });
            expect(context.message.close).toHaveBeenCalledOnce();
        },
    );

    it.each(["connection", "start", "finish"])(
        "should_bound_wait_and_cleanup_when_%s_times_out",
        async (phase) => {
            //given
            vi.useFakeTimers();
            const context = setup();
            const result = context.execute();

            await vi.advanceTimersByTimeAsync(0);

            if (phase !== "connection") {
                context.connection.move(VoiceConnectionStatus.Ready);
                await vi.advanceTimersByTimeAsync(0);
            }

            if (phase === "finish") {
                context.player.move(AudioPlayerStatus.Playing);
                await vi.advanceTimersByTimeAsync(0);
            }

            //when
            await vi.advanceTimersByTimeAsync(
                phase === "finish"
                    ? 205_000
                    : musicLimits[
                          phase === "connection" ? "connection" : "start"
                      ],
            );
            //then
            expect(await result).toMatchObject({
                status: "failed",
                cause: { message: expect.stringContaining("timeout") },
            });
            expect(context.connection.destroy).toHaveBeenCalledOnce();
            expect(context.message.close).toHaveBeenCalledOnce();
            expect(vi.getTimerCount()).toBe(0);
        },
    );

    it("should_allow_longer_than_fixture_wait_when_full_music_is_still_playing", async () => {
        //given
        vi.useFakeTimers();
        const context = setup();
        let settled = false;
        const result = context.execute().then((value) => {
            settled = true;

            return value;
        });

        await vi.advanceTimersByTimeAsync(0);
        context.connection.move(VoiceConnectionStatus.Ready);
        await vi.advanceTimersByTimeAsync(0);
        context.player.move(AudioPlayerStatus.Playing);
        await vi.advanceTimersByTimeAsync(0);
        //when
        await vi.advanceTimersByTimeAsync(60_000);
        //then
        expect(settled).toBe(false);
        context.player.move(AudioPlayerStatus.Idle);
        expect(await result).toEqual({ status: "accepted" });
    });

    it("should_attempt_all_releases_when_ffmpeg_cleanup_throws", async () => {
        //given
        const context = setup();
        const cause = new Error("kill failed");

        context.opus.close.mockRejectedValueOnce(cause);
        const result = context.execute();

        await ready(context);
        //when
        context.player.move(AudioPlayerStatus.Idle);
        //then
        expect(await result).toEqual({ status: "failed", cause });
        expect(context.connection.destroy).toHaveBeenCalledOnce();
        expect(context.message.close).toHaveBeenCalledOnce();
    });

    it("should_fail_when_attribution_cannot_be_removed", async () => {
        //given
        const context = setup();
        const cause = new Error("delete denied");

        context.message.close.mockRejectedValueOnce(cause);
        const result = context.execute();

        await ready(context);
        //when
        context.player.move(AudioPlayerStatus.Idle);
        //then
        expect(await result).toEqual({ status: "failed", cause });
    });

    it("should_reject_mismatched_request_before_external_operations", async () => {
        //given
        const context = setup();
        //when
        const result = await createRequestPlayback(context.port).execute({
            ...request,
            trackReference: "fixture:voice-smoke",
        });

        //then
        expect(result.status).toBe("failed");
        expect(context.source.resolve).not.toHaveBeenCalled();
        expect(context.announce).not.toHaveBeenCalled();
    });
});
