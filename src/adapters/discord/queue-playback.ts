import { randomUUID } from "node:crypto";

import type { Client } from "discord.js";

import type { BackendLog } from "@discordmusic/adapters/diagnostics/backend-log.js";
import type { MusicSource } from "@discordmusic/adapters/audio/music-source.js";
import type { SessionTrack } from "@discordmusic/core/model/playback-session.js";
import { upcomingQueueLimit } from "@discordmusic/core/model/queue-limits.js";
import type {
    DiagnosticLog,
    DiagnosticTrace,
    FinishDiagnostic,
} from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import { diagnosticOutcome } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import { PlaybackQueue } from "@discordmusic/core/model/playback-queue.js";
import type {
    QueueError,
    QueueMutation,
    QueueSnapshot,
    QueueTransition,
} from "@discordmusic/core/model/playback-queue.js";
import type {
    QueuePlaybackPort,
    QueuePlaybackRequest,
} from "@discordmusic/core/port/queue-playback-port.js";
import { AudiusSource } from "@discordmusic/adapters/audius/audius-source.js";
import { approvedTrack } from "@discordmusic/adapters/audius/approved-track.js";
import { verifyFfmpeg } from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import type { AnalysisPool } from "@discordmusic/adapters/audio/audio-analysis.js";
import {
    bounded,
    combineAbort,
    MusicPilotFailure,
} from "@discordmusic/adapters/music/pilot-control.js";
import { SessionStop } from "@discordmusic/adapters/session/playback-sessions.js";
import { MusicPlayback } from "@discordmusic/adapters/discord/music-playback.js";
import { MusicVoiceSession } from "@discordmusic/adapters/discord/music-voice-session.js";
import { publishAttribution } from "@discordmusic/adapters/discord/music-attribution.js";
import { watchMusicVoiceAccess } from "@discordmusic/adapters/discord/music-voice-access.js";
import {
    watchQueueListeners,
    watchWaitingText,
} from "@discordmusic/adapters/discord/queue-room.js";
import { prepareSessionChannels } from "@discordmusic/adapters/discord/session-channels.js";
import type { GuildPlaybackConfig } from "@discordmusic/adapters/discord/session-channels.js";
import {
    publicFailure,
    sessionTrack,
} from "@discordmusic/adapters/discord/session-runner.js";

