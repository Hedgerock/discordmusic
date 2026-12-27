"use client";

import { useState } from "react";

import type { PlaybackControl } from "@discordmusic/web/features/player/hooks/use-playback-connection";
import { hasActiveQueue } from "@discordmusic/web/features/queue/active-queue";
import {
    changeQueue,
    PlaybackApiFailure,
    setPlaybackPaused,
    startPlayback,
    stopPlayback,
} from "@discordmusic/web/api/playback";
import type {
    BrowserPlayback,
    BrowserTrack,
    QueueOperation,
} from "@discordmusic/web/api/playback";

export function usePlaybackCommands(
    control: PlaybackControl,
    {
        snapshot,
        channelId,
        csrfToken,
        catalog,
        canControl,
        busy,
    }: {
        readonly snapshot: BrowserPlayback | null;
        readonly channelId: string;
        readonly csrfToken: string;
        readonly catalog: BrowserTrack | null;
        readonly canControl: boolean;
        readonly busy: boolean;
    },
) {
    const {
        latest,
        command,
        mounted,
        auth,
        confirmQueue,
        synchronize,
        setMessage,
    } = control;

    const [pending, setPending] = useState(false);

    const run = async (
        action: "start" | "stop" | "pause" | "resume" | "queue",
        operation?: QueueOperation,
        requestedTrack?: string,
    ) => {
        if (command.current || !canControl || !channelId) {
            return false;
        }

        const current = latest.current;
        const startReference =
            requestedTrack ??
            current?.track?.trackReference ??
            catalog?.trackReference;

        if (
            !current ||
            (hasActiveQueue(current) && current.voiceChannelId !== channelId) ||
            (action === "start" && !startReference) ||
            (action !== "start" && !current.sessionId)
        ) {
            return false;
        }

        const controller = new AbortController();

        command.current = controller;
        setPending(true);
        setMessage("sending");
        let timedOut = false;
        let accepted = false;
        let synchronizeNeeded = true;
        const deadline = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, 8_000);

        try {
            if (action === "start") {
                await startPlayback(
                    current.guildId,
                    channelId,
                    startReference!,
                    crypto.randomUUID(),
                    csrfToken,
                    controller.signal,
                );
            } else if (action === "queue") {
                const revision = await changeQueue(
                    current,
                    operation!,
                    csrfToken,
                    controller.signal,
                );

                if (mounted.current) {
                    setMessage("updating");
                }

                synchronizeNeeded = !(await confirmQueue.current(
                    current,
                    revision,
                    controller.signal,
                ));
            } else if (action === "stop") {
                await stopPlayback(
                    current.guildId,
                    current.sessionId!,
                    csrfToken,
                    controller.signal,
                );
            } else {
                await setPlaybackPaused(
                    current.guildId,
                    current.sessionId!,
                    action === "pause",
                    current.controlVersion,
                    current.currentItemId!,
                    csrfToken,
                    controller.signal,
                );
            }

            accepted = true;

            if (mounted.current) {
                setMessage(action);
            }
        } catch (cause: unknown) {
            if (!mounted.current) {
                return false;
            }

            if (cause instanceof PlaybackApiFailure && cause.status === 401) {
                auth.current();
            } else {
                setMessage(
                    cause instanceof PlaybackApiFailure &&
                        cause.code !== "INVALID_RESPONSE"
                        ? { error: cause.code }
                        : "uncertain",
                );
            }
        } finally {
            clearTimeout(deadline);

            if (
                synchronizeNeeded &&
                mounted.current &&
                (!controller.signal.aborted || timedOut)
            ) {
                await synchronize.current();
            }

            if (command.current === controller) {
                command.current = null;
            }

            if (mounted.current) {
                setPending(false);
            }
        }

        return accepted;
    };
    const canReplay = Boolean(
        canControl &&
        !pending &&
        snapshot &&
        snapshot.cleanupComplete !== false &&
        (busy
            ? ["playing", "paused", "waiting"].includes(snapshot.state)
            : snapshot.cleanupComplete === true),
    );
    const replay = (itemId: string, trackReference: string) => {
        const current = latest.current;

        if (
            !canReplay ||
            !current ||
            current.sessionId !== snapshot?.sessionId
        ) {
            return;
        }

        if (["playing", "paused", "waiting"].includes(current.state)) {
            void run("queue", { action: "activate", itemId });
        } else if (current.cleanupComplete === true) {
            void run("start", undefined, trackReference);
        }
    };

    return { run, pending, canReplay, replay };
}

export type PlaybackCommands = ReturnType<typeof usePlaybackCommands>;

export function importReconciliation({
    latest,
    mounted,
    confirmQueue,
    synchronize,
}: Pick<
    PlaybackControl,
    "latest" | "mounted" | "confirmQueue" | "synchronize"
>) {
    const reconcileBatch = async (
        origin: BrowserPlayback,
        revision: number | null,
        signal: AbortSignal,
    ): Promise<boolean> => {
        const same = () =>
            mounted.current &&
            latest.current?.guildId === origin.guildId &&
            latest.current.runtimeId === origin.runtimeId &&
            latest.current.sessionId === origin.sessionId;

        if (!same()) {
            return false;
        }

        if (
            revision !== null &&
            !signal.aborted &&
            (await confirmQueue.current(origin, revision, signal))
        ) {
            return same() && hasActiveQueue(latest.current);
        }

        if (!same()) {
            return false;
        }

        await synchronize.current();

        return (
            same() &&
            (revision === null ||
                (latest.current!.revision >= revision &&
                    hasActiveQueue(latest.current)))
        );
    };
    const reconcilePlaylistStart = async (
        origin: BrowserPlayback,
        receipt: {
            readonly sessionId: string;
            readonly revision: number;
        } | null,
    ): Promise<boolean> => {
        const sameContext = () =>
            mounted.current &&
            latest.current?.guildId === origin.guildId &&
            latest.current.runtimeId === origin.runtimeId;
        const accepted = () =>
            sameContext() &&
            receipt !== null &&
            latest.current?.sessionId === receipt.sessionId &&
            latest.current.revision >= receipt.revision;

        if (!sameContext()) {
            return false;
        }

        if (
            receipt &&
            latest.current!.sessionId !== origin.sessionId &&
            latest.current!.sessionId !== receipt.sessionId
        ) {
            return false;
        }

        if (!accepted()) {
            await synchronize.current();
        }

        return receipt === null ? sameContext() : accepted();
    };

    return { reconcileBatch, reconcilePlaylistStart };
}
