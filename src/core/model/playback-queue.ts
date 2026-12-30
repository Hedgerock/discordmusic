import { acceptsQueueItems } from "@discordmusic/core/model/playback-session.js";
import {
    copyTrackCatalog,
    registerCatalogTrack,
} from "@discordmusic/core/model/track-catalog.js";
import { queueContributor } from "@discordmusic/core/model/queue-contributor.js";
import type {
    PlaybackSession,
    QueueContributor,
    QueueItem,
    SessionError,
    SessionRejectionCode,
    SessionState,
    SessionTrack,
} from "@discordmusic/core/model/playback-session.js";
import { upcomingQueueLimit } from "@discordmusic/core/model/queue-limits.js";

export type QueueState = Exclude<SessionState, "idle"> | "transitioning";
export type {
    QueueItem,
    QueueHistory,
} from "@discordmusic/core/model/playback-session.js";
export interface QueueError {
    readonly code: SessionError["code"];
    readonly message: string;
}
export interface QueueSnapshot extends PlaybackSession {
    readonly sessionId: string;
    readonly voiceChannelId: string;
    readonly currentItemId: string;
    readonly track: SessionTrack;
    readonly state: QueueState;
}
export type QueueRejectionCode =
    | SessionRejectionCode
    | "STALE_QUEUE"
    | "STALE_ITEM"
    | "QUEUE_FULL"
    | "NO_NEXT_TRACK"
    | "NO_PREVIOUS_TRACK";
export type QueueMutation =
    | {
          readonly status: "applied" | "unchanged";
          readonly snapshot: QueueSnapshot;
      }
    | { readonly status: "rejected"; readonly code: QueueRejectionCode };
export interface QueueTransition {
    readonly currentItemId: string;
    readonly expectedQueueVersion: number;
    readonly expectedControlVersion: number;
}
const rejected = (code: QueueRejectionCode): QueueMutation => ({
    status: "rejected",
    code,
});
const validId = (value: string): boolean =>
    typeof value === "string" && value.trim().length > 0 && value.length <= 128;
const copyItem = (item: QueueItem): QueueItem =>
    Object.freeze({
        itemId: item.itemId,
        trackReference: item.trackReference,
        ...(item.addedBy
            ? {
                  addedBy: queueContributor(
                      item.addedBy.userId,
                      item.addedBy.displayName,
                      item.addedBy.avatarUrl,
                  ),
              }
            : {}),
    });

