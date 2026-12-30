import type { Readable } from "node:stream";

import {
    AudioPlayerStatus,
    createAudioPlayer,
    createAudioResource,
    entersState,
    joinVoiceChannel,
    NoSubscriberBehavior,
    StreamType,
    VoiceConnectionStatus,
} from "@discordjs/voice";
import type {
    AudioPlayer,
    AudioResource,
    DiscordGatewayAdapterCreator,
    VoiceConnection,
    VoiceConnectionState,
} from "@discordjs/voice";

import type {
    BackendEvent,
    BackendLog,
} from "@discordmusic/adapters/diagnostics/backend-log.js";
import type {
    DiagnosticPhase,
    DiagnosticTrace,
    FinishDiagnostic,
} from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import {
    diagnosticOutcome,
    playbackFailureCode,
} from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import type { MusicVoiceSession } from "@discordmusic/adapters/discord/music-voice-session.js";
import type { PlaybackPort } from "@discordmusic/core/port/playback-port.js";
import type { PlaybackRequest } from "@discordmusic/core/model/playback-request.js";
import type { MusicSource } from "@discordmusic/adapters/audio/music-source.js";
import { waitForPlaybackEnd } from "@discordmusic/adapters/music/playback-wait.js";
import {
    cleanupWithin,
    PendingCleanup,
} from "@discordmusic/adapters/music/cleanup-confirmation.js";
import {
    transcodeAudio,
    transcodeMp3,
} from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import type { OpusProcess } from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import type {
    AnalysisLease,
    AnalysisPool,
} from "@discordmusic/adapters/audio/audio-analysis.js";
import type { FeatureReading } from "@discordmusic/adapters/audio/audio-features.js";
import {
    bounded,
    combineAbort,
    musicLimits,
    MusicPilotFailure,
} from "@discordmusic/adapters/music/pilot-control.js";

function attributionFailure(cause: unknown) {
    if (
        cause &&
        typeof cause === "object" &&
        "status" in cause &&
        (cause.status === 401 || cause.status === 403)
    ) {
        return "cleanup.attribution_denied";
    }

    if (
        cause instanceof Error &&
        (cause.name === "AbortError" ||
            cause.name === "TimeoutError" ||
            (cause instanceof MusicPilotFailure &&
                cause.phase === "attribution cleanup (timeout)"))
    ) {
        return "cleanup.attribution_timeout";
    }

    return "cleanup.attribution_failed";
}

export interface SessionAttribution {
    close(): Promise<void>;
}
export interface MusicPlaybackOptions {
    readonly log?: Pick<BackendLog, "emit">;
    readonly guildId: string;
    readonly voiceChannelId: string;
    readonly trackId: string;
    readonly trackReference?: string;
    readonly ffmpegPath: string;
    readonly adapterCreator: DiscordGatewayAdapterCreator;
    readonly source: MusicSource;
    readonly announce: (signal: AbortSignal) => Promise<SessionAttribution>;
    readonly signal: AbortSignal;
    readonly trace?: DiagnosticTrace;
    readonly voiceSession?: MusicVoiceSession;
    readonly waitForPlay?: (signal: AbortSignal) => Promise<void>;
    readonly externalPauseLimit?: boolean;
    readonly analysis?: {
        readonly itemId: string;
        readonly pool: Pick<AnalysisPool, "open">;
    };
    readonly onComplete?: () => void;
    readonly onState?: (state: "playing" | "stopping") => void;
}

