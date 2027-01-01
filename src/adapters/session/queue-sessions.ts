import { randomUUID } from "node:crypto";

import type { BackendLog } from "@discordmusic/adapters/diagnostics/backend-log.js";
import { acceptsQueueItems } from "@discordmusic/core/model/playback-session.js";
import {
    copyTrackCatalog,
    registerCatalogTrack,
} from "@discordmusic/core/model/track-catalog.js";
import { queueContributor } from "@discordmusic/core/model/queue-contributor.js";
import { upcomingQueueLimit } from "@discordmusic/core/model/queue-limits.js";
import type {
    StartPlaylistRequest,
    StartPlaylistResult,
} from "@discordmusic/core/model/playlist-start.js";

import { PlaybackQueue } from "@discordmusic/core/model/playback-queue.js";
import type {
    QueueMutation,
    QueueSnapshot,
    QueueTransition,
} from "@discordmusic/core/model/playback-queue.js";
import type { PlaybackSessionsPort } from "@discordmusic/core/port/playback-sessions-port.js";
import type { QueuePlaybackRequest } from "@discordmusic/core/port/queue-playback-port.js";
import type {
    QueueCommandRequest,
    QueueCommandResult,
    QueueCommandsPort,
    QueueReceipt,
} from "@discordmusic/core/port/queue-commands-port.js";
import type {
    PauseSessionRequest,
    PauseSessionResult,
    PlaybackSession,
    SessionTrack,
    StartSessionRequest,
    StartSessionResult,
    StopSessionResult,
} from "@discordmusic/core/model/playback-session.js";
import { SessionStop } from "@discordmusic/adapters/session/playback-sessions.js";
import { QueueCommandCache } from "@discordmusic/adapters/session/queue-command-cache.js";
import { visualizationEvent } from "@discordmusic/adapters/audio/visualization-event.js";
import type { FeatureReading } from "@discordmusic/adapters/audio/audio-features.js";

export interface QueueRuntime {
    readonly cleanupConfirmation?: Promise<boolean> | undefined;
    requestQueue(request: QueuePlaybackRequest): Promise<QueueSnapshot>;
    setPaused(request: PauseSessionRequest): QueueMutation;
    transition(
        action: "next" | "previous" | "activate",
        request: QueueTransition,
        firstId: string,
        returnedId: string,
        selectedItemId?: string,
    ): QueueMutation;
    position(): { itemId: string | undefined; positionMs: number };
    visualization?(
        itemId: string,
        positionMs: number,
    ): FeatureReading | undefined;
}
export type QueueRuntimeFactory = (
    queue: PlaybackQueue,
    signal: AbortSignal,
    changed: () => void,
    waitForUpcoming?: (signal: AbortSignal) => Promise<void>,
) => QueueRuntime;
interface Entry {
    queue: PlaybackQueue;
    controller: AbortController;
    runtime: QueueRuntime;
    task: Promise<void>;
    expiry?: NodeJS.Timeout;
    removed?: boolean;
}
const nextTrackWaitMs = 120_000;
const historyLifetimeMs = 10 * 60_000;