/** Pure state transitions. Callers own authentication, fresh IDs and audio resources. */
export class PlaybackQueue {
    private awaitingItem: string | undefined;
    private value: QueueSnapshot;
    private catalog: Map<string, SessionTrack>;
    private readonly permanent: ReadonlySet<string>;
    private lastPause: { version: number; paused: boolean } | undefined;
    constructor(input: {
        revision?: number;
        runtimeId: string;
        guildId: string;
        sessionId: string;
        voiceChannelId: string;
        first: QueueItem;
        upcoming?: readonly QueueItem[];
        tracks: readonly SessionTrack[];
    }) {
        const tracks = copyTrackCatalog(input.tracks);

        if (!tracks) {
            throw new Error("Invalid queue catalog.");
        }

        this.catalog = new Map(
            tracks.map((track) => [track.trackReference, track]),
        );
        this.permanent = new Set(this.catalog.keys());
        const track = this.catalog.get(input.first.trackReference);

        if (
            !track ||
            ![
                input.runtimeId,
                input.guildId,
                input.sessionId,
                input.voiceChannelId,
                input.first.itemId,
            ].every(validId)
        ) {
            throw new Error("Invalid initial queue.");
        }

        const upcoming = input.upcoming ?? [];
        const items = [input.first, ...upcoming];

        if (
            upcoming.length > upcomingQueueLimit ||
            items.some(
                (item) =>
                    !validId(item.itemId) ||
                    !this.catalog.has(item.trackReference),
            ) ||
            new Set(items.map((item) => item.itemId)).size !== items.length
        ) {
            throw new Error("Invalid initial queue items.");
        }

        const references = new Set(items.map((item) => item.trackReference));

        this.value = Object.freeze({
            runtimeId: input.runtimeId,
            guildId: input.guildId,
            sessionId: input.sessionId,
            voiceChannelId: input.voiceChannelId,
            revision: input.revision ?? 1,
            queueVersion: 1,
            controlVersion: 0,
            state: "starting",
            currentItemId: input.first.itemId,
            ...(input.first.addedBy
                ? { currentAddedBy: copyItem(input.first).addedBy }
                : {}),
            pauseRequested: false,
            track,
            positionMs: 0,
            upcoming: Object.freeze(upcoming.map(copyItem)),
            history: Object.freeze([]),
            tracks: Object.freeze(
                [...references].map((reference) =>
                    this.catalog.get(reference)!,
                ),
            ),
            error: null,
            cleanupComplete: null,
        });
    }
    snapshot(): QueueSnapshot {
        return this.value;
    }
    private active() {
        return acceptsQueueItems(this.value.state);
    }
    private update(
        change: Partial<QueueSnapshot>,
        queueChanged = false,
        controlChanged = false,
    ): QueueMutation {
        const next = {
            ...this.value,
            ...change,
            revision: this.value.revision + 1,
            queueVersion: this.value.queueVersion + Number(queueChanged),
            controlVersion: this.value.controlVersion + Number(controlChanged),
        };
        const references = new Set([
            next.track.trackReference,
            ...next.upcoming.map((x) => x.trackReference),
            ...next.history.map((x) => x.trackReference),
        ]);

        next.tracks = Object.freeze(
            [...references].map((reference) => this.catalog.get(reference)!),
        );

        for (const reference of this.catalog.keys()) {
            if (!references.has(reference) && !this.permanent.has(reference)) {
                this.catalog.delete(reference);
            }
        }

        this.value = Object.freeze(next);

        return { status: "applied", snapshot: this.value };
    }
    private queueCheck(version: number): QueueMutation | undefined {
        if (!this.active()) {
            return rejected("PLAYBACK_NOT_READY");
        }

        if (!Number.isSafeInteger(version) || version < 0) {
            return rejected("INVALID_REQUEST");
        }

        if (version !== this.value.queueVersion) {
            return rejected("STALE_QUEUE");
        }

        return undefined;
    }
    private fresh(itemId: string) {
        return (
            validId(itemId) &&
            itemId !== this.value.currentItemId &&
            ![...this.value.upcoming, ...this.value.history].some(
                (x) => x.itemId === itemId,
            )
        );
    }
    add(
        trackReference: string,
        itemId: string,
        version: number,
        addedBy?: QueueContributor,
    ): QueueMutation {
        return this.addMany(
            [{ itemId, trackReference, ...(addedBy ? { addedBy } : {}) }],
            version,
        );
    }
    addMany(
        items: readonly QueueItem[],
        version: number,
        admittedTracks?: readonly SessionTrack[],
    ): QueueMutation {
        const denied = this.queueCheck(version);

        if (denied) {
            return denied;
        }

        if (
            !Array.isArray(items) ||
            !items.length ||
            items.length > upcomingQueueLimit
        ) {
            return rejected("INVALID_REQUEST");
        }

        if (items.some((item) => !item || typeof item !== "object")) {
            return rejected("INVALID_REQUEST");
        }

        const admitted =
            admittedTracks === undefined
                ? undefined
                : copyTrackCatalog(admittedTracks);

        if (
            admittedTracks !== undefined &&
            (!admitted ||
                items.some(
                    (item) =>
                        !admitted.some(
                            (track) =>
                                track.trackReference === item.trackReference,
                        ),
                ))
        ) {
            return rejected("TRACK_NOT_ALLOWED");
        }

        const catalog = new Map(this.catalog);

        for (const track of admitted ?? []) {
            if (!registerCatalogTrack(catalog, track)) {
                return rejected("TRACK_NOT_ALLOWED");
            }
        }

        if (items.some((item) => !catalog.has(item.trackReference))) {
            return rejected("TRACK_NOT_ALLOWED");
        }

        if (
            items.some((item) => !this.fresh(item.itemId)) ||
            new Set(items.map((item) => item.itemId)).size !== items.length
        ) {
            return rejected("INVALID_REQUEST");
        }

        if (this.value.upcoming.length + items.length > upcomingQueueLimit) {
            return rejected("QUEUE_FULL");
        }

        this.catalog = catalog;

        if (this.value.state === "waiting") {
            return this.switchTo(
                copyItem(items[0]!),
                "completed",
                Object.freeze(items.slice(1).map(copyItem)),
            );
        }

        return this.update(
            {
                upcoming: Object.freeze([
                    ...this.value.upcoming,
                    ...items.map(copyItem),
                ]),
            },
            true,
        );
    }
    remove(itemId: string, version: number): QueueMutation {
        const denied = this.queueCheck(version);

        if (denied) {
            return denied;
        }

        if (!this.value.upcoming.some((x) => x.itemId === itemId)) {
            return rejected("STALE_QUEUE");
        }

        return this.update(
            {
                upcoming: Object.freeze(
                    this.value.upcoming.filter((x) => x.itemId !== itemId),
                ),
            },
            true,
        );
    }
    move(
        itemId: string,
        beforeItemId: string | null,
        version: number,
    ): QueueMutation {
        const denied = this.queueCheck(version);

        if (denied) {
            return denied;
        }

        if (itemId === beforeItemId) {
            return rejected("INVALID_REQUEST");
        }

        const item = this.value.upcoming.find((x) => x.itemId === itemId);

        if (
            !item ||
            (beforeItemId !== null &&
                !this.value.upcoming.some((x) => x.itemId === beforeItemId))
        ) {
            return rejected("STALE_QUEUE");
        }

        const next = this.value.upcoming.filter((x) => x.itemId !== itemId);

        next.splice(
            beforeItemId === null
                ? next.length
                : next.findIndex((x) => x.itemId === beforeItemId),
            0,
            item,
        );

        if (next.every((x, i) => x.itemId === this.value.upcoming[i]?.itemId)) {
            return { status: "unchanged", snapshot: this.value };
        }

        return this.update({ upcoming: Object.freeze(next) }, true);
    }
    private transitionCheck(
        request: QueueTransition,
        allowReplay = false,
    ): QueueMutation | undefined {
        const denied = this.queueCheck(request.expectedQueueVersion);

        if (denied) {
            return denied;
        }

        if (
            !Number.isSafeInteger(request.expectedControlVersion) ||
            request.expectedControlVersion < 0
        ) {
            return rejected("INVALID_REQUEST");
        }

        if (this.value.currentItemId !== request.currentItemId) {
            return rejected("STALE_ITEM");
        }

        if (this.value.controlVersion !== request.expectedControlVersion) {
            return rejected("STALE_CONTROL");
        }

        if (
            !["playing", "paused"].includes(this.value.state) &&
            !(allowReplay && this.value.state === "waiting")
        ) {
            return rejected("PLAYBACK_NOT_READY");
        }

        return undefined;
    }
    next(request: QueueTransition): QueueMutation {
        const denied = this.transitionCheck(request);

        if (denied) {
            return denied;
        }

        if (!this.value.upcoming.length) {
            return rejected("NO_NEXT_TRACK");
        }

        return this.advance("skipped");
    }
    activate(
        request: QueueTransition & { readonly itemId: string },
        replayItemId?: string,
    ): QueueMutation {
        const denied = this.transitionCheck(request, true);

        if (denied) {
            return denied;
        }

        if (!validId(request.itemId)) {
            return rejected("INVALID_REQUEST");
        }

        const index = this.value.upcoming.findIndex(
            (item) => item.itemId === request.itemId,
        );

        if (index >= 0) {
            return this.advance("skipped", index);
        }

        const waiting = this.value.state === "waiting";
        const played =
            waiting && request.itemId === this.value.currentItemId
                ? this.currentItem()
                : this.value.history.find(
                      (item) =>
                          item.itemId === request.itemId &&
                          item.outcome === "completed",
                  );

        if (!played) {
            return rejected("STALE_ITEM");
        }

        if (!replayItemId || !this.fresh(replayItemId)) {
            return rejected("INVALID_REQUEST");
        }

        return this.switchTo(
            copyItem({ ...played, itemId: replayItemId }),
            waiting ? "completed" : "skipped",
            this.value.upcoming,
        );
    }
    previous(
        request: QueueTransition,
        currentItemId: string,
        returnedItemId: string,
    ): QueueMutation {
        const denied = this.transitionCheck(request);

        if (denied) {
            return denied;
        }

        const previousIndex = this.value.history.findLastIndex(
            (item) => item.outcome !== "unavailable",
        );
        const previous = this.value.history[previousIndex];

        if (!previous) {
            return rejected("NO_PREVIOUS_TRACK");
        }

        if (this.value.upcoming.length >= upcomingQueueLimit) {
            return rejected("QUEUE_FULL");
        }

        if (
            !this.fresh(currentItemId) ||
            !this.fresh(returnedItemId) ||
            currentItemId === returnedItemId
        ) {
            return rejected("INVALID_REQUEST");
        }

        this.lastPause = undefined;

        return this.update(
            {
                currentItemId,
                currentAddedBy: previous.addedBy,
                track: this.catalog.get(previous.trackReference)!,
                positionMs: 0,
                state: "transitioning",
                pauseRequested: false,
                upcoming: Object.freeze([
                    Object.freeze({
                        itemId: returnedItemId,
                        trackReference: this.value.track.trackReference,
                        ...(this.value.currentAddedBy
                            ? { addedBy: this.value.currentAddedBy }
                            : {}),
                    }),
                    ...this.value.upcoming,
                ]),
                history: Object.freeze(
                    this.value.history.filter(
                        (_, index) => index !== previousIndex,
                    ),
                ),
            },
            true,
            true,
        );
    }
    private advance(
        outcome: "completed" | "skipped" | "unavailable",
        index = 0,
    ): QueueMutation {
        return this.switchTo(
            this.value.upcoming[index]!,
            outcome,
            Object.freeze(
                this.value.upcoming.filter((_, position) => position !== index),
            ),
        );
    }
    private currentItem(): QueueItem {
        return {
            itemId: this.value.currentItemId,
            trackReference: this.value.track.trackReference,
            ...(this.value.currentAddedBy
                ? { addedBy: this.value.currentAddedBy }
                : {}),
        };
    }

