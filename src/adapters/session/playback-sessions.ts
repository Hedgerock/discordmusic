import { randomUUID } from "node:crypto";

import type { PlaybackSessionsPort } from "@discordmusic/core/port/playback-sessions-port.js";
import type {
    PauseSessionRequest,
    PauseSessionResult,
    PlaybackPosition,
    PlaybackSession,
    SessionError,
    SessionTrack,
    StartSessionRequest,
    StartSessionResult,
    StopSessionResult,
} from "@discordmusic/core/model/playback-session.js";

export class SessionStop extends Error {
    constructor() {
        super("Session stopped by request.");
    }
}
export class SessionUnavailable extends Error {
    constructor(options?: ErrorOptions) {
        super("Discord runtime unavailable.", options);
    }
}
export interface SessionOutcome {
    readonly outcome: "completed" | "stopped" | "failed";
    readonly cleanupComplete: boolean;
    readonly error?: SessionError;
    readonly cause?: unknown;
}
export interface SessionPlayerControl {
    pause(): boolean;
    resume(): boolean;
    positionMs(): number;
}
export type SessionRunner = (
    request: StartSessionRequest,
    signal: AbortSignal,
    state: (value: "playing" | "stopping") => void,
    attach?: (control: SessionPlayerControl) => void,
) => Promise<SessionOutcome>;
interface Entry {
    snapshot: PlaybackSession;
    controller: AbortController;
    task: Promise<void>;
    finalized: boolean;
    control?: SessionPlayerControl;
    position: number;
    lastControl?: { version: number; paused: boolean };
    cause?: unknown;
}
interface CachedCommand {
    readonly request: StartSessionRequest;
    readonly result: StartSessionResult;
    readonly expires: number;
}
export interface SessionsOptions {
    readonly guildIds: readonly string[];
    readonly tracks: readonly SessionTrack[];
    readonly run: SessionRunner;
    readonly isReady: () => boolean;
    readonly now?: () => number;
    readonly createId?: () => string;
    readonly commandCapacity?: number;
}
const genericFailure: SessionError = Object.freeze({
    code: "PLAYBACK_FAILED",
    message: "Playback failed.",
});
const cleanupFailure: SessionError = Object.freeze({
    code: "CLEANUP_INCOMPLETE",
    message: "Session cleanup could not be confirmed.",
});
const unavailableError: SessionError = Object.freeze({
    code: "DISCORD_UNAVAILABLE",
    message: "Discord runtime is unavailable.",
});
const active = (entry: Entry) => !entry.finalized;