export class QueueSessions implements PlaybackSessionsPort, QueueCommandsPort {
    private readonly retained = new Map<string, number>();
    private readonly runtimeId: string;
    private readonly entries = new Map<string, Entry>();
    private readonly idleRevisions = new Map<string, number>();
    private readonly commands: QueueCommandCache;
    private readonly listeners = new Map<string, Set<() => void>>();
    private closing = false;
    private closeResult: Promise<boolean> | undefined;
    constructor(
        private readonly options: {
            guildIds: readonly string[];
            tracks: readonly SessionTrack[];
            isReady: () => boolean;
            createRuntime: QueueRuntimeFactory;
            now?: () => number;
            createId?: () => string;
            commandCapacity?: number;
            log?: BackendLog;
        },
    ) {
        this.runtimeId = this.id();
        this.commands = new QueueCommandCache(
            options.now,
            options.commandCapacity,
        );
    }
    private id() {
        return (this.options.createId ?? randomUUID)();
    }
    private publish(guildId: string) {
        for (const fn of this.listeners.get(guildId) ?? []) {
            try {
                fn();
            } catch {
                /* Observers do not own audio. */
            }
        }
    }
    subscribe(guildId: string, fn: () => void): () => void {
        if (this.closing || !this.options.guildIds.includes(guildId)) {
            return () => {};
        }

        const set = this.listeners.get(guildId) ?? new Set();

        set.add(fn);
        this.listeners.set(guildId, set);

        return () => {
            set.delete(fn);

            if (!set.size) {
                this.listeners.delete(guildId);
            }
        };
    }
    retainQueue(guildId: string, sessionId: string): () => void {
        const current = this.entries.get(guildId)?.queue.snapshot();

        if (
            this.closing ||
            current?.sessionId !== sessionId ||
            current.cleanupComplete !== null ||
            (current.waitingUntil !== undefined &&
                current.waitingUntil <= (this.options.now ?? Date.now)()) ||
            !acceptsQueueItems(current.state)
        ) {
            throw new Error("Queue retention is unavailable.");
        }

        this.retained.set(sessionId, (this.retained.get(sessionId) ?? 0) + 1);
        let released = false;

        return () => {
            if (released) {
                return;
            }

            released = true;
            const remaining = (this.retained.get(sessionId) ?? 1) - 1;

            if (remaining > 0) {
                this.retained.set(sessionId, remaining);
            } else {
                this.retained.delete(sessionId);
            }

            this.publish(guildId);
        };
    }
    private async waitForUpcoming(
        queue: PlaybackQueue,
        signal: AbortSignal,
    ): Promise<void> {
        const current = queue.snapshot();

        signal.throwIfAborted();

        if (current.upcoming.length) {
            return;
        }

        if (
            this.retained.has(current.sessionId) &&
            queue.awaitingItems(current.currentItemId)
        ) {
            this.publish(current.guildId);
        }

        await new Promise<void>((resolve, reject) => {
            let unsubscribe = () => {};
            let timer: ReturnType<typeof setTimeout> | undefined;
            let expired = false;
            const check = () => {
                const value = queue.snapshot();

                if (
                    signal.aborted ||
                    value.currentItemId !== current.currentItemId ||
                    value.upcoming.length ||
                    value.cleanupComplete !== null ||
                    value.state === "stopping"
                ) {
                    unsubscribe();
                    clearTimeout(timer);
                    signal.removeEventListener("abort", check);

                    if (signal.aborted) {
                        reject(signal.reason);
                    } else {
                        resolve();
                    }

                    return;
                }

                // An accepted import may outlive the deadline, never reset it.
                if (this.retained.has(current.sessionId)) {
                    return;
                }

                if (expired) {
                    queue.stopping(false);
                    this.publish(current.guildId);
                } else if (timer === undefined) {
                    const deadline =
                        (this.options.now ?? Date.now)() + nextTrackWaitMs;

                    if (!queue.waitForTrack(current.currentItemId, deadline)) {
                        unsubscribe();
                        signal.removeEventListener("abort", check);
                        resolve();

                        return;
                    }

                    timer = setTimeout(() => {
                        expired = true;
                        check();
                    }, nextTrackWaitMs);
                    timer.unref();
                    this.publish(current.guildId);
                }
            };

            unsubscribe = this.subscribe(current.guildId, check);
            signal.addEventListener("abort", check, { once: true });
            check();
        });
    }
    read(guildId: string): PlaybackSession | undefined {
        if (!this.options.guildIds.includes(guildId)) {
            return;
        }

        const entry = this.entries.get(guildId);

        if (entry) {
            try {
                const sample = entry.runtime.position();

                if (sample.itemId) {
                    entry.queue.position(sample.itemId, sample.positionMs);
                }
            } catch {
                /* A clock cannot fail audio. */
            }

            return entry.queue.snapshot();
        }

        return Object.freeze({
            runtimeId: this.runtimeId,
            guildId,
            revision: this.idleRevisions.get(guildId) ?? 0,
            controlVersion: 0,
            currentItemId: null,
            queueVersion: 0,
            pauseRequested: false,
            upcoming: Object.freeze([]),
            history: Object.freeze([]),
            tracks: Object.freeze([]),
            positionMs: 0,
            state: "idle",
            sessionId: null,
            voiceChannelId: null,
            track: null,
            error: null,
            cleanupComplete: null,
        });
    }
    position(guildId: string) {
        const s = this.read(guildId);

        return s
            ? {
                  runtimeId: s.runtimeId,
                  guildId: s.guildId,
                  sessionId: s.sessionId,
                  currentItemId: s.currentItemId,
                  revision: s.revision,
                  positionMs: s.positionMs,
              }
            : undefined;
    }
    visualization(guildId: string) {
        const snapshot = this.read(guildId);

        if (!snapshot?.sessionId || !snapshot.currentItemId) {
            return;
        }

        const entry = this.entries.get(guildId);
        let reading: FeatureReading | undefined;

        try {
            reading = entry?.runtime.visualization?.(
                snapshot.currentItemId,
                snapshot.positionMs,
            );

            if (
                reading?.frame &&
                reading.frame.playbackPositionMs !== snapshot.positionMs
            ) {
                reading = {
                    itemId: snapshot.currentItemId,
                    status: "unavailable",
                    reason: "ANALYSIS_FAILED",
                    frame: null,
                };
            }
        } catch {
            reading = {
                itemId: snapshot.currentItemId,
                status: "unavailable",
                reason: "ANALYSIS_FAILED",
                frame: null,
            };
        }

        const current = entry?.queue.snapshot();

        if (
            !current ||
            current.sessionId !== snapshot.sessionId ||
            current.currentItemId !== snapshot.currentItemId ||
            current.revision !== snapshot.revision
        ) {
            return;
        }

        return visualizationEvent(snapshot, reading);
    }
    private available() {
        return !this.closing && this.options.isReady();
    }
    start(request: StartSessionRequest): StartSessionResult {
        return this.launch(
            request,
            [request.trackReference],
            JSON.stringify([
                "start",
                request.voiceChannelId,
                request.trackReference,
            ]),
            undefined,
            this.entries
                .get(request.guildId)
                ?.queue.snapshot()
                .tracks.filter(
                    (track) => track.trackReference === request.trackReference,
                ),
        );
    }
    startPlaylist(request: StartPlaylistRequest): StartPlaylistResult {
        const references = Object.freeze([...request.trackReferences]);

        return this.launch(
            request,
            references,
            JSON.stringify([
                "startPlaylist",
                request.voiceChannelId,
                request.expectedRuntimeId,
                request.expectedRevision,
                request.batchKey,
                references,
            ]),
            {
                runtimeId: request.expectedRuntimeId,
                revision: request.expectedRevision,
            },
            request.admittedTracks,
        );
    }
    private launch(
        request: Pick<
            StartSessionRequest,
            "guildId" | "actorId" | "voiceChannelId" | "requestId" | "addedBy"
        >,
        references: readonly string[],
        fingerprint: string,
        expected?: { readonly runtimeId: string; readonly revision: number },
        admittedTracks?: readonly SessionTrack[],
    ): StartPlaylistResult {
        if (!this.options.guildIds.includes(request.guildId)) {
            return { status: "rejected", code: "GUILD_UNAVAILABLE" };
        }

        if (!this.available()) {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        const cached = this.commands.read(request);

        if (cached) {
            return cached.fingerprint === fingerprint
                ? (cached.result as StartPlaylistResult)
                : { status: "rejected", code: "REQUEST_CONFLICT" };
        }

        const prior = this.entries.get(request.guildId);
        const previous = prior?.queue.snapshot();
        const revision =
            previous?.revision ?? this.idleRevisions.get(request.guildId) ?? 0;

        if (
            expected &&
            (expected.runtimeId !== this.runtimeId ||
                expected.revision !== revision)
        ) {
            return { status: "rejected", code: "STALE_QUEUE" };
        }

        if (previous?.cleanupComplete === null) {
            return { status: "rejected", code: "PLAYBACK_BUSY" };
        }

        if (previous?.cleanupComplete === false) {
            return { status: "rejected", code: "CLEANUP_INCOMPLETE" };
        }

        const admitted =
            admittedTracks === undefined
                ? []
                : copyTrackCatalog(admittedTracks);

        if (!admitted) {
            return { status: "rejected", code: "TRACK_NOT_ALLOWED" };
        }

        const catalog = new Map(
            this.options.tracks.map((track) => [track.trackReference, track]),
        );

        for (const track of admitted) {
            if (!registerCatalogTrack(catalog, track)) {
                return { status: "rejected", code: "TRACK_NOT_ALLOWED" };
            }
        }

        if (
            !references.length ||
            references.length > upcomingQueueLimit + 1 ||
            references.some((reference) => !catalog.has(reference))
        ) {
            return { status: "rejected", code: "TRACK_NOT_ALLOWED" };
        }

        if (this.commands.full) {
            return { status: "rejected", code: "COMMAND_CAPACITY" };
        }

        const sessionId = this.id(),
            controller = new AbortController();
        const items = references.map((trackReference) =>
            Object.freeze({
                itemId: this.id(),
                trackReference,
                addedBy: queueContributor(
                    request.actorId,
                    request.addedBy?.displayName,
                    request.addedBy?.avatarUrl,
                ),
            }),
        );
        const queue = new PlaybackQueue({
            runtimeId: this.runtimeId,
            guildId: request.guildId,
            voiceChannelId: request.voiceChannelId,
            sessionId,
            revision: revision + 1,
            first: items[0]!,
            upcoming: items.slice(1),
            tracks: [...catalog.values()],
        });
        let runtime: QueueRuntime;

        try {
            runtime = this.options.createRuntime(
                queue,
                controller.signal,
                () => this.publish(request.guildId),
                (signal) => this.waitForUpcoming(queue, signal),
            );
        } catch {
            controller.abort();

            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        const entry: Entry = {
            queue,
            controller,
            runtime,
            task: Promise.resolve(),
        };

        clearTimeout(prior?.expiry);
        this.idleRevisions.delete(request.guildId);
        this.entries.set(request.guildId, entry);
        this.options.log?.metrics.sessionStarted();
        const result: StartPlaylistResult = Object.freeze({
            status: "accepted",
            requestId: request.requestId,
            sessionId,
            revision: queue.snapshot().revision,
            itemIds: Object.freeze(items.map((item) => item.itemId)),
        });

        this.commands.record(request, fingerprint, result);
        const accepted = Object.freeze({
            ...request,
            trackReferences: Object.freeze([...references]),
        });

        const finish = () => {
            const final = queue.snapshot();

            this.options.log?.sessionEnded(
                final.cleanupComplete,
                final.error?.code,
            );
            this.retainHistory(request.guildId, entry);
            this.publish(request.guildId);
        };

        entry.task = Promise.resolve()
            .then(() => {
                if (controller.signal.aborted) {
                    queue.finish(
                        controller.signal.reason instanceof SessionStop
                            ? "stopped"
                            : "failed",
                        true,
                        controller.signal.reason instanceof SessionStop
                            ? null
                            : {
                                  code: "DISCORD_UNAVAILABLE",
                                  message: "Discord runtime unavailable.",
                              },
                    );

                    return;
                }

                return runtime.requestQueue(accepted);
            })
            .then(
                () => {
                    finish();

                    if (queue.snapshot().cleanupComplete === false) {
                        this.observeCleanup(request.guildId, entry);
                    }
                },
                (cause: unknown) => {
                    if (cause instanceof SessionStop) {
                        queue.finish("stopped", true);
                    } else {
                        queue.finish("failed", false, {
                            code: "PLAYBACK_FAILED",
                            message: "Queue execution failed.",
                        });
                    }

                    finish();
                },
            );
        this.publish(request.guildId);

        return result;
    }
    private retainHistory(guildId: string, entry: Entry) {
        if (
            this.closing ||
            this.entries.get(guildId) !== entry ||
            entry.queue.snapshot().cleanupComplete !== true
        ) {
            return;
        }

        if (entry.removed) {
            this.entries.delete(guildId);

            return;
        }

        entry.expiry = setTimeout(() => {
            if (this.entries.get(guildId) !== entry) {
                return;
            }

            // SSE clients ignore older revisions, including the initial idle snapshot.
            this.idleRevisions.set(
                guildId,
                entry.queue.snapshot().revision + 1,
            );
            this.entries.delete(guildId);
            this.publish(guildId);
        }, historyLifetimeMs).unref();
    }
    private observeCleanup(guildId: string, entry: Entry) {
        void entry.runtime.cleanupConfirmation?.then(
            (confirmed) => {
                if (
                    confirmed &&
                    !this.closing &&
                    this.entries.get(guildId) === entry &&
                    entry.queue.confirmCleanup()
                ) {
                    this.options.log?.emit("session.cleanup_recovered");
                    this.retainHistory(guildId, entry);
                    this.publish(guildId);
                }
            },
            () => {
                // A rejected confirmation leaves this server blocked.
            },
        );
    }
    setPaused(request: PauseSessionRequest): PauseSessionResult {
        const entry = this.entries.get(request.guildId);

        if (!entry || entry.queue.snapshot().sessionId !== request.sessionId) {
            return { status: "rejected", code: "STALE_SESSION" };
        }

        if (!this.available()) {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        if (entry.queue.snapshot().cleanupComplete === false) {
            return { status: "rejected", code: "CLEANUP_INCOMPLETE" };
        }

        const result = entry.runtime.setPaused({
            ...request,
            currentItemId:
                request.currentItemId ?? entry.queue.snapshot().currentItemId,
        });

        if (result.status === "applied") {
            this.publish(request.guildId);
        }

        return result;
    }
    mutateQueue(request: QueueCommandRequest): QueueCommandResult {
        const entry = this.entries.get(request.guildId);

        if (!entry || entry.queue.snapshot().sessionId !== request.sessionId) {
            return { status: "rejected", code: "STALE_SESSION" };
        }

        if (!this.available()) {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        if (entry.queue.snapshot().cleanupComplete === false) {
            return { status: "rejected", code: "CLEANUP_INCOMPLETE" };
        }

        const cached = this.commands.read(request);
        const parameters =
            request.action === "add"
                ? [request.trackReference]
                : request.action === "addMany"
                  ? [request.batchKey, ...request.trackReferences]
                  : request.action === "remove"
                    ? [request.itemId]
                    : request.action === "activate"
                      ? [
                            request.itemId,
                            request.currentItemId,
                            request.expectedControlVersion,
                        ]
                      : request.action === "move"
                        ? [request.itemId, request.beforeItemId]
                        : [
                              request.currentItemId,
                              request.expectedControlVersion,
                          ];
        const fingerprint = JSON.stringify([
            request.action,
            request.sessionId,
            request.expectedQueueVersion,
            ...parameters,
        ]);

        if (cached) {
            return cached.fingerprint === fingerprint
                ? (cached.result as QueueCommandResult)
                : { status: "rejected", code: "REQUEST_CONFLICT" };
        }

        if (this.commands.full) {
            return { status: "rejected", code: "COMMAND_CAPACITY" };
        }

        let mutation: QueueMutation;
        let itemId: string | undefined;
        let itemIds: readonly string[] | undefined;

        switch (request.action) {
            case "addMany": {
                const items = request.trackReferences.map((trackReference) => ({
                    itemId: this.id(),
                    trackReference,
                    addedBy: queueContributor(
                        request.actorId,
                        request.addedBy?.displayName,
                        request.addedBy?.avatarUrl,
                    ),
                }));

                mutation = entry.queue.addMany(
                    items,
                    request.expectedQueueVersion,
                    request.admittedTracks,
                );
                itemIds = Object.freeze(items.map((item) => item.itemId));
                break;
            }
            case "add":
                itemId = this.id();
                mutation = entry.queue.add(
                    request.trackReference,
                    itemId,
                    request.expectedQueueVersion,
                    queueContributor(
                        request.actorId,
                        request.addedBy?.displayName,
                        request.addedBy?.avatarUrl,
                    ),
                );
                break;
            case "remove":
                mutation = entry.queue.remove(
                    request.itemId,
                    request.expectedQueueVersion,
                );
                break;
            case "move":
                mutation = entry.queue.move(
                    request.itemId,
                    request.beforeItemId,
                    request.expectedQueueVersion,
                );
                break;
            default:
                mutation = entry.runtime.transition(
                    request.action,
                    request,
                    this.id(),
                    this.id(),
                    request.action === "activate" ? request.itemId : undefined,
                );
        }

        if (mutation.status === "rejected") {
            return mutation;
        }

        const receipt: QueueReceipt = Object.freeze({
            requestId: request.requestId,
            sessionId: request.sessionId,
            revision: mutation.snapshot.revision,
            ...(itemId ? { itemId } : {}),
            ...(itemIds ? { itemIds } : {}),
        });
        const result: QueueCommandResult = Object.freeze({
            status: "applied",
            receipt,
        });

        this.commands.record(request, fingerprint, result);

        if (mutation.status === "applied") {
            this.publish(request.guildId);
        }

        return result;
    }
    stop(guildId: string, sessionId: string): StopSessionResult {
        const entry = this.entries.get(guildId);

        if (!entry || entry.queue.snapshot().sessionId !== sessionId) {
            return { status: "rejected", code: "STALE_SESSION" };
        }

        const current = entry.queue.snapshot();

        if (current.cleanupComplete === false) {
            return { status: "rejected", code: "CLEANUP_INCOMPLETE" };
        }

        if (current.cleanupComplete === true) {
            return { status: "terminal", snapshot: current };
        }

        entry.queue.stopping(true);
        entry.controller.abort(new SessionStop());
        this.publish(guildId);

        return { status: "accepted", snapshot: entry.queue.snapshot() };
    }
    cancel(guildId: string, cause: unknown) {
        const entry = this.entries.get(guildId);

        if (entry?.queue.snapshot().cleanupComplete === null) {
            entry.queue.stopping(false);
            entry.controller.abort(cause);
            this.publish(guildId);
        }
    }
    busy(guildId: string) {
        const entry = this.entries.get(guildId);

        return Boolean(
            entry && entry.queue.snapshot().cleanupComplete !== true,
        );
    }
    removeGuild(guildId: string, cause: unknown) {
        this.idleRevisions.delete(guildId);
        this.commands.clear(guildId);
        const entry = this.entries.get(guildId);

        if (entry) {
            clearTimeout(entry.expiry);
            entry.removed = true;
            this.cancel(guildId, cause);
            this.retainHistory(guildId, entry);
        }
    }
    cancelAll(cause: unknown) {
        for (const guildId of this.options.guildIds) {
            this.cancel(guildId, cause);
        }
    }
    close(timeoutMs = 45_000): Promise<boolean> {
        this.closeResult ??= this.closeOnce(timeoutMs);

        return this.closeResult;
    }
    private async closeOnce(timeoutMs: number) {
        this.closing = true;
        this.retained.clear();
        this.commands.clear();
        this.idleRevisions.clear();

        for (const entry of this.entries.values()) {
            clearTimeout(entry.expiry);
        }

        this.cancelAll(new SessionStop());
        let timer: ReturnType<typeof setTimeout> | undefined;
        const settled = await Promise.race([
            Promise.all([...this.entries.values()].map((x) => x.task)).then(
                () => true,
            ),
            new Promise<boolean>((resolve) => {
                timer = setTimeout(() => resolve(false), timeoutMs);
            }),
        ]);

        clearTimeout(timer);

        if (!settled) {
            for (const entry of this.entries.values()) {
                if (entry.queue.snapshot().cleanupComplete === null) {
                    entry.queue.finish("failed", false, {
                        code: "DISCORD_UNAVAILABLE",
                        message: "Queue shutdown was not confirmed.",
                    });
                }
            }
        }

        this.listeners.clear();

        return (
            settled &&
            [...this.entries.values()].every(
                (x) => x.queue.snapshot().cleanupComplete !== false,
            )
        );
    }
}
