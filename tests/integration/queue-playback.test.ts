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
import { ChannelType, Events } from "discord.js";
import type { Client, GuildMember, VoiceChannel } from "discord.js";
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi,
} from "vitest";

import { PlaybackQueue } from "@discordmusic/core/model/playback-queue.js";
import type { SessionTrack } from "@discordmusic/core/model/playback-session.js";
import { youtubePlan } from "../support/youtube-plan.js";
import { YoutubeProbeFailure } from "@discordmusic/adapters/youtube/probe-input.js";
import { YoutubeExtractor } from "@discordmusic/adapters/youtube/source-metadata.js";
import { YoutubeMusicSource } from "@discordmusic/adapters/youtube/music-source.js";
import { BackendMetrics } from "@discordmusic/adapters/diagnostics/backend-metrics.js";
import { DiagnosticLog } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import { DiscordQueuePlayback } from "@discordmusic/adapters/discord/queue-playback.js";
import {
    transcodeAudio,
    transcodeMp3,
} from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import { prepareSessionChannels } from "@discordmusic/adapters/discord/session-channels.js";
import { publishAttribution } from "@discordmusic/adapters/discord/music-attribution.js";
import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";
import { PendingCleanup } from "@discordmusic/adapters/music/cleanup-confirmation.js";
import { SessionStop } from "@discordmusic/adapters/session/playback-sessions.js";
import { QueueSessions } from "@discordmusic/adapters/session/queue-sessions.js";
import { validateTrack } from "@discordmusic/adapters/audius/audius-source.js";
import type { QueueSnapshot } from "@discordmusic/core/model/playback-queue.js";
import { approvedMetadata } from "../support/approved-audius-metadata.js";
import {
    deferred,
    sessionRequest as request,
    sessionTrack,
} from "../support/session-fixture.js";
import type {
    AnalysisLease,
    AnalysisPool,
} from "@discordmusic/adapters/audio/audio-analysis.js";

const source = vi.hoisted(() => ({ resolve: vi.fn(), open: vi.fn() }));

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
    AudiusSource: vi.fn(function () {
        return source;
    }),
}));
vi.mock("../../src/adapters/audio/ffmpeg-opus.js", () => ({
    transcodeMp3: vi.fn(),
    transcodeAudio: vi.fn(),
    verifyFfmpeg: vi.fn(),
}));
vi.mock("../../src/adapters/discord/session-channels.js", () => ({
    prepareSessionChannels: vi.fn(),
}));
vi.mock(
    "../../src/adapters/discord/music-attribution.js",
    async (original) => ({
        ...(await original<
            typeof import("../../src/adapters/discord/music-attribution.js")
        >()),
        publishAttribution: vi.fn(),
    }),
);

