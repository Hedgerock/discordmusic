import { createHash, randomUUID } from "node:crypto";

import { acceptsQueueItems } from "@discordmusic/core/model/playback-session.js";
import { AuthFailure } from "@discordmusic/adapters/auth/auth-types.js";
import { PlaylistProbeFailure } from "@discordmusic/adapters/catalog/probe-http.js";
import { playlistDataError } from "@discordmusic/adapters/catalog/youtube-data-errors.js";
import { YoutubeProbeFailure } from "@discordmusic/adapters/youtube/probe-input.js";
import { runPlaylistImport } from "@discordmusic/adapters/session/playlist-import-runner.js";
import {
    activeImport,
    PlaylistImportFailure,
} from "@discordmusic/adapters/session/playlist-import-types.js";
import type {
    PlaylistImportInput,
    PlaylistImportOptions,
    PlaylistImportReport,
} from "@discordmusic/adapters/session/playlist-import-types.js";

interface Job {
    sessionKey: string | undefined;
    actorId: string | undefined;
    expiry?: NodeJS.Timeout;
    readonly fingerprint: string;
    readonly controller: AbortController;
    task: Promise<void>;
    report: PlaylistImportReport;
}
const reportLifetimeMs = 10 * 60_000;

function importFingerprint(input: PlaylistImportInput) {
    const fields = [
        input.guildId,
        input.voiceChannelId,
        input.url,
        input.mode,
        input.limit,
        input.expectedRuntimeId,
        input.expectedSessionId,
        input.expectedRevision,
    ];

    return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

export class PlaylistImports {
    private closed = false;
    private readonly jobs = new Map<string, Job>();
    constructor(private readonly options: PlaylistImportOptions) {}
    private now() {
        return (this.options.now ?? Date.now)();
    }
    private prune() {
        for (const [id, job] of this.jobs) {
            if (
                !activeImport(job.report.state) &&
                job.report.updatedAt + reportLifetimeMs <= this.now()
            ) {
                clearTimeout(job.expiry);
                this.jobs.delete(id);
            }
        }
    }
    private settle(job: Job) {
        const { id } = job.report;

        job.actorId = undefined;

        if (this.closed || !job.sessionKey || this.jobs.get(id) !== job) {
            this.jobs.delete(id);

            return;
        }

        job.expiry = setTimeout(
            () => this.jobs.delete(id),
            reportLifetimeMs,
        ).unref();
    }
    private snapshot(job: Job): PlaylistImportReport {
        return Object.freeze({
            ...job.report,
            addedPositions: Object.freeze([...job.report.addedPositions]),
            excluded: Object.freeze(
                job.report.excluded.map((entry) => Object.freeze({ ...entry })),
            ),
        });
    }
    read(sessionKey: string, guildId: string): PlaylistImportReport | null {
        this.prune();
        const job = [...this.jobs.values()].findLast(
            (value) =>
                value.sessionKey === sessionKey &&
                value.report.guildId === guildId,
        );

        return job ? this.snapshot(job) : null;
    }
    start(
        input: PlaylistImportInput,
        assertCurrent: () => void,
    ): PlaylistImportReport {
        assertCurrent();
        this.prune();

        if (this.closed) {
            throw new PlaylistImportFailure("IMPORT_UNAVAILABLE", 503);
        }

        const fingerprint = importFingerprint(input);
        const previous = [...this.jobs.values()].find(
            (job) =>
                job.sessionKey === input.sessionKey &&
                job.report.requestId === input.requestId,
        );

        if (previous) {
            if (previous.fingerprint !== fingerprint) {
                throw new PlaylistImportFailure("REQUEST_CONFLICT");
            }

            return this.snapshot(previous);
        }

        if (
            input.origin.runtimeId !== input.expectedRuntimeId ||
            input.origin.sessionId !== input.expectedSessionId ||
            input.origin.revision < input.expectedRevision ||
            (!acceptsQueueItems(input.origin.state) &&
                input.origin.revision !== input.expectedRevision)
        ) {
            throw new PlaylistImportFailure("STALE_SESSION");
        }

        const running = [...this.jobs.values()].filter((job) =>
            activeImport(job.report.state),
        );

        if (
            running.length >= 4 ||
            running.some(
                (job) =>
                    job.report.guildId === input.guildId ||
                    job.actorId === input.actorId,
            )
        ) {
            throw new PlaylistImportFailure("IMPORT_BUSY", 429);
        }

        if (this.jobs.size >= 64) {
            throw new PlaylistImportFailure("IMPORT_CAPACITY", 503);
        }

        const id = randomUUID();
        const controller = new AbortController();
        const job: Job = {
            sessionKey: input.sessionKey,
            actorId: input.actorId,
            fingerprint,
            controller,
            task: Promise.resolve(),
            report: {
                id,
                requestId: input.requestId,
                guildId: input.guildId,
                voiceChannelId: input.voiceChannelId,
                sessionId: input.origin.sessionId,
                state: "checking",
                checked: 0,
                total: 0,
                addedPositions: [],
                excluded: [],
                preview: null,
                errorCode: null,
                updatedAt: this.now(),
            },
        };
        const timer = setTimeout(
            () =>
                controller.abort(
                    new PlaylistImportFailure("IMPORT_TIMEOUT", 503),
                ),
            15 * 60_000,
        );
        const update = (change: Partial<PlaylistImportReport>) => {
            job.report = { ...job.report, ...change, updatedAt: this.now() };
        };

        this.jobs.set(id, job);
        job.task = Promise.resolve()
            .then(() =>
                runPlaylistImport(
                    this.options,
                    input,
                    controller.signal,
                    assertCurrent,
                    update,
                ),
            )
            .then(() => {
                controller.signal.throwIfAborted();

                if (
                    !job.report.addedPositions.length &&
                    job.report.preview &&
                    !job.report.excluded.some(
                        (item) => item.code === "QUEUE_FULL",
                    )
                ) {
                    throw new PlaylistImportFailure("NO_PLAYABLE_TRACKS");
                }

                update({ state: "completed" });
            })
            .catch((cause: unknown) => {
                const failure = controller.signal.aborted
                    ? controller.signal.reason
                    : cause;
                const code =
                    failure instanceof PlaylistImportFailure ||
                    failure instanceof YoutubeProbeFailure ||
                    failure instanceof AuthFailure
                        ? failure.code
                        : failure instanceof PlaylistProbeFailure
                          ? playlistDataError(failure.code)
                          : "IMPORT_FAILED";
                const cancelled = [
                    "IMPORT_CANCELLED",
                    "IMPORT_CONTEXT_CHANGED",
                    "AUTH_REQUIRED",
                    "FORBIDDEN",
                    "NOT_IN_VOICE_CHANNEL",
                    "STALE_SESSION",
                ].includes(code);

                update({
                    state: cancelled ? "cancelled" : "failed",
                    errorCode: code,
                });
            })
            .finally(() => {
                clearTimeout(timer);
                this.settle(job);
            });

        return this.snapshot(job);
    }
    cancel(
        sessionKey: string,
        guildId: string,
        id: string,
    ): PlaylistImportReport {
        this.prune();
        const job = this.jobs.get(id);

        if (
            !job ||
            job.sessionKey !== sessionKey ||
            job.report.guildId !== guildId
        ) {
            throw new PlaylistImportFailure("IMPORT_NOT_FOUND", 404);
        }

        if (activeImport(job.report.state)) {
            job.report = {
                ...job.report,
                state: "cancelling",
                updatedAt: this.now(),
            };
            job.controller.abort(new PlaylistImportFailure("IMPORT_CANCELLED"));
        }

        return this.snapshot(job);
    }
    cancelTarget(guildId: string, sessionId: string) {
        for (const job of this.jobs.values()) {
            if (
                job.sessionKey !== undefined &&
                job.report.guildId === guildId &&
                job.report.sessionId === sessionId &&
                activeImport(job.report.state)
            ) {
                this.cancel(job.sessionKey, guildId, job.report.id);
            }
        }
    }
    revoke(sessionKey: string) {
        this.discard((job) => job.sessionKey === sessionKey);
    }
    revokeGuild(guildId: string) {
        this.discard((job) => job.report.guildId === guildId);
    }
    private discard(matches: (job: Job) => boolean) {
        for (const job of this.jobs.values()) {
            if (!matches(job)) {
                continue;
            }

            // Hide the report immediately, but keep the concurrency slot until cancellation settles.
            job.sessionKey = undefined;

            if (activeImport(job.report.state)) {
                job.controller.abort(
                    new PlaylistImportFailure("IMPORT_CANCELLED"),
                );
            } else {
                clearTimeout(job.expiry);
                this.jobs.delete(job.report.id);
            }
        }
    }
    async close(): Promise<void> {
        this.closed = true;

        for (const job of this.jobs.values()) {
            clearTimeout(job.expiry);
            job.controller.abort(new PlaylistImportFailure("IMPORT_CANCELLED"));
        }

        await Promise.allSettled(
            [...this.jobs.values()].map((job) => job.task),
        );
        this.jobs.clear();
    }
}