class QueueItemSkip extends Error {}
/** Shared audio runtime used by persistent sessions and the standalone diagnostic. */
export class DiscordQueuePlayback implements QueuePlaybackPort {
    private used = false;
    private queue: PlaybackQueue | undefined;
    private active: MusicPlayback | undefined;
    private pendingCleanup: Promise<boolean> | undefined;
    get cleanupConfirmation() {
        return this.pendingCleanup;
    }
    private activeItemId: string | undefined;
    private itemCancellation: AbortController | undefined;
    private rootCancellation: AbortController | undefined;
    private pauseTimer: ReturnType<typeof setTimeout> | undefined;
    private held: { itemId: string; release: () => void } | undefined;
    position() {
        return {
            itemId: this.activeItemId,
            positionMs: this.active?.positionMs() ?? 0,
        };
    }
    visualization(itemId: string, positionMs: number) {
        if (this.activeItemId !== itemId) {
            return;
        }

        return this.active?.visualization(positionMs);
    }
    setPaused(input: {
        currentItemId?: string;
        expectedControlVersion: number;
        paused: boolean;
    }): QueueMutation {
        const queue = this.queue;

        if (!queue || !input.currentItemId) {
            return { status: "rejected", code: "PLAYBACK_NOT_READY" };
        }

        const denied = queue.pauseCheck(
            input.currentItemId,
            input.expectedControlVersion,
            input.paused,
        );

        if (denied) {
            return denied;
        }

        if (this.rootCancellation?.signal.aborted) {
            return { status: "rejected", code: "PLAYBACK_NOT_READY" };
        }

        if (this.activeItemId !== input.currentItemId) {
            return { status: "rejected", code: "STALE_ITEM" };
        }

        queue.position(input.currentItemId, this.active?.positionMs() ?? 0);
        const held = this.held?.itemId === input.currentItemId;

        if (!held) {
            let accepted = false;

            try {
                accepted =
                    (input.paused
                        ? this.active?.pause()
                        : this.active?.resume()) ?? false;
            } catch {
                this.rootCancellation?.abort(
                    new MusicPilotFailure("audio control"),
                );
            }

            if (!accepted) {
                return { status: "rejected", code: "PLAYBACK_NOT_READY" };
            }
        }

        const result = queue.setPaused(
            input.currentItemId,
            input.expectedControlVersion,
            input.paused,
        );

        if (input.paused) {
            this.startPauseTimer();
        } else {
            clearTimeout(this.pauseTimer);
            this.pauseTimer = undefined;

            if (held) {
                queue.buffering(input.currentItemId);
                this.held?.release();
            }
        }

        return result.status === "rejected"
            ? result
            : { ...result, snapshot: queue.snapshot() };
    }
    transition(
        action: "next" | "previous" | "activate",
        input: QueueTransition,
        firstId: string,
        returnedId: string,
        selectedItemId?: string,
    ): QueueMutation {
        const queue = this.queue;

        if (!queue || this.rootCancellation?.signal.aborted) {
            return { status: "rejected", code: "PLAYBACK_NOT_READY" };
        }

        if (this.activeItemId) {
            queue.position(this.activeItemId, this.active?.positionMs() ?? 0);
        }

        const result =
            action === "next"
                ? queue.next(input)
                : action === "activate"
                  ? queue.activate(
                        { ...input, itemId: selectedItemId ?? "" },
                        firstId,
                    )
                  : queue.previous(input, firstId, returnedId);

        if (result.status === "applied") {
            clearTimeout(this.pauseTimer);
            this.pauseTimer = undefined;
            this.active?.detachResource();
            this.itemCancellation?.abort(new QueueItemSkip());
        }

        return result;
    }
    private startPauseTimer() {
        if (this.pauseTimer) {
            return;
        }

        this.pauseTimer = setTimeout(
            () =>
                this.rootCancellation?.abort(
                    new MusicPilotFailure("pause (timeout)"),
                ),
            10 * 60_000,
        );
    }
    private async waitForPlay(
        itemId: string,
        signal: AbortSignal,
    ): Promise<void> {
        const queue = this.queue!;

        queue.prepared(itemId);

        if (!queue.snapshot().pauseRequested) {
            return;
        }

        this.startPauseTimer();
        await new Promise<void>((resolve, reject) => {
            const aborted = () => {
                signal.removeEventListener("abort", aborted);
                reject(signal.reason);
            };

            this.held = {
                itemId,
                release: () => {
                    signal.removeEventListener("abort", aborted);
                    resolve();
                },
            };

            if (signal.aborted) {
                aborted();
            } else {
                signal.addEventListener("abort", aborted, { once: true });

                try {
                    this.options.onSnapshot?.(queue.snapshot());
                } catch {
                    /* Observer isolation. */
                }
            }
        }).finally(() => {
            if (this.held?.itemId === itemId) {
                this.held = undefined;
            }
        });
    }