    private switchTo(
        next: QueueItem,
        outcome: "completed" | "skipped" | "unavailable",
        upcoming: readonly QueueItem[],
    ): QueueMutation {
        this.lastPause = undefined;
        const previous = Object.freeze({
            ...this.currentItem(),
            outcome,
            positionMs: this.value.positionMs,
        });

        return this.update(
            {
                currentItemId: next.itemId,
                waitingUntil: undefined,
                currentAddedBy: next.addedBy,
                track: this.catalog.get(next.trackReference)!,
                positionMs: 0,
                state: "transitioning",
                pauseRequested:
                    outcome !== "skipped" && this.value.pauseRequested,
                upcoming,
                history: Object.freeze(
                    [...this.value.history, previous].slice(-20),
                ),
            },
            true,
            true,
        );
    }
    unavailable(itemId: string, continueQueue = true): boolean {
        if (
            itemId !== this.value.currentItemId ||
            !["starting", "transitioning"].includes(this.value.state)
        ) {
            return false;
        }

        if (continueQueue && this.value.upcoming.length) {
            this.advance("unavailable");
        } else {
            this.update({ state: "stopping" });
        }

        return true;
    }
    awaitingItems(itemId: string): boolean {
        if (
            itemId !== this.value.currentItemId ||
            !["playing", "paused"].includes(this.value.state)
        ) {
            return false;
        }

        this.awaitingItem = itemId;
        this.update({
            state: "transitioning",
            positionMs: Math.floor(this.value.track.durationSeconds * 1000),
        });

        return true;
    }
    private canComplete(itemId: string): boolean {
        return (
            itemId === this.value.currentItemId &&
            (["playing", "paused"].includes(this.value.state) ||
                (this.value.state === "transitioning" &&
                    this.awaitingItem === itemId))
        );
    }