class ControlledState extends EventEmitter {
    state: { status: string };
    constructor(status: string) {
        super();
        this.state = { status };
    }
    move(status: string) {
        const before = this.state;

        this.state = { status };
        this.emit("stateChange", before, this.state);
        this.emit(status, before, this.state);
    }
}
function setup(
    count = 2,
    analysis?: AnalysisPool,
    diagnosticLog?: DiagnosticLog,
    tracks?: readonly SessionTrack[],
    sourceCleanup?: (track: SessionTrack) => Promise<void>,
    waitForUpcoming?: (signal: AbortSignal) => Promise<void>,
    persistent?: {
        queue: PlaybackQueue;
        signal: AbortSignal;
        changed: () => void;
    },
) {
    const controller = new AbortController();
    const trace: string[] = [];
    const snapshots: QueueSnapshot[] = [];
    const client = new EventEmitter() as unknown as Client;
    const permissions = { has: vi.fn(() => true) };
    const guild = {
        id: request.guildId,
        voiceAdapterCreator: vi.fn(),
        voiceStates: {
            cache: new Map([
                [
                    "human",
                    {
                        id: "human",
                        channelId: request.voiceChannelId,
                        member: { user: { bot: false } },
                    },
                ],
            ]),
        },
        members: { me: { id: "bot" } },
        channels: { cache: new Map() },
    };
    const text = {
        id: "fixed-text",
        guild,
        type: ChannelType.GuildText,
        permissionsFor: () => permissions,
    };

    guild.channels.cache.set(text.id, text);
    const voice = {
        id: request.voiceChannelId,
        guild,
        type: ChannelType.GuildVoice,
        permissionsFor: () => permissions,
    } as unknown as VoiceChannel;
    const member = { id: "bot", guild } as unknown as GuildMember;
    const unsubscribe = vi.fn();
    const connection = Object.assign(
        new ControlledState(VoiceConnectionStatus.Connecting),
        {
            subscribe: vi.fn(() => ({ unsubscribe })),
            destroy: vi.fn(() => {
                trace.push("voice-close");
                connection.move(VoiceConnectionStatus.Destroyed);
            }),
        },
    );
    const player = Object.assign(new ControlledState(AudioPlayerStatus.Idle), {
        play: vi.fn(() => player.move(AudioPlayerStatus.Buffering)),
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
    const inputs = Array.from({ length: count }, () => new PassThrough());
    const resources = inputs.map(() => ({
        playStream: new PassThrough({ objectMode: true }),
        ended: true,
        playbackDuration: 0,
    }));
    const processes = inputs.map((_, i) => ({
        stream: new PassThrough(),
        completed: Promise.resolve(),
        close: vi.fn(async () => {
            trace.push("process-close-" + i);
        }),
    }));
    const messages = inputs.map((_, i) => ({
        close: vi.fn(async () => {
            trace.push("message-close-" + i);
        }),
    }));
    let opens = 0,
        transcodes = 0,
        creates = 0,
        announces = 0;

    source.resolve.mockResolvedValue(validateTrack(approvedMetadata().data));
    source.open.mockImplementation(async () => {
        trace.push("source-open-" + opens);

        return inputs[opens++]!;
    });
    vi.mocked(createAudioPlayer).mockReturnValue(
        player as unknown as AudioPlayer,
    );
    vi.mocked(joinVoiceChannel).mockReturnValue(
        connection as unknown as VoiceConnection,
    );
    vi.mocked(createAudioResource).mockImplementation(
        () => resources[creates++] as unknown as AudioResource<null>,
    );
    vi.mocked(transcodeMp3).mockImplementation(
        (_source, _path, _signal, observer) => {
            observer?.push(Buffer.alloc(19200));

            return processes[transcodes++]!;
        },
    );
    vi.mocked(publishAttribution).mockImplementation(async () => {
        trace.push("announce-" + announces);

        return messages[announces++]!;
    });
    vi.mocked(prepareSessionChannels).mockResolvedValue({
        voice,
        member,
        text: text as unknown as Awaited<
            ReturnType<typeof prepareSessionChannels>
        >["text"],
    });
    vi.mocked(transcodeAudio).mockImplementation(
        vi.mocked(transcodeMp3).getMockImplementation()!,
    );

    if (tracks) {
        source.resolve.mockImplementation(async (id) => ({
            id,
            duration: tracks.find(
                (track) => track.trackReference.split(":")[1] === id,
            )!.durationSeconds,
            mediaUrl: new URL(`https://www.youtube.com/watch?v=${id}`),
        }));
    }

    const verify = vi.fn().mockResolvedValue(undefined);
    const metrics = new BackendMetrics();
    const event = vi.fn(metrics.observe.bind(metrics));
    const adapter = new DiscordQueuePlayback(client, {
        log: { emit: event, metrics },
        guilds: [{ guildId: request.guildId, textChannelId: "fixed-text" }],
        ffmpegPath: "approved-ffmpeg.exe",
        verify,
        signal: persistent?.signal ?? controller.signal,
        ...(persistent ? { queue: persistent.queue } : {}),
        ...(waitForUpcoming ? { waitForUpcoming } : {}),
        onSnapshot: (value) => {
            snapshots.push(value);
            persistent?.changed();
        },
        ...(analysis ? { analysis } : {}),
        ...(diagnosticLog ? { diagnosticLog } : {}),
        ...(tracks
            ? {
                  queue: new PlaybackQueue({
                      runtimeId: "runtime",
                      sessionId: "session",
                      guildId: request.guildId,
                      voiceChannelId: request.voiceChannelId,
                      first: {
                          itemId: "youtube-first",
                          trackReference: tracks[0]!.trackReference,
                      },
                      upcoming: tracks.slice(1).map((track, index) => ({
                          itemId: `youtube-next-${index}`,
                          trackReference: track.trackReference,
                      })),
                      tracks,
                  }),
                  createSource: (track: SessionTrack) => ({
                      ...source,
                      inputFormat: "auto" as const,
                      close: async () => {
                          trace.push("extractor-close-" + track.trackReference);
                          await sourceCleanup?.(track);
                      },
                  }),
              }
            : {}),
    });
    const execute = () =>
        adapter.requestQueue({
            guildId: request.guildId,
            actorId: request.actorId,
            voiceChannelId: request.voiceChannelId,
            trackReferences: tracks
                ? tracks.map((track) => track.trackReference)
                : inputs.map(() => request.trackReference),
        });
    const ready = async (index: number) => {
        if (index === 0) {
            await vi.waitFor(() =>
                expect(joinVoiceChannel).toHaveBeenCalledOnce(),
            );
            connection.move(VoiceConnectionStatus.Ready);
        }

        await vi.waitFor(() =>
            expect(player.play).toHaveBeenCalledTimes(index + 1),
        );
        const itemId = adapter.position().itemId;

        player.move(AudioPlayerStatus.Playing);
        await vi.waitFor(() =>
            expect(snapshots.at(-1)).toMatchObject({
                state: "playing",
                currentItemId: itemId,
            }),
        );
    };
    const finish = (index: number) => {
        resources[index]!.playbackDuration =
            (tracks?.[index]?.durationSeconds ?? 190) * 1000;
        player.move(AudioPlayerStatus.Idle);
    };

    return {
        event,
        metrics,
        adapter,
        execute,
        ready,
        finish,
        controller,
        trace,
        snapshots,
        client,
        voice,
        listeners: guild.voiceStates.cache,
        textChannels: guild.channels.cache,
        permissions,
        connection,
        player,
        inputs,
        resources,
        processes,
        messages,
        verify,
        unsubscribe,
    };
}
function analysisPool(
    options: { denied?: boolean; pendingClose?: boolean } = {},
) {
    const leases: AnalysisLease[] = [];
    const pool: AnalysisPool = {
        open: vi.fn((itemId: string) => {
            let received = false;
            const lease: AnalysisLease = {
                push: vi.fn(() => {
                    received = true;
                }),
                end: vi.fn(),
                fail: vi.fn(),
                read: (positionMs) => {
                    if (options.denied) {
                        return {
                            itemId,
                            status: "unavailable",
                            reason: "ANALYSIS_CAPACITY",
                            frame: null,
                        };
                    }

                    if (!received || positionMs < 100) {
                        return {
                            itemId,
                            status: "warming",
                            reason: null,
                            frame: null,
                        };
                    }

                    return {
                        itemId,
                        status: "ready",
                        reason: null,
                        frame: {
                            sequence: Math.floor(positionMs / 100),
                            positionMs: Math.floor(positionMs / 100) * 100,
                            playbackPositionMs: positionMs,
                            rms: 20,
                            peak: 50,
                            bands: Array<number>(16).fill(30),
                        },
                    };
                },
                close: vi.fn(() =>
                    options.pendingClose
                        ? new Promise<boolean>(() => {})
                        : Promise.resolve(true),
                ),
            };

            leases.push(lease);

            return lease;
        }),
        close: vi.fn(async () => true),
    };

    return { pool, leases };
}

describe("one voice connection across queue item lifecycles", () => {
    it.each([
        ["manual", "public"],
        ["automatic", "public"],
        ["manual", "needs_auth"],
        ["automatic", "needs_auth"],
    ] as const)(
        "should_preserve_metadata_policy_when_%s_transition_uses_fixed_pair_with_%s_second_video",
        async (transition, availability) => {
            //given
            const plan = youtubePlan();
            const records: Record<string, unknown>[] = [];
            const diagnostics = new DiagnosticLog((line) =>
                records.push(JSON.parse(line)),
            );
            const app = setup(2, undefined, diagnostics, plan.tracks);
            const extractor = new YoutubeExtractor({
                executable: "never-spawned.exe",
            });
            const metadata = vi
                .spyOn(extractor, "metadata")
                .mockImplementation(async (url) => {
                    const id = new URL(url).searchParams.get("v")!;

                    return {
                        id,
                        title: "Fixture",
                        duration: 2,
                        is_live: false,
                        availability:
                            id === "abcdefghijk" ? "public" : availability,
                    };
                });
            const sources: YoutubeMusicSource[] = [];

            source.resolve.mockImplementation((id, signal) => {
                const card = plan.tracks.find(
                    (track) => track.trackReference.split(":")[1] === id,
                )!;
                const selected = new YoutubeMusicSource(
                    extractor,
                    card,
                    diagnostics.scope(),
                );

                sources.push(selected);

                return selected.resolve(id, signal);
            });
            const running = app.execute();

            onTestFinished(async () => {
                app.controller.abort(new SessionStop());
                await running;
                await Promise.all(sources.map((selected) => selected.close()));
            });
            await app.ready(0);

            //when
            if (transition === "manual") {
                const current = app.snapshots.at(-1)!;

                expect(
                    app.adapter.transition(
                        "next",
                        {
                            currentItemId: current.currentItemId,
                            expectedQueueVersion: current.queueVersion,
                            expectedControlVersion: current.controlVersion,
                        },
                        "unused-first",
                        "unused-returned",
                    ).status,
                ).toBe("applied");
            } else {
                app.finish(0);
            }

            if (availability === "public") {
                await app.ready(1);
                app.finish(1);
            }

            const result = await running;

            //then
            expect(result.cleanupComplete).toBe(true);
            expect(joinVoiceChannel).toHaveBeenCalledOnce();
            expect(
                metadata.mock.calls.map((call) =>
                    new URL(call[0]).searchParams.get("v"),
                ),
            ).toEqual(["abcdefghijk", "lmnopqrstuv"]);
            expect(
                records.filter((record) => record.event === "source.metadata"),
            ).toMatchObject([
                { videoId: "abcdefghijk", metadataReason: "VERIFIED" },
                {
                    videoId: "lmnopqrstuv",
                    metadataReason:
                        availability === "public"
                            ? "VERIFIED"
                            : "AUTH_REQUIRED",
                },
            ]);
            expect(result.state).toBe(
                availability === "public" ? "completed" : "failed",
            );

            if (availability === "needs_auth") {
                expect(result.error?.code).toBe("NO_PLAYABLE_TRACKS");
                expect(source.open).toHaveBeenCalledOnce();
                expect(transcodeAudio).toHaveBeenCalledOnce();
            }
        },
    );
    it("should_play_two_youtube_cards_in_one_voice_connection_and_close_each_extractor_before_next", async () => {
        //given
        const plan = youtubePlan();
        const app = setup(2, undefined, undefined, plan.tracks);
        const running = app.execute();

        onTestFinished(async () => {
            app.controller.abort();
            await running;
        });
        //when
        await app.ready(0);
        app.finish(0);
        await app.ready(1);
        app.finish(1);
        const result = await running;

        //then
        expect(result.state).toBe("completed");
        expect(joinVoiceChannel).toHaveBeenCalledOnce();
        expect(createAudioPlayer).toHaveBeenCalledOnce();
        expect(transcodeAudio).toHaveBeenCalledTimes(2);
        expect(transcodeMp3).not.toHaveBeenCalled();
        expect(source.resolve.mock.calls.map((call) => call[0])).toEqual([
            "abcdefghijk",
            "lmnopqrstuv",
        ]);
        expect(
            vi.mocked(publishAttribution).mock.calls.map((call) => call[3]),
        ).toEqual(plan.tracks.map((track) => track.attribution));
        expect(
            app.trace.indexOf(
                "extractor-close-" + plan.tracks[0]!.trackReference,
            ),
        ).toBeLessThan(app.trace.indexOf("source-open-1"));
        expect(result.history[0]!.trackReference).toBe(
            plan.tracks[0]!.trackReference,
        );
        expect(app.connection.destroy).toHaveBeenCalledOnce();
    });
    it("should_prepare_only_current_audio_when_150_future_entries_are_admitted", async () => {
        //given
        const app = setup(151);
        const pending = app.execute();

        onTestFinished(async () => {
            app.controller.abort(new SessionStop());
            await pending;
        });

        //when
        await app.ready(0);
        const playing = app.snapshots.at(-1)!;

        app.controller.abort(new SessionStop());
        const result = await pending;

        //then
        expect(playing.upcoming).toHaveLength(150);
        expect(app.player.play).toHaveBeenCalledOnce();
        expect(source.open).toHaveBeenCalledOnce();
        expect(transcodeMp3).toHaveBeenCalledOnce();
        expect(joinVoiceChannel).toHaveBeenCalledOnce();
        expect(result.state).toBe("stopped");
        expect(result.cleanupComplete).toBe(true);
    });
    it("should_reject_before_voice_connection_when_total_entries_exceed_151", async () => {
        //given
        const app = setup(152);

        //when
        const pending = app.execute();

        //then
        await expect(pending).rejects.toThrow("queue admission");
        expect(joinVoiceChannel).not.toHaveBeenCalled();
        expect(source.open).not.toHaveBeenCalled();
    });
    it("should_record_aborted_startup_when_session_is_cancelled_before_playing", async () => {
        //given
        const records: Record<string, unknown>[] = [];
        const app = setup(
            1,
            undefined,
            new DiagnosticLog((line) => records.push(JSON.parse(line))),
        );
        const result = app.execute();

        onTestFinished(async () => {
            app.controller.abort(new SessionStop());
            await result;
        });
        await vi.waitFor(() => expect(joinVoiceChannel).toHaveBeenCalledOnce());
        app.connection.move(VoiceConnectionStatus.Ready);
        await vi.waitFor(() => expect(app.player.play).toHaveBeenCalledOnce());
        //when
        app.controller.abort(new SessionStop());
        //then
        expect(await result).toMatchObject({
            state: "stopped",
            cleanupComplete: true,
        });
        expect(
            records.filter(
                (record) =>
                    record.event === "phase.end" && record.phase === "startup",
            ),
        ).toMatchObject([{ outcome: "aborted" }]);
    });
    it("should_record_safe_failure_code_and_position_when_source_interrupts_playing_resource", async () => {
        //given
        const records: Record<string, unknown>[] = [];
        const app = setup(
            1,
            undefined,
            new DiagnosticLog((line) => records.push(JSON.parse(line))),
        );
        const result = app.execute();

        onTestFinished(async () => {
            app.controller.abort(new SessionStop());
            await result;
        });
        await app.ready(0);
        app.resources[0]!.playbackDuration = 46_000;

        //when
        app.resources[0]!.playStream.emit(
            "error",
            new MusicPilotFailure("audio open YouTube idle", {
                cause: new Error("private-media-url"),
            }),
        );

        //then
        expect(await result).toMatchObject({
            state: "failed",
            cleanupComplete: true,
            error: { code: "SOURCE_UNAVAILABLE" },
        });
        expect(
            records.filter((record) => record.event === "playback.failure"),
        ).toMatchObject([
            { errorCode: "YOUTUBE_INPUT_IDLE", positionMs: 46_000 },
        ]);
        expect(JSON.stringify(records)).not.toContain("private");
        expect(app.connection.destroy).toHaveBeenCalledOnce();
    });
    it.each([false, true])(
        "should_preserve_audio_and_correlate_startup_when_diagnostic_writer_throws_is_%s",
        async (throws) => {
            //given
            const records: Record<string, unknown>[] = [];
            const app = setup(
                1,
                undefined,
                new DiagnosticLog((line) => {
                    if (throws) {
                        throw new Error("writer unavailable");
                    }

                    records.push(JSON.parse(line));
                }),
            );
            const result = app.execute();

            onTestFinished(async () => {
                app.controller.abort(new SessionStop());
                await result;
            });
            //when
            await app.ready(0);
            const snapshot = app.snapshots.at(-1)!;
            const firstByte = source.open.mock.calls[0]?.[2] as
                (() => void) | undefined;

            firstByte?.();
            firstByte?.();
            app.resources[0]!.playStream.emit("readable");
            expect(
                records.some(
                    (record) =>
                        record.phase === "opus_first_packet" &&
                        record.outcome === "ok",
                ),
            ).toBe(false);
            app.resources[0]!.playStream.write(Buffer.alloc(192));
            app.resources[0]!.playStream.emit("readable");
            app.finish(0);
            //then
            expect(await result).toMatchObject({
                state: "completed",
                cleanupComplete: true,
            });
            expect(app.adapter.diagnostics().connections).toBe(1);

            if (!throws) {
                const ends = records.filter(
                    (record) => record.event === "phase.end",
                );

                expect(ends.map((record) => record.phase)).toEqual(
                    expect.arrayContaining([
                        "ffmpeg_verify",
                        "channel_access",
                        "metadata",
                        "attribution",
                        "voice_ready",
                        "source_open",
                        "ffmpeg_spawn",
                        "resource_create",
                        "play_gate",
                        "source_first_byte",
                        "opus_first_packet",
                        "audio_start",
                        "startup",
                        "cleanup",
                    ]),
                );
                expect(
                    ends.filter(
                        (record) => record.phase === "source_first_byte",
                    ),
                ).toHaveLength(1);
                expect(
                    ends.filter(
                        (record) => record.phase === "opus_first_packet",
                    ),
                ).toHaveLength(1);
                expect(
                    ends.every(
                        (record) =>
                            record.outcome === "ok" &&
                            record.itemId === snapshot.currentItemId &&
                            record.sessionId === snapshot.sessionId &&
                            record.runtimeId === snapshot.runtimeId,
                    ),
                ).toBe(true);
                expect(JSON.stringify(records)).not.toMatch(
                    /approved-ffmpeg|private|https:/,
                );
            }
        },
    );
    it("should_warm_analysis_after_metadata_without_blocking_voice_playback", async () => {
        //given
        const { pool, leases } = analysisPool();
        const app = setup(1, pool);
        const metadata = deferred<Awaited<ReturnType<typeof validateTrack>>>();

        source.resolve.mockReturnValue(metadata.promise);
        const result = app.execute();

        await vi.waitFor(() => expect(source.resolve).toHaveBeenCalledOnce());
        const itemId = app.snapshots.at(-1)!.currentItemId;

        expect(app.adapter.visualization(itemId, 0)).toMatchObject({
            status: "warming",
            frame: null,
        });
        expect(pool.open).not.toHaveBeenCalled();
        //when
        metadata.resolve(validateTrack(approvedMetadata().data));
        await app.ready(0);
        app.resources[0]!.playbackDuration = 1000;
        const features = app.adapter.visualization(itemId, 1000);

        app.finish(0);
        const final = await result;

        //then
        expect(pool.open).toHaveBeenCalledWith(itemId, 190000);
        expect(vi.mocked(transcodeMp3).mock.calls[0]![3]).toBe(leases[0]);
        expect(features).toMatchObject({
            itemId,
            status: "ready",
            frame: { sequence: 10, playbackPositionMs: 1000 },
        });
        expect(final).toMatchObject({
            state: "completed",
            cleanupComplete: true,
        });
        expect(leases[0]!.close).toHaveBeenCalledOnce();
        expect(pool.close).not.toHaveBeenCalled();
    });

    it("should_complete_audio_without_pcm_branch_when_analysis_capacity_is_denied", async () => {
        //given
        const { pool, leases } = analysisPool({ denied: true });
        const app = setup(1, pool);
        const result = app.execute();

        await app.ready(0);
        const itemId = app.snapshots.at(-1)!.currentItemId;
        //when
        const features = app.adapter.visualization(itemId, 1000);

        app.finish(0);
        const final = await result;

        //then
        expect(features).toMatchObject({
            status: "unavailable",
            reason: "ANALYSIS_CAPACITY",
            frame: null,
        });
        expect(vi.mocked(transcodeMp3).mock.calls[0]).toHaveLength(3);
        expect(final).toMatchObject({
            state: "completed",
            cleanupComplete: true,
        });
        expect(leases[0]!.close).toHaveBeenCalledOnce();
    });

    it("should_preserve_audio_when_analysis_creation_fails", async () => {
        //given
        const { pool } = analysisPool();

        vi.mocked(pool.open).mockImplementation(() => {
            throw new Error("private analysis failure");
        });
        const app = setup(1, pool);
        const result = app.execute();

        await app.ready(0);
        const itemId = app.snapshots.at(-1)!.currentItemId;
        //when
        const features = app.adapter.visualization(itemId, 1000);

        app.finish(0);
        //then
        expect(features).toMatchObject({
            status: "unavailable",
            reason: "ANALYSIS_FAILED",
            frame: null,
        });
        expect(JSON.stringify(features)).not.toContain("private");
        expect(await result).toMatchObject({
            state: "completed",
            cleanupComplete: true,
        });
    });

    it("should_advance_resource_without_waiting_for_analysis_cleanup", async () => {
        //given
        const { pool, leases } = analysisPool({ pendingClose: true });
        const app = setup(2, pool);
        const result = app.execute();

        await app.ready(0);
        const first = app.snapshots.at(-1)!;

        //when
        app.adapter.transition(
            "next",
            {
                currentItemId: first.currentItemId,
                expectedQueueVersion: first.queueVersion,
                expectedControlVersion: first.controlVersion,
            },
            "unused",
            "unused2",
        );
        await app.ready(1);
        const second = app.snapshots.at(-1)!;
        const old = app.adapter.visualization(first.currentItemId, 1000);
        const current = app.adapter.visualization(second.currentItemId, 1000);

        app.finish(1);
        const final = await result;

        //then
        expect(old).toBeUndefined();
        expect(current).toMatchObject({
            itemId: second.currentItemId,
            status: "ready",
        });
        expect(leases[0]!.close).toHaveBeenCalledOnce();
        expect(leases[1]!.close).toHaveBeenCalledOnce();
        expect(final).toMatchObject({
            state: "completed",
            cleanupComplete: true,
        });
        expect(app.adapter.diagnostics().connections).toBe(1);
    });
    it("should_cancel_only_current_item_when_next_is_requested_during_playback", async () => {
        //given
        const app = setup();
        const result = app.execute();

        await app.ready(0);
        app.resources[0]!.playbackDuration = 5_000;
        const current = app.snapshots.at(-1)!;
        //when
        const changed = app.adapter.transition(
            "next",
            {
                currentItemId: current.currentItemId,
                expectedQueueVersion: current.queueVersion,
                expectedControlVersion: current.controlVersion,
            },
            "unused",
            "unused2",
        );

        await app.ready(1);
        app.finish(1);
        const final = await result;

        //then
        expect(changed.status).toBe("applied");
        expect(final).toMatchObject({
            state: "completed",
            cleanupComplete: true,
        });
        expect(final.history[0]).toMatchObject({
            outcome: "skipped",
            positionMs: 5_000,
        });
        expect(app.adapter.diagnostics().connections).toBe(1);
    });
    it.each(["next", "previous"] as const)(
        "should_play_selected_resource_when_manual_%s_leaves_pause",
        async (action) => {
            //given
            const app = setup(action === "next" ? 2 : 3);
            const result = app.execute();

            onTestFinished(async () => {
                app.controller.abort(new SessionStop());
                await result;
            });
            await app.ready(0);

            if (action === "previous") {
                app.finish(0);
                await app.ready(1);
            }

            const index = action === "next" ? 0 : 1;

            app.resources[index]!.playbackDuration = 8000;
            const initial = app.snapshots.at(-1)!;
            const paused = app.adapter.setPaused({
                currentItemId: initial.currentItemId,
                expectedControlVersion: initial.controlVersion,
                paused: true,
            });

            if (paused.status === "rejected") {
                throw new Error(paused.code);
            }

            //when
            const changed = app.adapter.transition(
                action,
                {
                    currentItemId: paused.snapshot.currentItemId,
                    expectedQueueVersion: paused.snapshot.queueVersion,
                    expectedControlVersion: paused.snapshot.controlVersion,
                },
                "replayed",
                "returned",
            );

            await app.ready(index + 1);
            //then
            expect(changed.status).toBe("applied");
            expect(app.snapshots.at(-1)).toMatchObject({
                state: "playing",
                pauseRequested: false,
                positionMs: 0,
            });
            expect(app.snapshots.at(-1)?.currentItemId).not.toBe(
                initial.currentItemId,
            );
            expect(app.player.unpause).not.toHaveBeenCalled();
            expect(app.trace.indexOf("process-close-" + index)).toBeLessThan(
                app.trace.indexOf("source-open-" + (index + 1)),
            );
            expect(app.adapter.diagnostics().connections).toBe(1);
            app.controller.abort(new SessionStop());
            expect(await result).toMatchObject({
                state: "stopped",
                cleanupComplete: true,
            });
        },
    );
    it.each(["next", "previous"] as const)(
        "should_cancel_old_deadline_and_allow_a_full_new_pause_when_manual_%s_is_accepted",
        async (action) => {
            //given
            vi.useFakeTimers();
            const app = setup(action === "next" ? 2 : 3);
            const result = app.execute();

            onTestFinished(async () => {
                app.controller.abort(new SessionStop());
                await result;
            });
            await app.ready(0);

            if (action === "previous") {
                app.finish(0);
                await app.ready(1);
            }

            const initial = app.snapshots.at(-1)!;
            const paused = app.adapter.setPaused({
                currentItemId: initial.currentItemId,
                expectedControlVersion: initial.controlVersion,
                paused: true,
            });

            if (paused.status === "rejected") {
                throw new Error(paused.code);
            }

            await vi.advanceTimersByTimeAsync(590000);
            //when
            app.adapter.transition(
                action,
                {
                    currentItemId: paused.snapshot.currentItemId,
                    expectedQueueVersion: paused.snapshot.queueVersion,
                    expectedControlVersion: paused.snapshot.controlVersion,
                },
                "replayed",
                "returned",
            );
            await app.ready(action === "next" ? 1 : 2);
            await vi.advanceTimersByTimeAsync(10000);
            //then
            expect(app.snapshots.at(-1)).toMatchObject({
                state: "playing",
                pauseRequested: false,
                error: null,
            });
            const current = app.snapshots.at(-1)!;

            expect(
                app.adapter.setPaused({
                    currentItemId: current.currentItemId,
                    expectedControlVersion: current.controlVersion,
                    paused: true,
                }).status,
            ).toBe("applied");
            await vi.advanceTimersByTimeAsync(599999);
            expect(app.snapshots.at(-1)?.cleanupComplete).toBeNull();
            await vi.advanceTimersByTimeAsync(1);
            expect(await result).toMatchObject({
                state: "failed",
                cleanupComplete: true,
                error: { code: "PAUSE_EXPIRED" },
            });
            expect(vi.getTimerCount()).toBe(0);
        },
    );
    it.each(["next", "previous"] as const)(
        "should_keep_pause_deadline_when_manual_%s_is_rejected",
        async (action) => {
            //given
            vi.useFakeTimers();
            const app = setup(1);
            const result = app.execute();

            onTestFinished(async () => {
                app.controller.abort(new SessionStop());
                await result;
            });
            await app.ready(0);
            const initial = app.snapshots.at(-1)!;
            const paused = app.adapter.setPaused({
                currentItemId: initial.currentItemId,
                expectedControlVersion: initial.controlVersion,
                paused: true,
            });

            if (paused.status === "rejected") {
                throw new Error(paused.code);
            }

            await vi.advanceTimersByTimeAsync(590000);
            //when
            const changed = app.adapter.transition(
                action,
                {
                    currentItemId: paused.snapshot.currentItemId,
                    expectedQueueVersion: paused.snapshot.queueVersion,
                    expectedControlVersion: paused.snapshot.controlVersion,
                },
                "replayed",
                "returned",
            );

            //then
            expect(changed).toMatchObject({
                status: "rejected",
                code: action === "next" ? "NO_NEXT_TRACK" : "NO_PREVIOUS_TRACK",
            });
            expect(app.player.state.status).toBe(AudioPlayerStatus.Paused);
            await vi.advanceTimersByTimeAsync(10000);
            expect(await result).toMatchObject({
                state: "failed",
                cleanupComplete: true,
                error: { code: "PAUSE_EXPIRED" },
            });
            expect(app.player.play).toHaveBeenCalledOnce();
            expect(vi.getTimerCount()).toBe(0);
        },
    );
    it("should_keep_silent_preparation_and_original_deadline_when_natural_completion_races_with_pause", async () => {
        //given
        vi.useFakeTimers();
        const app = setup();
        const result = app.execute();

        onTestFinished(async () => {
            app.controller.abort(new SessionStop());
            await result;
        });
        await app.ready(0);
        const initial = app.snapshots.at(-1)!;

        app.adapter.setPaused({
            currentItemId: initial.currentItemId,
            expectedControlVersion: initial.controlVersion,
            paused: true,
        });
        await vi.advanceTimersByTimeAsync(590000);
        //when
        app.finish(0);
        await vi.advanceTimersByTimeAsync(0);
        //then
        expect(app.snapshots.at(-1)).toMatchObject({
            state: "paused",
            pauseRequested: true,
            positionMs: 0,
        });
        expect(app.player.play).toHaveBeenCalledOnce();
        expect(createAudioResource).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(10000);
        expect(await result).toMatchObject({
            state: "failed",
            cleanupComplete: true,
            error: { code: "PAUSE_EXPIRED" },
        });
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_resume_silent_resource_when_user_continues_after_natural_completion_race", async () => {
        //given
        const app = setup();
        const result = app.execute();

        onTestFinished(async () => {
            app.controller.abort(new SessionStop());
            await result;
        });
        await app.ready(0);
        const initial = app.snapshots.at(-1)!;

        app.adapter.setPaused({
            currentItemId: initial.currentItemId,
            expectedControlVersion: initial.controlVersion,
            paused: true,
        });
        app.finish(0);
        await vi.waitFor(() => {
            expect(createAudioResource).toHaveBeenCalledTimes(2);
            expect(app.snapshots.at(-1)).toMatchObject({
                state: "paused",
                pauseRequested: true,
            });
        });
        const held = app.snapshots.at(-1)!;

        expect(app.player.play).toHaveBeenCalledOnce();
        //when
        const resumed = app.adapter.setPaused({
            currentItemId: held.currentItemId,
            expectedControlVersion: held.controlVersion,
            paused: false,
        });

        await app.ready(1);
        //then
        expect(resumed.status).toBe("applied");
        expect(app.snapshots.at(-1)).toMatchObject({
            state: "playing",
            pauseRequested: false,
        });
        expect(app.player.unpause).not.toHaveBeenCalled();
        expect(app.adapter.diagnostics().connections).toBe(1);
        app.controller.abort(new SessionStop());
        expect(await result).toMatchObject({
            state: "stopped",
            cleanupComplete: true,
        });
    });
    it("should_replay_previous_and_return_current_to_front_without_reconnect", async () => {
        //given
        const app = setup(3);
        const result = app.execute();

        await app.ready(0);
        app.finish(0);
        await app.ready(1);
        const current = app.snapshots.at(-1)!;
        //when
        const changed = app.adapter.transition(
            "previous",
            {
                currentItemId: current.currentItemId,
                expectedQueueVersion: current.queueVersion,
                expectedControlVersion: current.controlVersion,
            },
            "replayed",
            "returned",
        );

        if (changed.status === "rejected") {
            throw new Error(changed.code);
        }

        //then
        expect(changed.snapshot).toMatchObject({
            currentItemId: "replayed",
            positionMs: 0,
            history: [],
        });
        expect(changed.snapshot.upcoming[0]?.itemId).toBe("returned");
        await app.ready(2);
        app.controller.abort(new SessionStop());
        expect(await result).toMatchObject({
            state: "stopped",
            cleanupComplete: true,
        });
        expect(app.adapter.diagnostics().connections).toBe(1);
    });
    it("should_reject_unknown_source_before_preparation_when_request_is_not_allowlisted", async () => {
        //given
        const app = setup();

        //when & then
        await expect(
            app.adapter.requestQueue({
                guildId: request.guildId,
                actorId: request.actorId,
                voiceChannelId: request.voiceChannelId,
                trackReferences: ["https://untrusted.example/audio"],
            }),
        ).rejects.toThrow("queue admission");
        expect(prepareSessionChannels).not.toHaveBeenCalled();
        expect(joinVoiceChannel).not.toHaveBeenCalled();
        expect(source.open).not.toHaveBeenCalled();
    });

    beforeEach(() => vi.clearAllMocks());
    afterEach(() => vi.useRealTimers());
    it("should_complete_two_items_without_reconnecting_when_first_resource_finishes", async () => {
        //given
        const app = setup();
        const result = app.execute();

        await app.ready(0);
        //when
        app.finish(0);
        await app.ready(1);
        app.finish(1);
        const final = await result;

        //then
        expect(final).toMatchObject({
            state: "completed",
            cleanupComplete: true,
            positionMs: 190_000,
            upcoming: [],
        });
        expect(final.history).toHaveLength(1);
        expect(final.history[0]?.outcome).toBe("completed");
        expect(new Set(app.snapshots.map((x) => x.sessionId)).size).toBe(1);
        expect(new Set(app.snapshots.map((x) => x.currentItemId)).size).toBe(2);
        expect(app.adapter.diagnostics()).toEqual({
            connections: 1,
            players: 1,
            subscriptions: 1,
        });
        expect(app.trace.indexOf("message-close-0")).toBeLessThan(
            app.trace.indexOf("announce-1"),
        );
        expect(app.trace.indexOf("process-close-0")).toBeLessThan(
            app.trace.indexOf("source-open-1"),
        );
        expect(app.verify).toHaveBeenCalledTimes(2);
        expect(prepareSessionChannels).toHaveBeenCalledTimes(2);
        expect(app.connection.destroy).toHaveBeenCalledOnce();
        expect(app.unsubscribe).toHaveBeenCalledOnce();
        expect(app.connection.listenerCount("stateChange")).toBe(0);
        expect(app.client.eventNames()).toEqual([]);
        expect(app.inputs.every((x) => x.destroyed)).toBe(true);
    });
    it("should_keep_voice_and_order_when_discord_loses_the_delete_response_at_natural_end", async () => {
        //given
        const app = setup();
        const { publishAttribution: publish } = await vi.importActual<
            typeof import("@discordmusic/adapters/discord/music-attribution.js")
        >("@discordmusic/adapters/discord/music-attribution.js");
        const recovered = deferred<void>();
        const remove = vi
            .fn()
            .mockRejectedValueOnce({ code: "UND_ERR_SOCKET" })
            .mockReturnValueOnce(recovered.promise);

        Object.assign(app.client, {
            rest: {
                post: vi.fn().mockResolvedValue({ id: "123" }),
                delete: remove,
            },
        });
        vi.mocked(publishAttribution).mockImplementationOnce(publish);
        const result = app.execute();

        await app.ready(0);
        //when
        app.resources[0]!.playbackDuration = 188_000;
        app.player.move(AudioPlayerStatus.Idle);
        await vi.waitFor(() => expect(remove).toHaveBeenCalledTimes(2));
        //then
        expect(source.open).toHaveBeenCalledOnce();
        expect(app.connection.destroy).not.toHaveBeenCalled();
        recovered.reject({ code: 10008 });
        await app.ready(1);
        expect(joinVoiceChannel).toHaveBeenCalledOnce();
        app.finish(1);
        expect(await result).toMatchObject({
            state: "completed",
            cleanupComplete: true,
            history: [{ outcome: "completed" }],
        });
    });
    it("should_wait_for_previous_cleanup_before_opening_successor_when_message_delete_is_pending", async () => {
        //given
        const app = setup();
        const deleted = deferred<void>();

        app.messages[0]!.close.mockReturnValueOnce(deleted.promise);
        const result = app.execute();

        await app.ready(0);
        //when
        app.finish(0);
        await vi.waitFor(() =>
            expect(app.messages[0]!.close).toHaveBeenCalled(),
        );
        //then
        expect(app.snapshots.at(-1)?.state).toBe("transitioning");
        expect(source.open).toHaveBeenCalledOnce();
        expect(app.connection.destroy).not.toHaveBeenCalled();
        deleted.resolve();
        await app.ready(1);
        app.controller.abort(new SessionStop());
        expect(await result).toMatchObject({
            state: "stopped",
            cleanupComplete: true,
        });
    });
    it("should_fail_without_opening_successor_when_previous_cleanup_is_incomplete", async () => {
        //given
        const app = setup();

        app.messages[0]!.close.mockRejectedValueOnce(
            new Error("private cleanup failure"),
        );
        const result = app.execute();

        await app.ready(0);
        //when
        app.finish(0);
        //then
        expect(await result).toMatchObject({
            state: "failed",
            cleanupComplete: false,
            error: { code: "CLEANUP_INCOMPLETE" },
            positionMs: 0,
        });
        expect(app.event).toHaveBeenCalledExactlyOnceWith(
            "cleanup.attribution_failed",
        );
        expect(source.open).toHaveBeenCalledOnce();
        expect(app.connection.destroy).toHaveBeenCalledOnce();
    });
    it("should_report_each_failed_resource_without_exposing_remote_details", async () => {
        //given
        const app = setup();
        const cause = { status: 403, message: "secret" };

        app.messages[0]!.close.mockRejectedValueOnce(cause);
        app.processes[0]!.close.mockRejectedValueOnce(new Error("secret"));
        const result = app.execute();

        await app.ready(0);
        //when
        app.finish(0);
        //then
        expect(await result).toMatchObject({ cleanupComplete: false });
        expect(app.event.mock.calls).toEqual([
            ["cleanup.decoder_failed"],
            ["cleanup.attribution_denied"],
        ]);
        expect(source.open).toHaveBeenCalledOnce();
    });
    it("should_keep_unplayed_successor_position_zero_when_fresh_text_check_denies_it", async () => {
        //given
        const app = setup(3);
        const result = app.execute();

        await app.ready(0);
        vi.mocked(prepareSessionChannels).mockRejectedValueOnce(
            new MusicPilotFailure("text channel permissions"),
        );
        //when
        app.finish(0);
        const final = await result;

        //then
        expect(final).toMatchObject({
            state: "failed",
            positionMs: 0,
            cleanupComplete: true,
            error: { code: "TEXT_ACCESS_REVOKED" },
        });
        expect(final.history[0]?.positionMs).toBe(190_000);
        expect(final.upcoming).toHaveLength(1);
        expect(source.open).toHaveBeenCalledOnce();
        expect(publishAttribution).toHaveBeenCalledOnce();
    });
    it("should_stop_and_release_current_item_when_parent_cancels_second_playback", async () => {
        //given
        const app = setup();
        const result = app.execute();

        await app.ready(0);
        app.finish(0);
        await app.ready(1);
        app.resources[1]!.playbackDuration = 3_000;
        //when
        app.controller.abort(new SessionStop());
        //then
        expect(await result).toMatchObject({
            state: "stopped",
            positionMs: 3_000,
            cleanupComplete: true,
            upcoming: [],
        });
        expect(app.messages[1]!.close).toHaveBeenCalledOnce();
        expect(app.processes[1]!.close).toHaveBeenCalledOnce();
        expect(app.connection.destroy).toHaveBeenCalledOnce();
    });
    it("should_ignore_detached_resource_errors_when_second_item_is_playing", async () => {
        //given
        const app = setup();
        const result = app.execute();

        await app.ready(0);
        app.finish(0);
        await app.ready(1);
        //when
        app.player.emit(
            "error",
            Object.assign(new Error("old SDK error"), {
                resource: app.resources[0],
            }),
        );
        app.inputs[0]!.emit("error", new Error("old source error"));
        app.finish(1);
        //then
        expect(await result).toMatchObject({
            state: "completed",
            cleanupComplete: true,
        });
    });
    it("should_keep_successor_alive_when_completed_resource_emits_sdk_error_during_local_abort", async () => {
        //given
        const app = setup();
        let index = 0;

        vi.mocked(transcodeMp3).mockImplementation((_input, _path, signal) => {
            const current = index++;

            signal.addEventListener(
                "abort",
                () =>
                    app.player.emit(
                        "error",
                        Object.assign(new Error("closed resource"), {
                            resource: app.resources[current],
                        }),
                    ),
                { once: true },
            );

            return app.processes[current]!;
        });
        const result = app.execute();

        await app.ready(0);
        //when
        app.finish(0);
        await app.ready(1);
        app.finish(1);
        //then
        expect(await result).toMatchObject({
            state: "completed",
            cleanupComplete: true,
        });
        expect(joinVoiceChannel).toHaveBeenCalledOnce();
        expect(
            app.messages.every(
                (message) => message.close.mock.calls.length === 1,
            ),
        ).toBe(true);
    });
    it("should_cancel_entire_queue_when_voice_permissions_change", async () => {
        //given
        const app = setup();
        const result = app.execute();

        await app.ready(0);
        //when
        app.permissions.has.mockReturnValue(false);
        app.client.emit(Events.ChannelUpdate, app.voice, app.voice);
        //then
        expect(await result).toMatchObject({
            state: "failed",
            cleanupComplete: true,
            error: { code: "VOICE_ACCESS_REVOKED" },
        });
        expect(source.open).toHaveBeenCalledOnce();
        expect(app.client.eventNames()).toEqual([]);
    });
    it("should_close_late_source_when_stopped_during_audio_open", async () => {
        //given
        const app = setup();
        const opened = deferred<PassThrough>();

        source.open.mockReturnValueOnce(opened.promise);
        const result = app.execute();

        await vi.waitFor(() => expect(joinVoiceChannel).toHaveBeenCalledOnce());
        app.connection.move(VoiceConnectionStatus.Ready);
        await vi.waitFor(() => expect(source.open).toHaveBeenCalled());
        //when
        app.controller.abort(new SessionStop());
        opened.resolve(app.inputs[0]!);
        //then
        expect(await result).toMatchObject({
            state: "stopped",
            cleanupComplete: true,
        });
        expect(app.inputs[0]!.destroyed).toBe(true);
        expect(app.player.play).not.toHaveBeenCalled();
        expect(app.connection.destroy).toHaveBeenCalledOnce();
    });
    it("should_release_late_attribution_without_connecting_when_cancelled_during_publication", async () => {
        //given
        const app = setup();
        const published = deferred<NonNullable<(typeof app.messages)[0]>>();

        vi.mocked(publishAttribution).mockReturnValueOnce(
            published.promise as Promise<NonNullable<(typeof app.messages)[0]>>,
        );
        const result = app.execute();

        await vi.waitFor(() => expect(publishAttribution).toHaveBeenCalled());
        //when
        app.controller.abort(new SessionStop());
        published.resolve(app.messages[0]!);
        //then
        expect(await result).toMatchObject({
            state: "stopped",
            cleanupComplete: true,
        });
        expect(app.messages[0]!.close).toHaveBeenCalledOnce();
        expect(joinVoiceChannel).not.toHaveBeenCalled();
    });
    it("should_fail_without_reconnect_when_connection_breaks_between_items", async () => {
        //given
        const app = setup();
        const result = app.execute();

        await app.ready(0);
        const deleted = deferred<void>();

        app.messages[0]!.close.mockReturnValueOnce(deleted.promise);
        app.finish(0);
        await vi.waitFor(() =>
            expect(app.messages[0]!.close).toHaveBeenCalled(),
        );
        //when
        app.connection.move(VoiceConnectionStatus.Disconnected);
        deleted.resolve();
        //then
        expect(await result).toMatchObject({
            state: "failed",
            cleanupComplete: true,
        });
        expect(source.open).toHaveBeenCalledOnce();
        expect(joinVoiceChannel).toHaveBeenCalledOnce();
    });
    function configureMetadata(
        plan: ReturnType<typeof youtubePlan>,
        failure: string,
        rejectedIds: readonly string[],
    ) {
        const extractor = new YoutubeExtractor({
            executable: "never-spawned.exe",
        });
        const sources: YoutubeMusicSource[] = [];

        vi.spyOn(extractor, "metadata").mockImplementation(async (url) => {
            const id = new URL(url).searchParams.get("v")!;

            if (rejectedIds.includes(id) && failure !== "needs_auth") {
                throw new YoutubeProbeFailure(failure);
            }

            return {
                id,
                duration: 2,
                is_live: false,
                availability: rejectedIds.includes(id)
                    ? "needs_auth"
                    : "public",
            };
        });
        source.resolve.mockImplementation((id, signal) => {
            const selected = new YoutubeMusicSource(
                extractor,
                plan.tracks.find(
                    (track) => track.trackReference.split(":")[1] === id,
                )!,
            );

            sources.push(selected);

            return selected.resolve(id, signal);
        });
        onTestFinished(async () => {
            await Promise.all(sources.map((selected) => selected.close()));
        });
    }

    it.each(["manual", "automatic"] as const)(
        "should_continue_in_same_voice_connection_when_%s_transition_reaches_confirmed_unavailable_video",
        async (mode) => {
            //given
            const plan = youtubePlan("playlist", [
                "abcdefghijk",
                "hIkeKUVzjdI",
                "zyxwvutsrqp",
            ]);
            const app = setup(2, undefined, undefined, plan.tracks);

            configureMetadata(plan, "SOURCE_VIDEO_UNAVAILABLE", [
                "hIkeKUVzjdI",
            ]);
            const running = app.execute();

            onTestFinished(async () => {
                app.controller.abort(new SessionStop());
                await running;
            });
            await app.ready(0);

            //when
            if (mode === "manual") {
                const current = app.snapshots.at(-1)!;

                expect(
                    app.adapter.transition(
                        "next",
                        {
                            currentItemId: current.currentItemId,
                            expectedQueueVersion: current.queueVersion,
                            expectedControlVersion: current.controlVersion,
                        },
                        "unused",
                        "unused-return",
                    ).status,
                ).toBe("applied");
            } else {
                app.finish(0);
            }

            await app.ready(1);
            app.finish(1);
            const result = await running;

            //then
            expect(result).toMatchObject({
                state: "completed",
                cleanupComplete: true,
                error: null,
            });
            expect(result.track.trackReference).toBe(
                plan.tracks[2]!.trackReference,
            );
            expect(app.event).toHaveBeenCalledExactlyOnceWith("source.skipped");
            expect(app.metrics.snapshot()).toMatchObject({
                startup: { count: 2 },
                failures: { skipped: 1, source: 0, playback: 0, last60s: 1 },
            });
            expect(result.history).toMatchObject([
                { outcome: mode === "manual" ? "skipped" : "completed" },
                {
                    trackReference: plan.tracks[1]!.trackReference,
                    outcome: "unavailable",
                    positionMs: 0,
                },
            ]);
            expect(joinVoiceChannel).toHaveBeenCalledOnce();
            expect(source.open).toHaveBeenCalledTimes(2);
            expect(transcodeAudio).toHaveBeenCalledTimes(2);
            expect(
                app.trace.indexOf(
                    "extractor-close-" + plan.tracks[1]!.trackReference,
                ),
            ).toBeLessThan(app.trace.indexOf("source-open-1"));
        },
    );
    it.each(["SOURCE_VIDEO_UNAVAILABLE", "needs_auth"])(
        "should_end_with_actionable_error_when_all_remaining_entries_report_%s",
        async (failure) => {
            //given
            const plan = youtubePlan();
            const app = setup(2, undefined, undefined, plan.tracks);

            configureMetadata(plan, failure, ["abcdefghijk", "lmnopqrstuv"]);
            //when
            const result = await app.execute();

            //then
            expect(result).toMatchObject({
                state: "failed",
                cleanupComplete: true,
                upcoming: [],
                error: { code: "NO_PLAYABLE_TRACKS" },
                history: [{ outcome: "unavailable" }],
            });
            expect(source.resolve).toHaveBeenCalledTimes(2);
            expect(source.open).not.toHaveBeenCalled();
            expect(transcodeAudio).not.toHaveBeenCalled();
            expect(app.connection.destroy).toHaveBeenCalledTimes(
                app.adapter.diagnostics().connections,
            );
        },
    );
    it.each([
        "SOURCE_PROCESS_FAILED",
        "SOURCE_TIMEOUT",
        "INVALID_SOURCE_METADATA",
    ])(
        "should_stop_without_skipping_when_metadata_failure_is_%s",
        async (failure) => {
            //given
            const plan = youtubePlan();
            const app = setup(2, undefined, undefined, plan.tracks);

            configureMetadata(plan, failure, ["abcdefghijk"]);
            //when
            const result = await app.execute();

            //then
            expect(result).toMatchObject({
                state: "failed",
                cleanupComplete: true,
                history: [],
                error: { code: "SOURCE_UNAVAILABLE" },
            });
            expect(result.upcoming).toHaveLength(1);
            expect(source.resolve).toHaveBeenCalledOnce();
            expect(source.open).not.toHaveBeenCalled();
        },
    );
    it("should_stop_without_advancing_when_unavailable_source_cleanup_is_incomplete", async () => {
        //given
        const plan = youtubePlan();
        const app = setup(2, undefined, undefined, plan.tracks, async () => {
            throw new Error("cleanup fixture");
        });

        configureMetadata(plan, "SOURCE_VIDEO_UNAVAILABLE", ["abcdefghijk"]);
        //when
        const result = await app.execute();

        //then
        expect(result).toMatchObject({
            state: "failed",
            cleanupComplete: false,
            history: [],
        });
        expect(result.upcoming).toHaveLength(1);
        expect(source.resolve).toHaveBeenCalledOnce();
    });
    it("should_preserve_stop_when_unavailable_result_arrives_after_cancellation", async () => {
        //given
        const plan = youtubePlan();
        const app = setup(2, undefined, undefined, plan.tracks);
        const gate = deferred<never>();

        source.resolve.mockReturnValue(gate.promise);
        const running = app.execute();

        await vi.waitFor(() => expect(source.resolve).toHaveBeenCalledOnce());
        //when
        app.controller.abort(new SessionStop());
        gate.reject(new MusicPilotFailure("track YouTube unavailable"));
        const result = await running;

        //then
        expect(result).toMatchObject({
            state: "stopped",
            cleanupComplete: true,
            history: [],
            error: null,
        });
        expect(source.resolve).toHaveBeenCalledOnce();
    });
});

describe("persistent voice room", () => {
    async function room() {
        vi.clearAllMocks();
        let app!: ReturnType<typeof setup>;
        const sessions = new QueueSessions({
            tracks: [sessionTrack],
            guildIds: [request.guildId],
            isReady: () => true,
            createRuntime: (queue, signal, changed, wait) => {
                app = setup(
                    2,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    wait,
                    { queue, signal, changed },
                );

                return app.adapter;
            },
        });
        const read = () => sessions.read(request.guildId)!;

        onTestFinished(async () => {
            vi.useRealTimers();
            await sessions.close();
        });
        sessions.start(request);
        await app.ready(0);
        vi.useFakeTimers();
        const leave = () => {
            const state = app.listeners.get("human")!;

            app.listeners.delete("human");
            (app.client as unknown as EventEmitter).emit(
                Events.VoiceStateUpdate,
                state,
                { ...state, channelId: null, guild: app.voice.guild },
            );
        };
        const finish = async () => {
            app.finish(0);
            await vi.advanceTimersByTimeAsync(0);
            expect(read().state).toBe("waiting");
        };

        return { app, sessions, read, leave, finish, currentApp: () => app };
    }

    it("should_allow_a_fresh_start_only_after_late_cleanup_is_confirmed", async () => {
        //given
        const { app, sessions, read, currentApp } = await room();
        const message = deferred<void>();
        const observed = vi.fn();

        sessions.subscribe(request.guildId, observed);
        app.messages[0]!.close.mockReturnValueOnce(message.promise);
        app.finish(0);
        await vi.advanceTimersByTimeAsync(10_001);
        const failed = read();

        expect(failed).toMatchObject({
            state: "failed",
            cleanupComplete: false,
            error: { code: "CLEANUP_INCOMPLETE" },
        });
        expect(app.connection.destroy).toHaveBeenCalledOnce();
        expect(
            sessions.start({ ...request, requestId: "early" }),
        ).toMatchObject({
            status: "rejected",
            code: "CLEANUP_INCOMPLETE",
        });
        observed.mockClear();
        //when
        message.resolve();
        await vi.advanceTimersByTimeAsync(0);
        //then
        expect(read()).toMatchObject({
            sessionId: failed.sessionId,
            revision: failed.revision + 1,
            state: "failed",
            cleanupComplete: true,
            error: failed.error,
        });
        expect(observed).toHaveBeenCalledOnce();
        expect(app.player.play).toHaveBeenCalledOnce();
        expect(app.messages[0]!.close).toHaveBeenCalledOnce();
        vi.clearAllMocks();
        expect(sessions.start({ ...request, requestId: "fresh" }).status).toBe(
            "accepted",
        );
        await currentApp().ready(0);
        expect(read().sessionId).not.toBe(failed.sessionId);
        expect(read().state).toBe("playing");
    });
    it.each(["voice", "decoder", "delete", "shutdown"])(
        "should_keep_the_room_blocked_when_late_cleanup_cannot_prove_release_due_to_%s",
        async (fault) => {
            //given
            const { app, sessions, read } = await room();
            const message = deferred<void>();

            app.messages[0]!.close.mockReturnValueOnce(message.promise);

            if (fault === "voice") {
                app.connection.destroy.mockImplementationOnce(() => {
                    throw new Error("unconfirmed");
                });
            }

            if (fault === "decoder") {
                app.processes[0]!.close.mockRejectedValueOnce(
                    new Error("unconfirmed"),
                );
            }

            app.finish(0);
            await vi.advanceTimersByTimeAsync(60_000);
            expect(read().cleanupComplete).toBe(false);

            //when
            if (fault === "shutdown") {
                expect(await sessions.close()).toBe(false);
            }

            if (fault === "delete") {
                message.reject(new Error("unconfirmed"));
            } else {
                message.resolve();
            }

            await vi.advanceTimersByTimeAsync(0);
            //then
            expect(read().cleanupComplete).toBe(false);
            expect(
                sessions.start({ ...request, requestId: "fresh" }).status,
            ).toBe("rejected");
        },
    );
    it("should_wait_for_both_confirmations_and_keep_the_original_source_error", async () => {
        //given
        const { app, read } = await room();
        const message = deferred<void>();
        const decoder = deferred<void>();

        app.processes[0]!.close.mockRejectedValueOnce(
            new PendingCleanup("FFmpeg cleanup (timeout)", decoder.promise),
        );
        app.messages[0]!.close.mockReturnValueOnce(message.promise);
        app.resources[0]!.playStream.emit(
            "error",
            new MusicPilotFailure("audio open YouTube idle"),
        );
        await vi.advanceTimersByTimeAsync(10_001);
        //when
        message.resolve();
        await vi.advanceTimersByTimeAsync(0);
        expect(read().cleanupComplete).toBe(false);
        decoder.resolve();
        await vi.advanceTimersByTimeAsync(0);
        //then
        expect(read()).toMatchObject({
            state: "failed",
            error: { code: "SOURCE_UNAVAILABLE" },
            cleanupComplete: true,
        });
    });
    it.each(["timeout", "unexpected"])(
        "should_start_another_session_after_a_cleanly_released_%s_failure",
        async (fault) => {
            //given
            const { app, sessions, read, currentApp } = await room();

            app.resources[0]!.playStream.emit(
                "error",
                fault === "timeout"
                    ? new MusicPilotFailure(
                          "audio open YouTube first byte (timeout)",
                      )
                    : new Error("unexpected"),
            );
            await vi.advanceTimersByTimeAsync(0);
            expect(read()).toMatchObject({
                state: "failed",
                cleanupComplete: true,
            });
            //when
            vi.clearAllMocks();
            const next = sessions.start({ ...request, requestId: "fresh" });

            //then
            expect(next.status).toBe("accepted");
            await currentApp().ready(0);
            expect(read().state).toBe("playing");
        },
    );

    it("should_release_the_item_and_reuse_the_connection_on_add_then_close_at_expiry", async () => {
        //given
        const { app, sessions, read, finish } = await room();
        const first = read();

        await finish();
        expect(app.trace).toContain("message-close-0");
        expect(app.trace).toContain("process-close-0");
        expect(app.connection.destroy).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(119_000);

        //when
        expect(
            sessions.mutateQueue({
                ...request,
                action: "add",
                requestId: "add",
                sessionId: first.sessionId!,
                expectedQueueVersion: read().queueVersion,
            }).status,
        ).toBe("applied");
        await app.ready(1);
        await vi.advanceTimersByTimeAsync(2_000);

        //then
        expect(read()).toMatchObject({
            sessionId: first.sessionId,
            state: "playing",
        });
        expect(app.adapter.diagnostics()).toEqual({
            connections: 1,
            players: 1,
            subscriptions: 1,
        });
        app.finish(1);
        await vi.advanceTimersByTimeAsync(120_000);
        expect(read()).toMatchObject({
            state: "completed",
            cleanupComplete: true,
        });
        expect(app.connection.destroy).toHaveBeenCalledOnce();
        expect(app.client.eventNames()).toEqual([]);
    });
    it("should_ignore_bots_cancel_on_return_and_leave_after_fifteen_empty_seconds", async () => {
        //given
        const { app, read, leave } = await room();
        const human = app.listeners.get("human")!;
        const gateway = app.client as unknown as EventEmitter;

        app.listeners.set("another-bot", {
            ...human,
            id: "another-bot",
            member: { user: { bot: true } },
        });
        leave();
        await vi.advanceTimersByTimeAsync(14_999);
        app.listeners.set("human", human);
        gateway.emit(
            Events.VoiceStateUpdate,
            { channelId: null },
            { ...human, guild: app.voice.guild },
        );
        await vi.advanceTimersByTimeAsync(10);
        expect(read().state).toBe("playing");

        //when
        leave();
        await vi.advanceTimersByTimeAsync(14_999);
        expect(read().state).toBe("playing");
        await vi.advanceTimersByTimeAsync(1);

        //then
        expect(read()).toMatchObject({
            state: "stopped",
            cleanupComplete: true,
        });
        expect(app.connection.destroy).toHaveBeenCalledOnce();
        expect(app.client.eventNames()).toEqual([]);
    });
    it.each([0, 110_000])(
        "should_use_the_earlier_deadline_when_listener_leaves_at_%i_ms",
        async (elapsed) => {
            //given
            const { read, leave, finish } = await room();

            await finish();
            await vi.advanceTimersByTimeAsync(elapsed);

            //when
            leave();
            await vi.advanceTimersByTimeAsync(
                Math.min(15_000, 120_000 - elapsed) - 1,
            );
            expect(read().state).toBe("waiting");
            await vi.advanceTimersByTimeAsync(1);

            //then
            expect(read()).toMatchObject({
                state: elapsed === 0 ? "stopped" : "completed",
                cleanupComplete: true,
            });
        },
    );
    it.each(["text", "voice"])(
        "should_end_wait_immediately_on_%s_loss",
        async (kind) => {
            //given
            const { app, read, finish } = await room();

            await finish();

            //when
            if (kind === "text") {
                app.textChannels.clear();
                (app.client as unknown as EventEmitter).emit(
                    Events.ChannelDelete,
                    { id: "fixed-text" },
                );
            } else {
                app.connection.move(VoiceConnectionStatus.Disconnected);
            }

            await vi.advanceTimersByTimeAsync(0);

            //then
            expect(read()).toMatchObject({
                state: "failed",
                cleanupComplete: true,
            });
            expect(app.connection.destroy).toHaveBeenCalledOnce();
            expect(app.client.eventNames()).toEqual([]);
        },
    );
});

describe("voice retention while progressive import is pending", () => {
    it("should_clean_the_finished_audio_before_waiting_and_close_voice_only_after_release", async () => {
        //given
        vi.clearAllMocks();
        const release = deferred<void>();
        const waiting = vi.fn(async () => release.promise);
        const app = setup(
            1,
            undefined,
            undefined,
            undefined,
            undefined,
            waiting,
        );
        const running = app.execute();

        onTestFinished(async () => {
            release.resolve();
            app.controller.abort(new SessionStop());
            await running;
        });
        await app.ready(0);
        //when
        app.finish(0);
        await vi.waitFor(() => expect(waiting).toHaveBeenCalledOnce());

        //then
        expect(app.trace).toContain("process-close-0");
        expect(app.trace).toContain("message-close-0");
        expect(app.connection.destroy).not.toHaveBeenCalled();
        //when
        release.resolve();
        const result = await running;

        //then
        expect(result).toMatchObject({
            state: "completed",
            cleanupComplete: true,
        });
        expect(joinVoiceChannel).toHaveBeenCalledOnce();
        expect(app.connection.destroy).toHaveBeenCalledOnce();
    });
});