export class MusicPlayback implements PlaybackPort {
    private used = false;
    private currentPlayer: AudioPlayer | undefined;
    private currentResource: AudioResource | undefined;
    private lastPosition = 0;
    private analysisLease: AnalysisLease | undefined;
    private analysisPrepared = false;
    private pcmObserver: AnalysisLease | undefined;
    visualization(positionMs: number): FeatureReading | undefined {
        const option = this.options.analysis;

        if (!option) {
            return;
        }

        if (!this.analysisPrepared) {
            return {
                itemId: option.itemId,
                status: "warming",
                reason: null,
                frame: null,
            };
        }

        try {
            if (this.analysisLease) {
                return this.analysisLease.read(positionMs);
            }
        } catch {
            /* Optional analysis cannot fail audio. */
        }

        return {
            itemId: option.itemId,
            status: "unavailable",
            reason: "ANALYSIS_FAILED",
            frame: null,
        };
    }
    private closeAnalysis(): void {
        this.analysisPrepared = true;
        const lease = this.analysisLease;

        this.analysisLease = undefined;
        this.pcmObserver = undefined;

        try {
            void lease?.close().catch(() => {});
        } catch {
            /* The pool retains unconfirmed slots. */
        }
    }
    detachResource(): void {
        if (this.currentResource) {
            this.options.voiceSession?.releaseResource(this.currentResource);
        }
    }
    pause(): boolean {
        return this.currentPlayer?.pause(true) ?? false;
    }
    resume(): boolean {
        return this.currentPlayer?.unpause() ?? false;
    }
    positionMs(): number {
        const value = this.currentResource?.playbackDuration;

        if (typeof value === "number" && Number.isFinite(value)) {
            this.lastPosition = Math.max(this.lastPosition, value);
        }

        return this.lastPosition;
    }
    private releaseFailed = false;
    private readonly pendingReleases: Promise<boolean>[] = [];
    private recordCleanupFailure(cause: unknown) {
        if (cause instanceof PendingCleanup) {
            this.pendingReleases.push(cause.confirmed);
        } else {
            this.releaseFailed = true;
        }
    }
    async confirmCleanup(): Promise<boolean> {
        if (this.releaseFailed || !this.pendingReleases.length) {
            return false;
        }

        // A late publication can itself need a bounded message deletion.
        for (const confirmed of this.pendingReleases) {
            if (!(await confirmed)) {
                return false;
            }
        }

        return !this.releaseFailed;
    }
    private playbackFailed = false;
    get cleanupIncomplete(): boolean {
        return this.releaseFailed || this.pendingReleases.length > 0;
    }
    get failureBeforeCleanup(): boolean {
        return this.playbackFailed;
    }
    constructor(private readonly options: MusicPlaybackOptions) {}