    waitForTrack(itemId: string, waitingUntil: number): boolean {
        if (!this.canComplete(itemId) || this.value.upcoming.length) {
            return false;
        }

        this.awaitingItem = undefined;
        this.lastPause = undefined;
        this.update(
            {
                state: "waiting",
                waitingUntil,
                pauseRequested: false,
                positionMs: Math.floor(this.value.track.durationSeconds * 1000),
            },
            false,
            true,
        );

        return true;
    }

    complete(itemId: string): boolean {
        if (!this.canComplete(itemId)) {
            return false;
        }

        this.awaitingItem = undefined;
        this.value = Object.freeze({
            ...this.value,
            positionMs: Math.floor(this.value.track.durationSeconds * 1000),
        });

        if (this.value.upcoming.length) {
            this.advance("completed");
        } else {
            this.update({ state: "stopping" });
        }

        return true;
    }
    playing(itemId: string): boolean {
        if (
            itemId !== this.value.currentItemId ||
            !["starting", "transitioning"].includes(this.value.state) ||
            this.value.pauseRequested
        ) {
            return false;
        }

        this.update({ state: "playing" });

        return true;
    }
    prepared(itemId: string): boolean {
        if (
            itemId !== this.value.currentItemId ||
            !["starting", "transitioning"].includes(this.value.state)
        ) {
            return false;
        }

        if (this.value.pauseRequested) {
            this.update({ state: "paused" });
        }

        return true;
    }
    pauseCheck(
        itemId: string,
        version: number,
        paused: boolean,
    ): QueueMutation | undefined {
        if (itemId !== this.value.currentItemId) {
            return rejected("STALE_ITEM");
        }

        if (
            !Number.isSafeInteger(version) ||
            version < 0 ||
            typeof paused !== "boolean"
        ) {
            return rejected("INVALID_REQUEST");
        }

        if (!["playing", "paused"].includes(this.value.state)) {
            return rejected("PLAYBACK_NOT_READY");
        }

        if (version !== this.value.controlVersion) {
            if (
                this.lastPause?.version === version &&
                this.lastPause.paused === paused &&
                this.value.pauseRequested === paused
            ) {
                return { status: "unchanged", snapshot: this.value };
            }

            return rejected("STALE_CONTROL");
        }

        if (this.value.pauseRequested === paused) {
            return { status: "unchanged", snapshot: this.value };
        }

        return undefined;
    }
    setPaused(itemId: string, version: number, paused: boolean): QueueMutation {
        const denied = this.pauseCheck(itemId, version, paused);

        if (denied) {
            return denied;
        }

        this.lastPause = { version, paused };

        return this.update(
            { pauseRequested: paused, state: paused ? "paused" : "playing" },
            false,
            true,
        );
    }
    buffering(itemId: string): void {
        if (
            this.value.currentItemId === itemId &&
            this.value.state === "playing" &&
            !this.value.pauseRequested
        ) {
            this.update({ state: "transitioning" });
        }
    }
    position(itemId: string, positionMs: number): boolean {
        if (
            itemId !== this.value.currentItemId ||
            this.value.pauseRequested ||
            !["starting", "transitioning", "playing"].includes(
                this.value.state,
            ) ||
            !Number.isFinite(positionMs) ||
            positionMs < 0
        ) {
            return false;
        }

        const next = Math.max(
            this.value.positionMs,
            Math.min(
                Math.floor(this.value.track.durationSeconds * 1000),
                Math.floor(positionMs),
            ),
        );

        if (next !== this.value.positionMs) {
            this.value = Object.freeze({ ...this.value, positionMs: next });
        }

        return true;
    }
    stopping(clearUpcoming: boolean): void {
        if (!this.active()) {
            return;
        }

        this.update(
            {
                state: "stopping",
                waitingUntil: undefined,
                upcoming: clearUpcoming
                    ? Object.freeze([])
                    : this.value.upcoming,
            },
            clearUpcoming && this.value.upcoming.length > 0,
        );
    }
    confirmCleanup(): boolean {
        if (
            this.value.state !== "failed" ||
            this.value.cleanupComplete !== false
        ) {
            return false;
        }

        this.update({ cleanupComplete: true });

        return true;
    }
    finish(
        state: "completed" | "stopped" | "failed",
        cleanupComplete: boolean,
        error: QueueError | null = null,
    ): void {
        if (this.value.cleanupComplete !== null) {
            return;
        }

        this.update(
            {
                state: !cleanupComplete ? "failed" : state,
                waitingUntil: undefined,
                cleanupComplete,
                pauseRequested: false,
                error: error
                    ? Object.freeze({ ...error })
                    : !cleanupComplete
                      ? Object.freeze({
                            code: "CLEANUP_INCOMPLETE",
                            message: "Queue cleanup could not be confirmed.",
                        })
                      : state === "failed"
                        ? Object.freeze({
                              code: "PLAYBACK_FAILED",
                              message: "Queue playback failed.",
                          })
                        : null,
            },
            false,
            this.value.pauseRequested,
        );
    }
}
