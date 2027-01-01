import type { IncomingMessage, ServerResponse } from "node:http";

import { trackCounts } from "@discordmusic/core/model/track-catalog.js";
import { queueContributor } from "@discordmusic/core/model/queue-contributor.js";
import type {
    CloseReason,
    DiagnosticTrace,
} from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import type {
    PlaybackPosition,
    PlaybackSession,
    SessionTrack,
} from "@discordmusic/core/model/playback-session.js";
import type { WebSession } from "@discordmusic/adapters/auth/web-sessions.js";
import {
    publicVisualization,
    visualizationLimits,
} from "@discordmusic/adapters/audio/visualization-event.js";
import type { VisualizationEvent } from "@discordmusic/adapters/audio/visualization-event.js";

export interface StreamContext {
    readonly session: WebSession;
    readonly trace?: DiagnosticTrace | undefined;
    readonly signal: AbortSignal;
    readonly assertCurrent: () => void;
    readonly read: (signal: AbortSignal) => Promise<PlaybackSession>;
}
export interface PlaybackStreamOptions {
    readonly subscribe: (guildId: string, changed: () => void) => () => void;
    readonly position?: (guildId: string) => PlaybackPosition | undefined;
    readonly positionIntervalMs?: number;
    readonly visualization?: (
        guildId: string,
    ) => VisualizationEvent | undefined;
    readonly maxStreams?: number;
    readonly maxPerSession?: number;
    readonly checkIntervalMs?: number;
    readonly heartbeatMs?: number;
}
interface Stream {
    readonly guildId: string;
    readonly sessionKey: string;
    readonly close: (reason: CloseReason) => void;
}
export class PlaybackPayloadFailure extends Error {
    readonly code = "SNAPSHOT_TOO_LARGE";
    readonly status = 503;
}
export const playbackSnapshotLimitBytes = 512 * 1024;
function publicTrack(track: SessionTrack, current: boolean): SessionTrack {
    const {
        trackReference,
        title,
        artist,
        durationSeconds,
        attribution,
        sourceChannelId,
    } = track;

    return {
        trackReference,
        title,
        artist,
        durationSeconds,
        attribution,
        ...(current && trackReference.startsWith("youtube:")
            ? trackCounts(track.viewCount, track.likeCount)
            : {}),
        ...(trackReference.startsWith("youtube:") &&
        typeof sourceChannelId === "string" &&
        /^UC[\w-]{22}$/.test(sourceChannelId)
            ? { sourceChannelId }
            : {}),
    };
}