    async requestPlayback(request: PlaybackRequest): Promise<void> {
        if (this.used) {
            throw new MusicPilotFailure("playback: one request per adapter");
        }

        this.used = true;

        if (
            request.guildId !== this.options.guildId ||
            request.voiceChannelId !== this.options.voiceChannelId ||
            request.trackReference !==
                (this.options.trackReference ??
                    `audius:${this.options.trackId}`)
        ) {
            throw new MusicPilotFailure("playback request");
        }

        const { controller, unlink } = combineAbort(
            this.options.voiceSession
                ? AbortSignal.any([
                      this.options.signal,
                      this.options.voiceSession.signal,
                  ])
                : this.options.signal,
        );
        const signal = controller.signal;
        let failure: { cause: unknown } | undefined;
        let closing = false;
        let connection: VoiceConnection | undefined;
        let player: AudioPlayer | undefined;
        let ownsResource = false;
        let source: Readable | undefined;
        let opus: OpusProcess | undefined;
        let resource: AudioResource | undefined;
        let message: SessionAttribution | undefined;
        let publication: Promise<void> | undefined;
        let openingSource: Promise<Readable> | undefined;
        let attribution: FinishDiagnostic | undefined;
        let sourceOpen: FinishDiagnostic | undefined;
        let firstByte: FinishDiagnostic | undefined;
        let firstPacket: FinishDiagnostic | undefined;
        let packetReady: (() => void) | undefined;
        const fail = (cause: unknown) => {
            if (!closing) {
                failure ??= { cause: signal.aborted ? signal.reason : cause };
                controller.abort(cause);
            }
        };
        const notify = (state: "playing" | "stopping") => {
            try {
                this.options.onState?.(state);
            } catch (cause: unknown) {
                failure ??= { cause };
                controller.abort(cause);
            }
        };
        const connectionChanged = (
            _previous: VoiceConnectionState,
            next: VoiceConnectionState,
        ) => {
            if (
                next.status === VoiceConnectionStatus.Disconnected ||
                next.status === VoiceConnectionStatus.Destroyed
            ) {
                fail(new MusicPilotFailure("voice connection interrupted"));
            }
        };
        const wait = <T>(promise: Promise<T>, time: number, phase: string) =>
            bounded(promise, time, phase, signal);
        const observe = <T>(phase: DiagnosticPhase, job: () => Promise<T>) =>
            this.options.trace
                ? this.options.trace.run(phase, job, signal)
                : job();
        const measureSync = <T>(phase: DiagnosticPhase, job: () => T): T => {
            const finish = this.options.trace?.span(phase);

            try {
                const value = job();

                finish?.("ok");

                return value;
            } catch (cause: unknown) {
                finish?.(diagnosticOutcome(cause, signal));

                throw cause;
            }
        };

        try {
            signal.throwIfAborted();
            const track = await observe("metadata", () =>
                wait(
                    this.options.source.resolve(this.options.trackId, signal),
                    musicLimits.metadata,
                    "track resolution",
                ),
            );

            signal.throwIfAborted();

            if (this.options.analysis) {
                this.analysisPrepared = true;

                try {
                    this.analysisLease = this.options.analysis.pool.open(
                        this.options.analysis.itemId,
                        Math.floor(track.duration * 1000),
                    );
                    const initial = this.analysisLease.read(0);

                    if (
                        initial.itemId === this.options.analysis.itemId &&
                        initial.status !== "unavailable"
                    ) {
                        this.pcmObserver = this.analysisLease;
                    }
                } catch {
                    this.closeAnalysis();
                }
            }

            attribution = this.options.trace?.span("attribution");
            publication = this.options
                .announce(signal)
                .then(async (created) => {
                    if (closing || signal.aborted) {
                        try {
                            await cleanupWithin(
                                created.close(),
                                musicLimits.cleanup,
                                "late attribution cleanup",
                            );
                        } catch (cause: unknown) {
                            this.recordCleanupFailure(cause);

                            throw cause;
                        }
                    } else {
                        message = created;
                    }
                });
            await wait(
                publication,
                musicLimits.message,
                "attribution publication",
            );
            signal.throwIfAborted();
            attribution?.("ok");

            if (this.options.voiceSession) {
                player = await observe("voice_ready", () =>
                    wait(
                        this.options.voiceSession!.ready(),
                        musicLimits.connection,
                        "voice connection",
                    ),
                );
            } else {
                connection = joinVoiceChannel({
                    guildId: request.guildId,
                    channelId: request.voiceChannelId,
                    adapterCreator: this.options.adapterCreator,
                    selfDeaf: true,
                    selfMute: false,
                });
                connection.on("error", fail);
                connection.on("stateChange", connectionChanged);
                await wait(
                    entersState(
                        connection,
                        VoiceConnectionStatus.Ready,
                        signal,
                    ),
                    musicLimits.connection,
                    "voice connection",
                );
            }

            firstByte = this.options.trace?.span("source_first_byte");
            sourceOpen = this.options.trace?.span("source_open");
            const opening = this.options.trace
                ? this.options.source.open(track, signal, () =>
                      firstByte?.("ok"),
                  )
                : this.options.source.open(track, signal);

            openingSource = opening.then((created) => {
                created.on("error", fail);

                if (closing || signal.aborted) {
                    try {
                        created.destroy();
                    } catch (cause: unknown) {
                        this.releaseFailed = true;

                        throw cause;
                    }

                    signal.throwIfAborted();

                    throw new MusicPilotFailure("late audio open");
                }

                return created;
            });
            source = await wait(
                openingSource,
                musicLimits.headers * 4,
                "audio open",
            );
            sourceOpen?.("ok");
            firstPacket = this.options.trace?.span("opus_first_packet");
            opus = measureSync("ffmpeg_spawn", () => {
                const transcode =
                    this.options.source.inputFormat === "auto"
                        ? transcodeAudio
                        : transcodeMp3;

                return this.pcmObserver
                    ? transcode(
                          source!,
                          this.options.ffmpegPath,
                          signal,
                          this.pcmObserver,
                      )
                    : transcode(source!, this.options.ffmpegPath, signal);
            });
            void opus.completed.catch(fail);
            resource = measureSync("resource_create", () =>
                createAudioResource(opus!.stream, {
                    inputType: StreamType.OggOpus,
                    inlineVolume: false,
                }),
            );
            this.currentResource = resource;

            if (firstPacket) {
                packetReady = () => {
                    if (resource!.playStream.readableLength === 0) {
                        return;
                    }

                    firstPacket?.("ok");
                    resource!.playStream.off("readable", packetReady!);
                };
                // AudioResource already observes readable; no packet is read or placed in flowing mode.
                resource.playStream.on("readable", packetReady);
                packetReady();
            }

            resource.playStream.on("error", fail);

            if (this.options.voiceSession) {
                this.options.voiceSession.useResource(resource);
                ownsResource = true;
            } else {
                player = createAudioPlayer({
                    behaviors: { noSubscriber: NoSubscriberBehavior.Pause },
                });
                player.on("error", fail);

                if (!connection!.subscribe(player)) {
                    throw new MusicPilotFailure("voice subscription");
                }
            }

            this.currentPlayer = player!;

            if (this.options.waitForPlay) {
                await observe("play_gate", () =>
                    this.options.waitForPlay!(signal),
                );
            }

            signal.throwIfAborted();
            await observe("audio_start", async () => {
                player!.play(resource!);
                await wait(
                    entersState(player!, AudioPlayerStatus.Playing, signal),
                    musicLimits.start,
                    "audio start",
                );
            });
            notify("playing");
            await waitForPlaybackEnd(
                player!,
                signal,
                (track.duration + 15) * 1000,
                this.options.externalPauseLimit ? null : undefined,
            );
            await wait(opus.completed, musicLimits.exit, "FFmpeg completion");

            if (this.options.source.finished) {
                await wait(
                    this.options.source.finished(),
                    8_000,
                    "track source completion",
                );
            }

            if (
                !resource.ended ||
                Math.abs(resource.playbackDuration - track.duration * 1_000) >
                    3_000
            ) {
                throw new MusicPilotFailure("full track consumption");
            }

            signal.throwIfAborted();
            this.options.onComplete?.();
        } catch (cause: unknown) {
            failure ??= { cause: signal.aborted ? signal.reason : cause };
        } finally {
            if (failure?.cause instanceof MusicPilotFailure) {
                this.options.trace?.emit("playback.failure", {
                    errorCode: playbackFailureCode(failure.cause),
                    positionMs: this.positionMs(),
                });
            }

            const cleanup = this.options.trace?.span("cleanup");
            const outcome = failure
                ? diagnosticOutcome(failure.cause, signal)
                : "aborted";

            attribution?.(outcome);
            sourceOpen?.(outcome);
            firstByte?.(outcome);
            firstPacket?.(outcome);

            if (packetReady) {
                resource?.playStream.off("readable", packetReady);
            }

            this.positionMs();
            closing = true;
            this.detachResource();
            this.closeAnalysis();
            this.currentPlayer = undefined;
            this.currentResource = undefined;
            this.playbackFailed = failure !== undefined;
            notify("stopping");
            controller.abort();
            const release = async (
                event: Extract<BackendEvent, `cleanup.${string}`>,
                operation: () => unknown | Promise<unknown>,
            ) => {
                try {
                    await operation();
                } catch (cause: unknown) {
                    this.recordCleanupFailure(cause);
                    failure ??= { cause };
                    this.options.log?.emit(
                        event === "cleanup.attribution_failed"
                            ? attributionFailure(cause)
                            : event,
                    );
                }
            };

            if (resource) {
                this.options.voiceSession?.releaseResource(resource);
            }

            await release("cleanup.player_failed", () => {
                if (!this.options.voiceSession || ownsResource) {
                    player?.stop(true);
                }
            });
            await release("cleanup.player_failed", () => {
                resource?.playStream.destroy();
            });
            await release("cleanup.source_failed", () => {
                source?.destroy();
            });
            await Promise.all([
                release("cleanup.decoder_failed", () => opus?.close()),
                release("cleanup.source_failed", () =>
                    this.options.source.close
                        ? cleanupWithin(
                              this.options.source.close(),
                              8_000,
                              "track source cleanup",
                          )
                        : undefined,
                ),
            ]);
            await release("cleanup.voice_failed", () => {
                if (
                    connection &&
                    connection.state.status !== VoiceConnectionStatus.Destroyed
                ) {
                    connection.destroy();
                }
            });
            connection?.off("stateChange", connectionChanged);

            if (openingSource) {
                await release("cleanup.source_failed", () =>
                    cleanupWithin(
                        openingSource!.then(
                            () => {},
                            () => {},
                        ),
                        musicLimits.cleanup,
                        "pending audio cleanup",
                    ),
                );
            }

            if (publication) {
                // Drain a failed send without masking the original error. After
                // a timeout, only a successful late send and delete prove release.
                await release("cleanup.publication_failed", () =>
                    cleanupWithin(
                        publication!.catch(() => {}),
                        musicLimits.cleanup,
                        "pending attribution cleanup",
                        publication,
                    ),
                );
            }

            if (message) {
                await release("cleanup.attribution_failed", () =>
                    cleanupWithin(
                        message!.close(),
                        musicLimits.cleanup,
                        "attribution cleanup",
                    ),
                );
            }

            unlink();
            cleanup?.(this.cleanupIncomplete ? "failed" : "ok");
        }

        if (failure) {
            throw failure.cause;
        }
    }
}