    private voice: MusicVoiceSession | undefined;
    constructor(
        private readonly client: Client,
        private readonly options: {
            queue?: PlaybackQueue;
            diagnosticLog?: DiagnosticLog;
            log?: Pick<BackendLog, "emit" | "metrics">;
            guilds: readonly GuildPlaybackConfig[];
            ffmpegPath: string;
            apiKey?: string;
            signal: AbortSignal;
            onSnapshot?: (snapshot: QueueSnapshot) => void;
            waitForUpcoming?: (signal: AbortSignal) => Promise<void>;
            verify?: typeof verifyFfmpeg;
            analysis?: Pick<AnalysisPool, "open">;
            createSource?: (
                track: SessionTrack,
                trace?: DiagnosticTrace,
            ) => MusicSource | undefined;
        },
    ) {}
    diagnostics() {
        return (
            this.voice?.diagnostics() ?? {
                connections: 0,
                players: 0,
                subscriptions: 0,
            }
        );
    }
    async requestQueue(request: QueuePlaybackRequest): Promise<QueueSnapshot> {
        if (this.used) {
            throw new MusicPilotFailure("queue: one request per adapter");
        }

        this.used = true;
        const guild = this.options.guilds.find(
            (x) => x.guildId === request.guildId,
        );

        if (
            !guild ||
            request.trackReferences.length < 1 ||
            request.trackReferences.length > upcomingQueueLimit + 1 ||
            request.trackReferences.some(
                (x) =>
                    x !== sessionTrack.trackReference &&
                    (!this.options.createSource ||
                        !this.options.queue
                            ?.snapshot()
                            .tracks.some(
                                (track) => track.trackReference === x,
                            )),
            )
        ) {
            throw new MusicPilotFailure("queue admission");
        }

        this.options.signal.throwIfAborted();
        const queue =
            this.options.queue ??
            new PlaybackQueue({
                runtimeId: randomUUID(),
                sessionId: randomUUID(),
                guildId: request.guildId,
                voiceChannelId: request.voiceChannelId,
                first: {
                    itemId: randomUUID(),
                    trackReference: sessionTrack.trackReference,
                },
                tracks: [sessionTrack],
            });

        this.queue = queue;

        for (const reference of this.options.queue
            ? []
            : request.trackReferences.slice(1)) {
            if (
                queue.add(
                    reference,
                    randomUUID(),
                    queue.snapshot().queueVersion,
                ).status === "rejected"
            ) {
                throw new MusicPilotFailure("queue admission");
            }
        }

        const { controller, unlink } = combineAbort(this.options.signal);

        this.rootCancellation = controller;
        let unwatch = () => {};
        let stopWatchingListeners = () => {};
        let playback: MusicPlayback | undefined;
        let playingItemId = queue.snapshot().currentItemId;
        let failure: { cause: unknown } | undefined;
        let complete = true;
        let unavailableCount = 0;
        const emit = () => {
            try {
                this.options.onSnapshot?.(queue.snapshot());
            } catch {
                /* An observer cannot fail audio. */
            }
        };
        const aborted = () => {
            if (playback) {
                queue.position(playingItemId, playback.positionMs());
            }

            queue.stopping(controller.signal.reason instanceof SessionStop);
            emit();
        };

        controller.signal.addEventListener("abort", aborted, { once: true });
        const source = new AudiusSource(this.options.apiKey);
        let startup: FinishDiagnostic | undefined;

        emit();

        try {
            while (
                ["starting", "transitioning"].includes(queue.snapshot().state)
            ) {
                controller.signal.throwIfAborted();
                playback = undefined;
                this.active = undefined;
                playingItemId = queue.snapshot().currentItemId;
                const snapshot = queue.snapshot();
                const trace = this.options.diagnosticLog?.scope({
                    runtimeId: snapshot.runtimeId,
                    sessionId: snapshot.sessionId,
                    guildId: snapshot.guildId,
                    itemId: playingItemId,
                });

                startup = trace?.span("startup");
                const recordStart = this.options.log?.metrics.measureStart();
                const verify = () =>
                    bounded(
                        (this.options.verify ?? verifyFfmpeg)(
                            this.options.ffmpegPath,
                        ),
                        20_000,
                        "FFmpeg verification",
                        controller.signal,
                    );

                await (trace
                    ? trace.run("ffmpeg_verify", verify, controller.signal)
                    : verify());
                const prepare = () =>
                    bounded(
                        prepareSessionChannels(
                            this.client,
                            guild,
                            request.voiceChannelId,
                            controller.signal,
                        ),
                        20_000,
                        "queue preparation",
                        controller.signal,
                    );
                const channels = await (trace
                    ? trace.run("channel_access", prepare, controller.signal)
                    : prepare());

                if (!this.voice) {
                    unwatch = watchMusicVoiceAccess(
                        this.client,
                        channels.voice,
                        channels.member,
                        (cause) => controller.abort(cause),
                    );
                    this.voice = new MusicVoiceSession({
                        guildId: request.guildId,
                        voiceChannelId: request.voiceChannelId,
                        adapterCreator:
                            channels.voice.guild.voiceAdapterCreator,
                        signal: controller.signal,
                    });

                    if (this.options.waitForUpcoming) {
                        stopWatchingListeners = watchQueueListeners(
                            this.client,
                            channels.voice,
                            () => controller.abort(new SessionStop()),
                        );
                    }
                }

                controller.signal.throwIfAborted();
                const itemId = playingItemId;

                this.activeItemId = itemId;
                this.itemCancellation = new AbortController();
                const track = snapshot.track;
                const selectedSource =
                    track.trackReference === sessionTrack.trackReference
                        ? source
                        : this.options.createSource?.(track, trace);

                if (!selectedSource) {
                    throw new MusicPilotFailure("track source admission");
                }

                let deferredCompletion = false;

                playback = new MusicPlayback({
                    guildId: request.guildId,
                    voiceChannelId: request.voiceChannelId,
                    trackId:
                        track.trackReference === sessionTrack.trackReference
                            ? approvedTrack.id
                            : track.trackReference.split(":")[1]!,
                    trackReference: track.trackReference,
                    ffmpegPath: this.options.ffmpegPath,
                    adapterCreator: channels.voice.guild.voiceAdapterCreator,
                    source: selectedSource,
                    signal: AbortSignal.any([
                        controller.signal,
                        this.itemCancellation.signal,
                    ]),
                    externalPauseLimit: true,
                    ...(this.options.log ? { log: this.options.log } : {}),
                    ...(trace ? { trace } : {}),
                    ...(this.options.analysis
                        ? { analysis: { itemId, pool: this.options.analysis } }
                        : {}),
                    waitForPlay: (signal) => this.waitForPlay(itemId, signal),
                    voiceSession: this.voice,
                    announce: (signal) =>
                        track.trackReference === sessionTrack.trackReference
                            ? publishAttribution(
                                  this.client,
                                  guild.textChannelId,
                                  signal,
                              )
                            : publishAttribution(
                                  this.client,
                                  guild.textChannelId,
                                  signal,
                                  track.attribution,
                              ),
                    onState: (state) => {
                        if (state === "playing" && queue.playing(itemId)) {
                            unavailableCount = 0;
                            recordStart?.();
                            startup?.("ok");
                            emit();
                        }
                    },
                    onComplete: () => {
                        if (
                            !queue.snapshot().upcoming.length &&
                            this.options.waitForUpcoming
                        ) {
                            deferredCompletion = true;

                            return;
                        }

                        if (
                            !queue.complete(itemId) &&
                            queue.snapshot().currentItemId === itemId
                        ) {
                            throw new MusicPilotFailure(
                                "queue completion ownership",
                            );
                        }

                        emit();
                    },
                });
                this.active = playback;

                try {
                    await playback.requestPlayback({
                        guildId: request.guildId,
                        voiceChannelId: request.voiceChannelId,
                        trackReference: track.trackReference,
                    });

                    if (
                        deferredCompletion &&
                        queue.snapshot().currentItemId === itemId
                    ) {
                        this.active = undefined;
                        this.activeItemId = undefined;
                        clearTimeout(this.pauseTimer);
                        this.pauseTimer = undefined;
                        const stopWatchingText = watchWaitingText(
                            this.client,
                            channels.text,
                            () =>
                                controller.abort(
                                    new MusicPilotFailure(
                                        "text channel permissions revoked",
                                    ),
                                ),
                        );

                        try {
                            await this.options.waitForUpcoming!(
                                this.voice.signal,
                            );
                            this.voice.signal.throwIfAborted();
                        } finally {
                            stopWatchingText();
                        }

                        controller.signal.throwIfAborted();

                        if (
                            queue.snapshot().state !== "stopping" &&
                            !queue.complete(itemId) &&
                            queue.snapshot().currentItemId === itemId
                        ) {
                            throw new MusicPilotFailure(
                                "queue completion ownership",
                            );
                        }

                        emit();
                    }
                } catch (cause: unknown) {
                    if (
                        cause instanceof QueueItemSkip &&
                        !playback.cleanupIncomplete &&
                        queue.snapshot().currentItemId !== itemId &&
                        !controller.signal.aborted
                    ) {
                        continue;
                    }

                    if (
                        cause instanceof MusicPilotFailure &&
                        track.trackReference.startsWith("youtube:") &&
                        [
                            "track YouTube unavailable",
                            "track YouTube authentication required",
                        ].includes(cause.phase) &&
                        !playback.cleanupIncomplete &&
                        !controller.signal.aborted &&
                        !this.itemCancellation.signal.aborted &&
                        queue.unavailable(
                            itemId,
                            unavailableCount < upcomingQueueLimit,
                        )
                    ) {
                        unavailableCount++;
                        trace?.emit("queue.unavailable", { outcome: "failed" });
                        emit();

                        if (
                            queue.snapshot().state === "transitioning" &&
                            unavailableCount <= upcomingQueueLimit
                        ) {
                            this.options.log?.emit("source.skipped");
                            continue;
                        }

                        throw new MusicPilotFailure("queue no playable tracks");
                    }

                    throw cause;
                } finally {
                    startup?.(
                        controller.signal.aborted ||
                            this.itemCancellation?.signal.aborted
                            ? "aborted"
                            : "failed",
                    );
                    complete = complete && !playback.cleanupIncomplete;
                }

                controller.signal.throwIfAborted();
            }
        } catch (cause: unknown) {
            startup?.(diagnosticOutcome(cause, controller.signal));
            failure = {
                cause: controller.signal.aborted
                    ? controller.signal.reason
                    : cause,
            };

            if (playback) {
                queue.position(playingItemId, playback.positionMs());
            }

            queue.stopping(failure.cause instanceof SessionStop);
            emit();
        } finally {
            clearTimeout(this.pauseTimer);
            this.pauseTimer = undefined;
            this.held = undefined;
            this.active = undefined;
            this.activeItemId = undefined;
            // Do not let our own final abort replace the actual result.
            controller.signal.removeEventListener("abort", aborted);

            if (this.voice?.close() === false) {
                complete = false;
                this.options.log?.emit("cleanup.voice_failed");
            } else if (!complete && playback?.cleanupIncomplete) {
                this.pendingCleanup = playback.confirmCleanup();
            }

            unwatch();
            stopWatchingListeners();
            controller.abort();
            unlink();
        }

        if (failure?.cause instanceof SessionStop && complete) {
            queue.finish("stopped", true);
        } else if (failure || !complete) {
            const cause = failure?.cause;
            const onlyCleanup =
                !complete &&
                (!failure ||
                    cause instanceof SessionStop ||
                    playback?.failureBeforeCleanup === false);
            const error: QueueError = onlyCleanup
                ? {
                      code: "CLEANUP_INCOMPLETE",
                      message: "Queue cleanup could not be confirmed.",
                  }
                : cause instanceof MusicPilotFailure &&
                    cause.phase.startsWith("text channel permissions")
                  ? {
                        code: "TEXT_ACCESS_REVOKED",
                        message: "Text access was lost before the next item.",
                    }
                  : cause === undefined
                    ? {
                          code: "CLEANUP_INCOMPLETE",
                          message: "Queue cleanup could not be confirmed.",
                      }
                    : publicFailure(cause);

            queue.finish("failed", complete, error);
        } else {
            queue.finish("completed", true);
        }

        emit();

        return queue.snapshot();
    }
}