export function publicSnapshot(
    snapshot: PlaybackSession,
): PlaybackSession & { serverTimeMs?: number } {
    return {
        runtimeId: snapshot.runtimeId,
        guildId: snapshot.guildId,
        revision: snapshot.revision,
        ...(snapshot.state === "waiting"
            ? { waitingUntil: snapshot.waitingUntil, serverTimeMs: Date.now() }
            : {}),
        positionMs: snapshot.positionMs,
        controlVersion: snapshot.controlVersion,
        currentItemId: snapshot.currentItemId,
        ...(snapshot.currentAddedBy
            ? {
                  currentAddedBy: queueContributor(
                      snapshot.currentAddedBy.userId,
                      snapshot.currentAddedBy.displayName,
                      snapshot.currentAddedBy.avatarUrl,
                  ),
              }
            : {}),
        queueVersion: snapshot.queueVersion,
        pauseRequested: snapshot.pauseRequested,
        upcoming: snapshot.upcoming.map(
            ({ itemId, trackReference, addedBy }) => ({
                itemId,
                trackReference,
                ...(addedBy
                    ? {
                          addedBy: queueContributor(
                              addedBy.userId,
                              addedBy.displayName,
                              addedBy.avatarUrl,
                          ),
                      }
                    : {}),
            }),
        ),
        history: snapshot.history.map(
            ({ itemId, trackReference, outcome, positionMs, addedBy }) => ({
                itemId,
                trackReference,
                outcome,
                positionMs,
                ...(addedBy
                    ? {
                          addedBy: queueContributor(
                              addedBy.userId,
                              addedBy.displayName,
                              addedBy.avatarUrl,
                          ),
                      }
                    : {}),
            }),
        ),
        tracks: snapshot.tracks.map((track) =>
            publicTrack(
                track,
                track.trackReference === snapshot.track?.trackReference,
            ),
        ),
        state: snapshot.state,
        sessionId: snapshot.sessionId,
        voiceChannelId: snapshot.voiceChannelId,
        track: snapshot.track ? publicTrack(snapshot.track, true) : null,
        error: snapshot.error
            ? { code: snapshot.error.code, message: snapshot.error.message }
            : null,
        cleanupComplete: snapshot.cleanupComplete,
    };
}
export class PlaybackStreams {
    private readonly streams = new Set<Stream>();
    private closed = false;
    constructor(private readonly options: PlaybackStreamOptions) {}
    hasCapacity(sessionKey: string): boolean {
        return (
            !this.closed &&
            this.streams.size < (this.options.maxStreams ?? 64) &&
            [...this.streams].filter((entry) => entry.sessionKey === sessionKey)
                .length < (this.options.maxPerSession ?? 4)
        );
    }
    async open(
        request: IncomingMessage,
        response: ServerResponse,
        guildId: string,
        context: StreamContext,
    ): Promise<void> {
        const controller = new AbortController();
        const signal = AbortSignal.any([context.signal, controller.signal]);
        const started = performance.now();
        const trace = context.trace?.with({ guildId });
        let ended = false;
        let opened = false;
        let running = false;
        let dirty = true;
        let revision = -1;
        let runtimeId = "";
        let unsubscribe = () => {};
        let interval: ReturnType<typeof setInterval> | undefined;
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        let expiry: ReturnType<typeof setTimeout> | undefined;
        let clock: ReturnType<typeof setInterval> | undefined;
        let visualizationClock: ReturnType<typeof setInterval> | undefined;
        let lastVisualizationAt = -Infinity;
        let lastVisualizationSignature = "";
        let lastVisualizationItem = "";
        let lastVisualizationSequence = 0;
        let authorized: PlaybackSession | undefined;
        let lastPosition = -1;
        let backpressured = false;
        let drainTimer: ReturnType<typeof setTimeout> | undefined;
        const close = (reason: CloseReason) => {
            if (ended) {
                return;
            }

            ended = true;
            trace?.emit("sse.close", {
                reason,
                opened,
                graceful: opened && !response.destroyed && !backpressured,
                durationMs: performance.now() - started,
                runtimeId: authorized?.runtimeId,
                sessionId: authorized?.sessionId ?? undefined,
                itemId: authorized?.currentItemId ?? undefined,
            });
            controller.abort();
            clearTimeout(drainTimer);
            response.off("drain", drained);
            clearInterval(interval);
            clearInterval(heartbeat);
            clearInterval(clock);
            clearInterval(visualizationClock);
            clearTimeout(expiry);
            unsubscribe();
            signal.removeEventListener("abort", signalAborted);
            request.off("aborted", requestAborted);
            response.off("close", responseClosed);
            response.off("error", responseFailed);
            this.streams.delete(entry);

            try {
                if (opened && !response.destroyed) {
                    if (backpressured) {
                        response.destroy();
                    } else {
                        response.end();
                    }
                }
            } catch {
                /* The socket is already closed. */
            }
        };
        const signalAborted = () => close("context_aborted");
        const requestAborted = () => close("request_aborted");
        const responseClosed = () => close("response_closed");
        const responseFailed = () => close("response_error");
        const entry: Stream = {
            guildId,
            sessionKey: context.session.key,
            close,
        };

        this.streams.add(entry);
        const drained = () => {
            clearTimeout(drainTimer);
            backpressured = false;
            changed();
        };
        const write = (value: string) => {
            if (ended || backpressured) {
                return;
            }

            if (response.destroyed) {
                close("socket_closed");

                return;
            }

            try {
                if (!response.write(value)) {
                    backpressured = true;
                    response.once("drain", drained);
                    drainTimer = setTimeout(
                        () => close("backpressure_timeout"),
                        5000,
                    );
                }
            } catch {
                close("write_failed");
            }
        };
        const sendPosition = () => {
            if (
                ended ||
                backpressured ||
                running ||
                !opened ||
                !authorized ||
                !this.options.position
            ) {
                return;
            }

            try {
                context.assertCurrent();
            } catch {
                close("authorization_failed");

                return;
            }

            try {
                const sample = this.options.position(guildId);

                if (
                    !sample ||
                    sample.sessionId === null ||
                    sample.guildId !== authorized.guildId ||
                    sample.runtimeId !== authorized.runtimeId ||
                    sample.sessionId !== authorized.sessionId ||
                    sample.currentItemId !== authorized.currentItemId ||
                    sample.revision !== authorized.revision ||
                    sample.positionMs === lastPosition
                ) {
                    return;
                }

                lastPosition = sample.positionMs;
                write(
                    "event: position\ndata: " + JSON.stringify(sample) + "\n\n",
                );
            } catch {
                close("read_failed");
            }
        };
        const sendVisualization = () => {
            if (
                ended ||
                backpressured ||
                running ||
                dirty ||
                !opened ||
                !authorized ||
                !this.options.visualization
            ) {
                return;
            }

            if (
                !["starting", "transitioning", "playing", "paused"].includes(
                    authorized.state,
                )
            ) {
                return;
            }

            const now = performance.now();

            if (now - lastVisualizationAt < visualizationLimits.intervalMs) {
                return;
            }

            try {
                context.assertCurrent();
            } catch {
                close("authorization_failed");

                return;
            }

            const basis = authorized;
            let event: VisualizationEvent | undefined;

            try {
                event = publicVisualization(
                    this.options.visualization(guildId),
                    basis,
                );
            } catch {
                return;
            }

            if (
                !event ||
                ended ||
                backpressured ||
                running ||
                dirty ||
                authorized !== basis
            ) {
                return;
            }

            const item = JSON.stringify([
                event.runtimeId,
                event.guildId,
                event.sessionId,
                event.currentItemId,
            ]);

            if (
                event.frame &&
                item === lastVisualizationItem &&
                event.frame.sequence <= lastVisualizationSequence
            ) {
                return;
            }

            const signature = JSON.stringify([
                item,
                event.revision,
                event.status,
                event.reason,
                event.frame?.sequence ?? null,
            ]);

            if (signature === lastVisualizationSignature) {
                return;
            }

            const payload = JSON.stringify(event);

            if (
                Buffer.byteLength(payload, "utf8") > visualizationLimits.bytes
            ) {
                return;
            }

            try {
                context.assertCurrent();
            } catch {
                close("authorization_failed");

                return;
            }

            lastVisualizationAt = now;
            lastVisualizationSignature = signature;

            if (item !== lastVisualizationItem) {
                lastVisualizationSequence = 0;
            }

            lastVisualizationItem = item;

            if (event.frame) {
                lastVisualizationSequence = event.frame.sequence;
            }

            write(`event: visualization\ndata: ${payload}\n\n`);
        };
        const pump = async () => {
            if (running || ended || backpressured) {
                return;
            }

            running = true;

            try {
                while (dirty && !ended && !backpressured) {
                    dirty = false;
                    const snapshot = await context.read(signal);

                    if (ended || signal.aborted) {
                        return;
                    }

                    context.assertCurrent();
                    authorized = snapshot;
                    const payload = JSON.stringify(publicSnapshot(snapshot));

                    if (
                        Buffer.byteLength(payload, "utf8") >
                        playbackSnapshotLimitBytes
                    ) {
                        throw new PlaybackPayloadFailure();
                    }

                    if (!opened) {
                        response.writeHead(200, {
                            "Content-Type": "text/event-stream; charset=utf-8",
                            "Cache-Control": "no-store, no-transform",
                            "X-Accel-Buffering": "no",
                            Connection: "keep-alive",
                        });
                        response.flushHeaders();
                        opened = true;
                        trace?.emit("sse.open", {
                            runtimeId: snapshot.runtimeId,
                            sessionId: snapshot.sessionId ?? undefined,
                            itemId: snapshot.currentItemId ?? undefined,
                        });
                    }

                    if (
                        snapshot.runtimeId !== runtimeId ||
                        snapshot.revision > revision
                    ) {
                        runtimeId = snapshot.runtimeId;
                        revision = snapshot.revision;
                        lastPosition = snapshot.positionMs;
                        write(
                            `id: ${runtimeId}:${revision}\nevent: playback\ndata: ${payload}\n\n`,
                        );
                    }
                }
            } finally {
                running = false;
            }
        };
        const changed = () => {
            dirty = true;
            void pump()
                .then(() => {
                    sendPosition();
                    sendVisualization();
                })
                .catch(() => close("read_failed"));
        };

        signal.addEventListener("abort", signalAborted, { once: true });
        request.once("aborted", requestAborted);
        response.once("close", responseClosed);
        response.once("error", responseFailed);
        unsubscribe = this.options.subscribe(guildId, changed);

        try {
            context.assertCurrent();

            if (signal.aborted) {
                close("context_aborted");

                return;
            }

            // Subscribe before the initial authorization so intervening revisions are not lost.
            await pump();

            if (ended) {
                return;
            }

            sendPosition();
            sendVisualization();

            if (ended) {
                return;
            }

            clock = setInterval(
                sendPosition,
                this.options.positionIntervalMs ?? 1000,
            );

            if (this.options.visualization) {
                visualizationClock = setInterval(
                    sendVisualization,
                    visualizationLimits.intervalMs,
                );
            }

            interval = setInterval(
                changed,
                this.options.checkIntervalMs ?? 20_000,
            );
            heartbeat = setInterval(() => {
                try {
                    context.assertCurrent();
                    write(": heartbeat\n\n");
                } catch {
                    close("authorization_failed");
                }
            }, this.options.heartbeatMs ?? 15_000);
            expiry = setTimeout(
                () => close("session_revoked"),
                Math.max(0, context.session.expiresAt - Date.now()),
            );
        } catch (cause: unknown) {
            close("initial_read_failed");

            throw cause;
        }
    }
    revokeGuild(guildId: string) {
        for (const entry of this.streams) {
            if (entry.guildId === guildId) {
                entry.close("authorization_failed");
            }
        }
    }
    revoke(sessionKey: string): void {
        for (const entry of this.streams) {
            if (entry.sessionKey === sessionKey) {
                entry.close("session_revoked");
            }
        }
    }
    close(): void {
        this.closed = true;

        for (const entry of this.streams) {
            entry.close("server_shutdown");
        }
    }
}
