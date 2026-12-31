"use client";

import { useEffect, useRef, useState } from "react";

import { createPlaybackTimeline } from "@discordmusic/web/features/player/playback-clock";
import { listenToPlayback } from "@discordmusic/web/features/player/playback-events";
import { createPlaybackRecovery } from "@discordmusic/web/features/player/playback-recovery";
import { VisualizationFeed } from "@discordmusic/web/features/visualization/visualization";
import {
    browserTrace,
    PlaybackApiFailure,
    readPlayback,
} from "@discordmusic/web/api/playback";
import type {
    BrowserPlayback,
    BrowserTrace,
    ConnectReason,
} from "@discordmusic/web/api/playback";

import type { PlaybackFeedback } from "@discordmusic/web/i18n/player-messages";

export type PlaybackConnection = "loading" | "live" | "offline" | "denied";

export function usePlaybackConnection(
    guildId: string,
    channelId: string,
    csrfToken: string,
    onAuthRequired: () => void,
    onInterruption: (lost: boolean) => void,
) {
    const [features] = useState(() => new VisualizationFeed());

    const [snapshot, setSnapshot] = useState<BrowserPlayback | null>(null);

    const [connection, setConnection] = useState<PlaybackConnection>("loading");

    const [message, setMessage] = useState<PlaybackFeedback>("");

    const [latest] = useState(() => createPlaybackTimeline(setSnapshot));

    const auth = useRef(onAuthRequired);

    const command = useRef<AbortController | null>(null);

    const mounted = useRef(false);

    const synchronize = useRef<() => Promise<void>>(async () => {});

    const readDenied = useRef(false);

    const confirmQueue = useRef<
        (
            origin: BrowserPlayback,
            revision: number,
            signal: AbortSignal,
        ) => Promise<boolean>
    >(async () => false);

    useEffect(() => {
        auth.current = onAuthRequired;
    }, [onAuthRequired]);

    useEffect(() => {
        mounted.current = true;
        let active = true;
        let generation = 0;
        let source: EventSource | undefined;
        let sourceTrace: BrowserTrace;
        const closeSource = (
            reason: Parameters<NonNullable<BrowserTrace>["finish"]>[0],
        ) => {
            sourceTrace?.finish(reason);
            sourceTrace = undefined;
            source?.close();
            source = undefined;
        };
        let reading: AbortController | undefined;
        const recovery = createPlaybackRecovery(onInterruption);
        const confirmations = new Set<() => void>();
        const checkConfirmations = () => {
            for (const check of [...confirmations]) {
                check();
            }
        };

        confirmQueue.current = (origin, revision, signal) =>
            new Promise<boolean>((resolve) => {
                const ticket = generation;
                const events = source;
                const finish = (confirmed: boolean) => {
                    confirmations.delete(check);

                    signal.removeEventListener("abort", check);
                    resolve(confirmed);
                };
                const check = () => {
                    const current = latest.current;

                    if (
                        !active ||
                        signal.aborted ||
                        ticket !== generation ||
                        !events ||
                        events !== source ||
                        events.readyState !== EventSource.OPEN ||
                        !current ||
                        current.runtimeId !== origin.runtimeId ||
                        current.guildId !== origin.guildId ||
                        current.sessionId !== origin.sessionId
                    ) {
                        finish(false);
                    } else if (current.revision >= revision) {
                        finish(true);
                    }
                };

                confirmations.add(check);
                signal.addEventListener("abort", check, { once: true });
                check();
            });
        const reconnect = (
            reason:
                | "stream_error"
                | "invalid_event"
                | "runtime_changed"
                | "snapshot_failed",
        ) => {
            if (!active) {
                return;
            }

            closeSource(reason);
            checkConfirmations();

            if (!recovery.interrupted) {
                features.disconnect();
                setConnection("offline");
            }

            recovery.retry(() => {
                void connect("retry");
            });
        };
        const connect = async (reason: ConnectReason = "initial") => {
            const ticket = ++generation;

            recovery.cancel();
            closeSource(
                reason === "command_recovery" ? "resync" : "superseded",
            );
            checkConfirmations();
            reading?.abort("superseded");
            reading = new AbortController();
            const controller = reading;
            const deadline = setTimeout(
                () => controller.abort("snapshot_timeout"),
                8_000,
            );

            if (!recovery.interrupted) {
                features.disconnect();
                setConnection("loading");
            }

            try {
                const initial = await readPlayback(
                    guildId,
                    controller.signal,
                    reason,
                );

                controller.signal.throwIfAborted();

                if (!active || ticket !== generation) {
                    return;
                }

                if (!recovery.interrupted) {
                    latest.reset(initial);
                    features.bind(initial);
                }

                const trace = browserTrace("sse", reason);

                sourceTrace = trace;
                const events = new EventSource(
                    `/api/guilds/${guildId}/playback/events${trace ? "?diagnostic=" + trace.id : ""}`,
                );

                source = events;
                let confirmed = false;

                recovery.expectSnapshot(() => reconnect("stream_error"));
                listenToPlayback(events, initial, trace, {
                    current: () =>
                        active && ticket === generation && events === source,
                    reconnect,
                    visualization: (data) =>
                        features.accept(data, performance.now()),
                    position: (value) => {
                        if (confirmed) {
                            latest.acceptPosition(value);
                        }
                    },
                    snapshot: (incoming) => {
                        const previous = latest.current;

                        if (
                            !confirmed &&
                            (incoming.revision < initial.revision ||
                                (previous?.runtimeId === incoming.runtimeId &&
                                    incoming.revision < previous.revision))
                        ) {
                            return;
                        }

                        const next = recovery.interrupted
                            ? latest.resume(incoming)
                            : latest.acceptSnapshot(incoming);

                        features.bind(next, true);
                        checkConfirmations();
                        confirmed = true;
                        setConnection("live");
                        recovery.reset();
                        setMessage((current) =>
                            current === "uncertain" ? "recovered" : current,
                        );
                    },
                });
            } catch (cause: unknown) {
                if (!active || ticket !== generation) {
                    return;
                }

                if (
                    cause instanceof PlaybackApiFailure &&
                    [401, 403, 404].includes(cause.status)
                ) {
                    recovery.reset();
                    latest.clear();
                    setSnapshot(null);
                    setConnection("denied");

                    if (cause.status === 401) {
                        auth.current();
                    } else {
                        readDenied.current = true;
                        setMessage({ error: cause.code });
                    }
                } else {
                    reconnect("snapshot_failed");
                }
            } finally {
                clearTimeout(deadline);
            }
        };

        synchronize.current = () => connect("command_recovery");
        void connect();

        return () => {
            active = false;
            checkConfirmations();
            features.disconnect();
            mounted.current = false;
            generation++;
            closeSource("effect_cleanup");
            reading?.abort("effect_cleanup");
            command.current?.abort();
            recovery.reset();
        };
    }, [features, latest, guildId, csrfToken, onInterruption]);

    useEffect(() => {
        if (channelId && readDenied.current) {
            readDenied.current = false;
            setMessage("");
            void synchronize.current();
        }
    }, [channelId]);

    return {
        features,
        clock: latest.clock,
        snapshot,
        connection,
        message,
        control: {
            latest,
            auth,
            mounted,
            synchronize,
            command,
            confirmQueue,
            setMessage,
        },
    };
}
export type PlaybackControl = ReturnType<
    typeof usePlaybackConnection
>["control"];