export class PlaybackSessions implements PlaybackSessionsPort {
    private readonly runtimeId: string;
    private readonly entries = new Map<string, Entry>();
    private readonly guilds: ReadonlySet<string>;
    private readonly tracks: ReadonlyMap<string, SessionTrack>;
    private readonly commands = new Map<string, CachedCommand>();
    private closing = false;
    private readonly listeners = new Map<string, Set<() => void>>();
    subscribe(guildId: string, changed: () => void): () => void {
        if (!this.guilds.has(guildId) || this.closing) {
            return () => {};
        }

        const listeners = this.listeners.get(guildId) ?? new Set<() => void>();

        listeners.add(changed);
        this.listeners.set(guildId, listeners);

        return () => {
            listeners.delete(changed);

            if (!listeners.size) {
                this.listeners.delete(guildId);
            }
        };
    }
    private publish(guildId: string): void {
        for (const listener of this.listeners.get(guildId) ?? []) {
            try {
                listener();
            } catch {
                /* A detached observer cannot fail a music session. */
            }
        }
    }
    private closeResult?: Promise<boolean>;
    constructor(private readonly options: SessionsOptions) {
        this.runtimeId = this.id();
        this.guilds = new Set(options.guildIds);
        this.tracks = new Map(
            options.tracks.map((track) => [
                track.trackReference,
                Object.freeze({ ...track }),
            ]),
        );
    }
    private id() {
        return (this.options.createId ?? randomUUID)();
    }
    read(guildId: string): PlaybackSession | undefined {
        if (!this.guilds.has(guildId)) {
            return undefined;
        }

        const entry = this.entries.get(guildId);

        if (entry) {
            const positionMs = this.sample(entry);

            return positionMs === entry.snapshot.positionMs
                ? entry.snapshot
                : Object.freeze({ ...entry.snapshot, positionMs });
        }

        return Object.freeze({
            runtimeId: this.runtimeId,
            guildId,
            revision: 0,
            controlVersion: 0,
            positionMs: 0,
            currentItemId: null,
            queueVersion: 0,
            pauseRequested: false,
            upcoming: Object.freeze([]),
            history: Object.freeze([]),
            tracks: Object.freeze([]),
            state: "idle",
            sessionId: null,
            voiceChannelId: null,
            track: null,
            error: null,
            cleanupComplete: null,
        });
    }
    private sample(entry: Entry): number {
        if (!entry.finalized && entry.snapshot.state !== "paused") {
            try {
                const value = entry.control?.positionMs();

                if (
                    typeof value === "number" &&
                    Number.isFinite(value) &&
                    value >= 0
                ) {
                    entry.position = Math.max(
                        entry.position,
                        Math.min(
                            entry.snapshot.track!.durationSeconds * 1000,
                            Math.floor(value),
                        ),
                    );
                }
            } catch {
                /* A clock sample cannot fail the music task. */
            }
        }

        return entry.position;
    }
    position(guildId: string): PlaybackPosition | undefined {
        const snapshot = this.read(guildId);

        if (!snapshot) {
            return;
        }

        return Object.freeze({
            runtimeId: snapshot.runtimeId,
            guildId,
            revision: snapshot.revision,
            sessionId: snapshot.sessionId,
            currentItemId: snapshot.currentItemId,
            positionMs: snapshot.positionMs,
        });
    }
    start(request: StartSessionRequest): StartSessionResult {
        if (!this.guilds.has(request.guildId)) {
            return { status: "rejected", code: "GUILD_UNAVAILABLE" };
        }

        if (this.closing || !this.options.isReady()) {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        const now = (this.options.now ?? Date.now)();

        for (const [key, value] of this.commands) {
            if (value.expires <= now) {
                this.commands.delete(key);
            }
        }

        const key = JSON.stringify([
            request.guildId,
            request.actorId,
            request.requestId,
        ]);
        const cached = this.commands.get(key);

        if (cached) {
            return cached.request.voiceChannelId === request.voiceChannelId &&
                cached.request.trackReference === request.trackReference
                ? cached.result
                : { status: "rejected", code: "REQUEST_CONFLICT" };
        }

        const previous = this.entries.get(request.guildId);

        if (previous && active(previous)) {
            return { status: "rejected", code: "PLAYBACK_BUSY" };
        }

        if (previous?.snapshot.cleanupComplete === false) {
            return { status: "rejected", code: "CLEANUP_INCOMPLETE" };
        }

        const track = this.tracks.get(request.trackReference);

        if (!track) {
            return { status: "rejected", code: "TRACK_NOT_ALLOWED" };
        }

        if (this.commands.size >= (this.options.commandCapacity ?? 1000)) {
            return { status: "rejected", code: "COMMAND_CAPACITY" };
        }

        const sessionId = this.id();
        const result: StartSessionResult = Object.freeze({
            status: "accepted",
            requestId: request.requestId,
            sessionId,
        });
        const entry: Entry = {
            snapshot: Object.freeze({
                runtimeId: this.runtimeId,
                guildId: request.guildId,
                revision: (previous?.snapshot.revision ?? 0) + 1,
                controlVersion: 0,
                positionMs: 0,
                currentItemId: sessionId,
                queueVersion: 1,
                pauseRequested: false,
                upcoming: Object.freeze([]),
                history: Object.freeze([]),
                tracks: Object.freeze([track]),
                state: "starting",
                sessionId,
                voiceChannelId: request.voiceChannelId,
                track,
                error: null,
                cleanupComplete: null,
            }),
            controller: new AbortController(),
            task: Promise.resolve(),
            finalized: false,
            position: 0,
        };

        // No await between admission, reservation and task registration.
        this.entries.set(request.guildId, entry);
        const acceptedRequest = Object.freeze({ ...request });

        this.commands.set(key, {
            request: acceptedRequest,
            result,
            expires: now + 600_000,
        });
        entry.task = Promise.resolve()
            .then(() =>
                this.options.run(
                    acceptedRequest,
                    entry.controller.signal,
                    (state) => {
                        if (
                            entry.finalized ||
                            this.entries.get(request.guildId) !== entry
                        ) {
                            return;
                        }

                        if (
                            state === "playing" &&
                            entry.snapshot.state !== "starting"
                        ) {
                            return;
                        }

                        this.change(entry, { state });
                    },
                    (control) => {
                        if (
                            !entry.finalized &&
                            this.entries.get(request.guildId) === entry
                        ) {
                            entry.control = control;
                        }
                    },
                ),
            )
            .then(
                (outcome) => this.finish(entry, outcome),
                (cause: unknown) =>
                    this.finish(entry, {
                        outcome: "failed",
                        cleanupComplete: false,
                        error: genericFailure,
                        cause,
                    }),
            );
        this.publish(request.guildId);

        return result;
    }
    private change(entry: Entry, change: Partial<PlaybackSession>) {
        entry.snapshot = Object.freeze({
            ...entry.snapshot,
            positionMs: this.sample(entry),
            ...change,
            pauseRequested: (change.state ?? entry.snapshot.state) === "paused",
            revision: entry.snapshot.revision + 1,
        });
        this.publish(entry.snapshot.guildId);
    }
    private finish(entry: Entry, result: SessionOutcome) {
        if (entry.finalized) {
            return;
        }

        this.sample(entry);

        if (result.outcome === "completed" && result.cleanupComplete) {
            entry.position = entry.snapshot.track!.durationSeconds * 1000;
        }

        entry.finalized = true;
        entry.cause = result.cause;
        const failed = result.outcome === "failed" || !result.cleanupComplete;
        const error = failed
            ? Object.freeze({
                  ...(result.error ??
                      (!result.cleanupComplete
                          ? cleanupFailure
                          : genericFailure)),
              })
            : null;

        this.change(entry, {
            state: failed ? "failed" : result.outcome,
            error,
            cleanupComplete: result.cleanupComplete,
        });
        delete entry.control;
    }
    setPaused(request: PauseSessionRequest): PauseSessionResult {
        const entry = this.entries.get(request.guildId);

        if (!entry || entry.snapshot.sessionId !== request.sessionId) {
            return { status: "rejected", code: "STALE_SESSION" };
        }

        if (this.closing || !this.options.isReady()) {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        if (entry.snapshot.cleanupComplete === false) {
            return { status: "rejected", code: "CLEANUP_INCOMPLETE" };
        }

        if (
            request.currentItemId !== undefined &&
            request.currentItemId !== entry.snapshot.currentItemId
        ) {
            return { status: "rejected", code: "STALE_ITEM" };
        }

        const desired = request.paused ? "paused" : "playing";

        if (
            entry.finalized ||
            !["playing", "paused"].includes(entry.snapshot.state) ||
            !entry.control
        ) {
            return { status: "rejected", code: "PLAYBACK_NOT_READY" };
        }

        if (request.expectedControlVersion !== entry.snapshot.controlVersion) {
            if (
                entry.lastControl?.version === request.expectedControlVersion &&
                entry.lastControl.paused === request.paused &&
                entry.snapshot.state === desired
            ) {
                return {
                    status: "unchanged",
                    snapshot: this.read(request.guildId)!,
                };
            }

            return { status: "rejected", code: "STALE_CONTROL" };
        }

        if (entry.snapshot.state === desired) {
            return {
                status: "unchanged",
                snapshot: this.read(request.guildId)!,
            };
        }

        let accepted = false;

        try {
            accepted = request.paused
                ? entry.control.pause()
                : entry.control.resume();
        } catch {
            /* A failed control does not claim a state change. */
        }

        if (
            !accepted ||
            entry.finalized ||
            !["playing", "paused"].includes(entry.snapshot.state) ||
            entry.snapshot.controlVersion !== request.expectedControlVersion ||
            this.entries.get(request.guildId) !== entry
        ) {
            return { status: "rejected", code: "PLAYBACK_NOT_READY" };
        }

        entry.lastControl = {
            version: request.expectedControlVersion,
            paused: request.paused,
        };
        this.change(entry, {
            state: desired,
            controlVersion: entry.snapshot.controlVersion + 1,
        });

        return { status: "applied", snapshot: this.read(request.guildId)! };
    }
    stop(guildId: string, sessionId: string): StopSessionResult {
        const entry = this.entries.get(guildId);

        if (!entry || entry.snapshot.sessionId !== sessionId) {
            return { status: "rejected", code: "STALE_SESSION" };
        }

        if (entry.snapshot.cleanupComplete === false) {
            return { status: "rejected", code: "CLEANUP_INCOMPLETE" };
        }

        if (entry.finalized) {
            return { status: "terminal", snapshot: entry.snapshot };
        }

        if (entry.snapshot.state !== "stopping") {
            this.change(entry, { state: "stopping" });
        }

        entry.controller.abort(new SessionStop());

        return { status: "accepted", snapshot: entry.snapshot };
    }
    cancel(guildId: string, cause: unknown): void {
        const entry = this.entries.get(guildId);

        if (!entry || entry.finalized) {
            return;
        }

        if (entry.snapshot.state !== "stopping") {
            this.change(entry, { state: "stopping" });
        }

        entry.controller.abort(cause);
    }
    cancelAll(cause: unknown): void {
        for (const guildId of this.guilds) {
            this.cancel(guildId, cause);
        }
    }
    close(timeoutMs = 45_000): Promise<boolean> {
        this.closeResult ??= this.closeOnce(timeoutMs);

        return this.closeResult;
    }
    private async closeOnce(timeoutMs: number): Promise<boolean> {
        this.closing = true;
        this.cancelAll(new SessionStop());
        let deadline: ReturnType<typeof setTimeout> | undefined;
        const settled = await Promise.race([
            Promise.all(
                [...this.entries.values()].map((entry) => entry.task),
            ).then(() => true),
            new Promise<boolean>((resolve) => {
                deadline = setTimeout(() => resolve(false), timeoutMs);
            }),
        ]);

        clearTimeout(deadline);
        this.listeners.clear();

        if (!settled) {
            for (const entry of this.entries.values()) {
                if (!entry.finalized) {
                    this.finish(entry, {
                        outcome: "failed",
                        cleanupComplete: false,
                        error: unavailableError,
                    });
                }
            }
        }

        return (
            settled &&
            [...this.entries.values()].every(
                (entry) => entry.snapshot.cleanupComplete !== false,
            )
        );
    }
}
