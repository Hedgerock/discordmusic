import { EventEmitter } from "node:events";
import type { ReadStream } from "node:fs";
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

import {
    VoiceSmokePlayback,
    voiceSmokeTimeouts,
} from "@discordmusic/adapters/discord/voice-smoke-playback.js";
import { createRequestPlayback } from "@discordmusic/app/create-request-playback.js";

vi.mock("@discordjs/voice", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@discordjs/voice")>()),
    createAudioPlayer: vi.fn(),
    createAudioResource: vi.fn(),
    joinVoiceChannel: vi.fn(),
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
    trackReference: "fixture:voice-smoke",
};

function setup(
    sourcePath = new URL(
        "../../fixtures/audio/voice-smoke.ogg",
        import.meta.url,
    ),
    signal?: AbortSignal,
) {
    const player = Object.assign(new ControlledState(AudioPlayerStatus.Idle), {
        play: vi.fn(() => {
            player.move(AudioPlayerStatus.Buffering);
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
    const stream = new PassThrough({ objectMode: true });
    const resource = {
        playStream: stream,
        ended: true,
        playbackDuration: 2_000,
    };

    vi.mocked(createAudioPlayer).mockReturnValue(
        player as unknown as AudioPlayer,
    );
    vi.mocked(joinVoiceChannel).mockReturnValue(
        connection as unknown as VoiceConnection,
    );
    vi.mocked(createAudioResource).mockReturnValue(
        resource as unknown as AudioResource<null>,
    );
    const port = new VoiceSmokePlayback({
        ...request,
        adapterCreator: vi.fn() as DiscordGatewayAdapterCreator,
        sourcePath,
        ...(signal ? { signal } : {}),
    });
    const execute = () => createRequestPlayback(port).execute(request);
    const source = () =>
        vi.mocked(createAudioResource).mock.calls[0]?.[0] as
            ReadStream | undefined;

    return { player, connection, resource, stream, port, execute, source };
}

async function start(context: ReturnType<typeof setup>) {
    context.connection.move(VoiceConnectionStatus.Ready);
    await vi.waitFor(() => expect(context.player.play).toHaveBeenCalledOnce());
    context.player.move(AudioPlayerStatus.Playing);
    await Promise.resolve();
    await Promise.resolve();
}

describe("one shot voice playback through the application boundary", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it("should_accept_only_after_consumption_and_cleanup_when_cycle_finishes", async () => {
        //given
        const context = setup();
        let settled = false;
        const result = context.execute().then((value) => {
            settled = true;

            return value;
        });

        //when
        await start(context);
        expect(settled).toBe(false);
        context.player.move(AudioPlayerStatus.Idle);
        //then
        expect(await result).toEqual({ status: "accepted" });
        expect(context.player.play).toHaveBeenCalledOnce();
        expect(context.player.stop).toHaveBeenCalledWith(true);
        expect(context.stream.destroyed).toBe(true);
        expect(context.source()?.destroyed).toBe(true);
        expect(context.connection.destroy).toHaveBeenCalledOnce();
        expect(context.connection.listenerCount("stateChange")).toBe(0);
        await expect(context.port.requestPlayback(request)).rejects.toThrow(
            "one request",
        );
        expect(joinVoiceChannel).toHaveBeenCalledOnce();
        expect(createAudioResource).toHaveBeenCalledWith(expect.anything(), {
            inputType: "ogg/opus",
            inlineVolume: false,
        });
    });

    it("should_preserve_primary_error_when_idle_and_cleanup_errors_follow", async () => {
        //given
        const context = setup();
        const primary = new Error("resource failed");

        context.player.stop.mockImplementation(() => {
            throw new Error("stop failed");
        });
        const result = context.execute();

        await start(context);
        //when
        context.player.emit("error", primary);
        context.player.move(AudioPlayerStatus.Idle);
        //then
        expect(await result).toEqual({ status: "failed", cause: primary });
        expect(context.connection.destroy).toHaveBeenCalledOnce();
        expect(context.stream.destroyed).toBe(true);
        context.player.emit("error", new Error("late event"));
        context.connection.move(VoiceConnectionStatus.Ready);
        expect(context.player.play).toHaveBeenCalledOnce();
    });

    it.each(["error", "disconnect", "cancel", "stream"])(
        "should_fail_and_cleanup_when_%s_occurs_during_playback",
        async (kind) => {
            //given
            const abort = new AbortController();
            const context = setup(undefined, abort.signal);
            const cause = new Error(kind);
            const result = context.execute();

            await start(context);

            //when
            if (kind === "error") {
                context.connection.emit("error", cause);
            }

            if (kind === "disconnect") {
                context.connection.move(VoiceConnectionStatus.Disconnected);
            }

            if (kind === "cancel") {
                abort.abort(cause);
            }

            if (kind === "stream") {
                context.stream.emit("error", cause);
            }

            //then
            const outcome = await result;

            expect(outcome.status).toBe("failed");

            if (kind !== "disconnect") {
                expect(outcome).toEqual({ status: "failed", cause });
            }

            expect(context.connection.destroy).toHaveBeenCalledOnce();
            expect(context.player.stop).toHaveBeenCalledOnce();
            expect(context.source()?.destroyed).toBe(true);
        },
    );

    it.each(["connection", "start", "finish"] as const)(
        "should_fail_and_cleanup_when_%s_times_out",
        async (phase) => {
            //given
            vi.useFakeTimers();
            const context = setup();
            const result = context.execute();

            if (phase !== "connection") {
                context.connection.move(VoiceConnectionStatus.Ready);
                await vi.advanceTimersByTimeAsync(0);
                expect(context.player.play).toHaveBeenCalledOnce();
            }

            if (phase === "finish") {
                context.player.move(AudioPlayerStatus.Playing);
                await vi.advanceTimersByTimeAsync(0);
            }

            //when
            await vi.advanceTimersByTimeAsync(voiceSmokeTimeouts[phase]);
            //then
            expect(await result).toMatchObject({
                status: "failed",
                cause: { message: expect.stringContaining("timeout") },
            });
            expect(context.connection.destroy).toHaveBeenCalledOnce();
            expect(context.stream.destroyed).toBe(true);
            context.connection.move(VoiceConnectionStatus.Ready);
            expect(context.player.play).toHaveBeenCalledTimes(
                phase === "connection" ? 0 : 1,
            );
            expect(context.player.listenerCount("stateChange")).toBe(0);
            expect(vi.getTimerCount()).toBe(0);
        },
    );

    it("should_fail_when_fixture_file_is_missing", async () => {
        //given
        const context = setup(
            new URL("../../fixtures/audio/absent.ogg", import.meta.url),
        );
        //when
        const outcome = await context.execute();

        //then
        expect(outcome).toMatchObject({
            status: "failed",
            cause: { code: "ENOENT" },
        });
        expect(context.connection.destroy).toHaveBeenCalledOnce();
        expect(context.player.play).not.toHaveBeenCalled();
    });

    it("should_release_allocated_stream_when_resource_creation_throws", async () => {
        //given
        const context = setup();
        const cause = new Error("demux failed");

        vi.mocked(createAudioResource).mockImplementationOnce(() => {
            throw cause;
        });
        //when
        const outcome = await context.execute();

        //then
        expect(outcome).toEqual({ status: "failed", cause });
        expect(context.source()?.destroyed).toBe(true);
        expect(joinVoiceChannel).not.toHaveBeenCalled();
    });

    it("should_fail_when_idle_arrives_without_resource_consumption", async () => {
        //given
        const context = setup();

        context.resource.playbackDuration = 0;
        const result = context.execute();

        await start(context);
        //when
        context.player.move(AudioPlayerStatus.Idle);
        //then
        expect(await result).toMatchObject({ status: "failed" });
        expect(context.connection.destroy).toHaveBeenCalledOnce();
    });

    it.each(["trackReference", "guildId", "voiceChannelId"])(
        "should_reject_request_when_%s_differs_from_configuration",
        async (field) => {
            //given
            const context = setup();
            //when
            const result = await createRequestPlayback(context.port).execute({
                ...request,
                [field]: "unexpected",
            });

            //then
            expect(result.status).toBe("failed");
            expect(joinVoiceChannel).not.toHaveBeenCalled();
            expect(createAudioResource).not.toHaveBeenCalled();
        },
    );

    it("should_report_cleanup_error_when_cycle_itself_succeeds", async () => {
        //given
        const context = setup();
        const cause = new Error("connection release failed");

        context.connection.destroy.mockImplementationOnce(() => {
            throw cause;
        });
        const result = context.execute();

        await start(context);
        //when
        context.player.move(AudioPlayerStatus.Idle);
        //then
        expect(await result).toEqual({ status: "failed", cause });
        expect(context.player.stop).toHaveBeenCalledOnce();
        expect(context.stream.destroyed).toBe(true);
    });
});
