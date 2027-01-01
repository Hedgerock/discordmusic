import { randomUUID } from "node:crypto";

import { acceptsQueueItems } from "@discordmusic/core/model/playback-session.js";
import { upcomingQueueLimit } from "@discordmusic/core/model/queue-limits.js";
import type { PlaybackSession } from "@discordmusic/core/model/playback-session.js";
import type { PlaylistPreview } from "@discordmusic/adapters/catalog/playlist-preview.js";
import { YoutubeProbeFailure } from "@discordmusic/adapters/youtube/probe-input.js";
import { PlaylistImportFailure } from "@discordmusic/adapters/session/playlist-import-types.js";
import type {
    PlaylistImportInput,
    PlaylistImportOptions,
    PlaylistImportReport,
} from "@discordmusic/adapters/session/playlist-import-types.js";

const activeQueue = (value: Pick<PlaybackSession, "sessionId" | "state">) =>
    Boolean(value.sessionId && acceptsQueueItems(value.state));

export async function runPlaylistImport(
    options: PlaylistImportOptions,
    input: PlaylistImportInput,
    signal: AbortSignal,
    assertCurrent: () => void,
    update: (change: Partial<PlaylistImportReport>) => void,
): Promise<void> {
    const assert = () => {
        signal.throwIfAborted();
        assertCurrent();
    };
    const actor = { actorId: input.actorId, guildId: input.guildId };
    const owner = `${input.sessionKey}:${input.guildId}`;
    let targetSessionId = input.origin.sessionId;
    let started = activeQueue(input.origin);
    let release: (() => void) | undefined;
    const added = new Set<number>();
    const excluded = new Map<
        number,
        { position: number; title: string; code: string }
    >();
    const read = async () => {
        assert();
        const stage = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
        const result = await options
            .commands(stage, assert)
            .read.execute(actor);

        assert();

        if (result.status === "rejected") {
            throw new PlaylistImportFailure(result.code);
        }

        const value = result.snapshot;

        // Only the expiry of the previous history may move an unused target to idle.
        if (
            !started &&
            input.origin.cleanupComplete === true &&
            value.runtimeId === input.origin.runtimeId &&
            value.state === "idle" &&
            value.revision === input.origin.revision + 1
        ) {
            return value;
        }

        if (
            value.runtimeId !== input.origin.runtimeId ||
            value.sessionId !== targetSessionId ||
            (started &&
                (!activeQueue(value) ||
                    value.voiceChannelId !== input.voiceChannelId)) ||
            (!started && value.revision !== input.origin.revision)
        ) {
            throw new PlaylistImportFailure("IMPORT_CONTEXT_CHANGED");
        }

        return value;
    };
    const progress = (preview: PlaylistPreview) => {
        for (const item of preview.items) {
            if (item.status === "unavailable") {
                excluded.set(item.position, {
                    position: item.position,
                    title: item.title,
                    code: item.code,
                });
            }
        }

        update({
            preview,
            checked: preview.verification?.checked ?? preview.items.length,
            total: preview.verification?.total ?? preview.items.length,
            addedPositions: [...added],
            excluded: [...excluded.values()].sort(
                (a, b) => a.position - b.position,
            ),
        });
    };
    const enqueue = async (preview: PlaylistPreview) => {
        const firstPending = preview.items.findIndex(
            (item) => item.status === "pending",
        );
        const prefix =
            firstPending === -1
                ? preview.items
                : preview.items.slice(0, firstPending);
        const ready = prefix.filter(
            (item) =>
                item.status === "admitted" &&
                !added.has(item.position) &&
                !excluded.has(item.position),
        );

        if (!ready.length) {
            return true;
        }

        const requestId = randomUUID();

        for (let attempt = 0; attempt < 3; attempt++) {
            const current = await read();
            const capacity = started
                ? upcomingQueueLimit - current.upcoming.length
                : upcomingQueueLimit + 1;
            const selected = ready.slice(0, Math.max(0, capacity));

            if (selected.length) {
                const selection = options.youtube.select(
                    owner,
                    input.url,
                    preview.previewId!,
                    selected.map((item) => {
                        if (item.status !== "admitted" || !item.videoId) {
                            throw new PlaylistImportFailure(
                                "IMPORT_FAILED",
                                503,
                            );
                        }

                        return {
                            position: item.position,
                            videoId: item.videoId,
                            trackReference: item.trackReference,
                        };
                    }),
                );

                if (selection.expired) {
                    throw new PlaylistImportFailure("SOURCE_PREVIEW_EXPIRED");
                }

                update({ state: "adding" });
                const stage = AbortSignal.any([
                    signal,
                    AbortSignal.timeout(25_000),
                ]);
                const commands = options.commands(stage, assert);

                if (!started && !commands.startPlaylist) {
                    throw new PlaylistImportFailure(
                        "PROGRESSIVE_IMPORT_UNAVAILABLE",
                        501,
                    );
                }

                const result = started
                    ? await commands.queue.execute({
                          ...actor,
                          ...selection,
                          action: "addMany",
                          sessionId: targetSessionId!,
                          requestId,
                          expectedQueueVersion: current.queueVersion,
                      })
                    : await commands.startPlaylist!.execute({
                          ...actor,
                          ...selection,
                          requestId,
                          voiceChannelId: input.voiceChannelId,
                          expectedRuntimeId: current.runtimeId,
                          expectedRevision: current.revision,
                      });

                if (result.status === "rejected") {
                    if (
                        result.code === "STALE_QUEUE" &&
                        (started || input.origin.cleanupComplete === true) &&
                        attempt < 2
                    ) {
                        continue;
                    }

                    throw new PlaylistImportFailure(result.code);
                }

                const newlyStarted = !started && result.status === "accepted";

                if (newlyStarted && result.status === "accepted") {
                    targetSessionId = result.sessionId;
                    started = true;
                }

                selected.forEach((item) => added.add(item.position));
                update({
                    sessionId: targetSessionId,
                    addedPositions: [...added],
                });

                if (newlyStarted) {
                    release = options.retainQueue?.(
                        input.guildId,
                        targetSessionId!,
                    );
                }

                assert();
            }

            if (selected.length < ready.length) {
                for (const item of preview.items) {
                    if (
                        !added.has(item.position) &&
                        !excluded.has(item.position)
                    ) {
                        excluded.set(item.position, {
                            position: item.position,
                            title: item.title,
                            code: "QUEUE_FULL",
                        });
                    }
                }

                progress(preview);

                return false;
            }

            return true;
        }

        throw new PlaylistImportFailure("STALE_QUEUE");
    };

    try {
        if (started) {
            release = options.retainQueue?.(input.guildId, targetSessionId!);
        }

        await read();

        let preview = await options.youtube.preview(
            owner,
            input.url,
            input.mode,
            signal,
            input.limit,
            assert,
        );

        assert();
        progress(preview);

        for (let step = 0; step <= 50; step++) {
            if (
                !(await enqueue(preview)) ||
                preview.verification?.complete !== false
            ) {
                return;
            }

            await read();
            update({ state: "checking" });
            let verified = false;

            for (let retry = 0; retry < 60; retry++) {
                try {
                    preview = await options.youtube.verify(
                        owner,
                        input.url,
                        preview.previewId!,
                        AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
                        assert,
                    );
                    verified = true;
                    break;
                } catch (cause: unknown) {
                    assert();

                    if (
                        !(cause instanceof YoutubeProbeFailure) ||
                        cause.code !== "SOURCE_BUSY"
                    ) {
                        throw cause;
                    }

                    await new Promise<void>((resolve, reject) => {
                        const abort = () => {
                            clearTimeout(timer);
                            reject(signal.reason);
                        };
                        const timer = setTimeout(() => {
                            signal.removeEventListener("abort", abort);
                            resolve();
                        }, 500);

                        signal.addEventListener("abort", abort, { once: true });

                        if (signal.aborted) {
                            signal.removeEventListener("abort", abort);
                            abort();
                        }
                    });
                }
            }

            if (!verified) {
                throw new PlaylistImportFailure("SOURCE_BUSY", 429);
            }

            progress(preview);
        }

        throw new PlaylistImportFailure("IMPORT_FAILED", 503);
    } finally {
        release?.();
    }
}
