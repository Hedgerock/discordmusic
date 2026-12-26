"use client";

import { useEffect, useRef, useState } from "react";

import { createPlaybackTimeline } from "@discordmusic/web/lib/playback-clock";
import { listenToPlayback } from "@discordmusic/web/lib/playback-events";
import { VisualizationFeed } from "@discordmusic/web/lib/visualization";
import {
    browserTrace,
    PlaybackApiFailure,
    playbackError,
    readPlayback,
} from "@discordmusic/web/lib/playback";
import type {
    BrowserPlayback,
    BrowserTrace,
    ConnectReason,
} from "@discordmusic/web/lib/playback";

export const uncertain =
    "Ответ команды не получен. Повторная отправка не выполняется.";
const recovered =
    "Состояние обновлено после потери ответа. Повторная команда не отправлялась.";

export type PlaybackConnection = "loading" | "live" | "offline";

export function usePlaybackConnection(
    guildId: string,
    channelId: string,
    csrfToken: string,
    onAuthRequired: () => void,
    onCheckService: () => void,
) {
    const [features] = useState(() => new VisualizationFeed());

    const [snapshot, setSnapshot] = useState<BrowserPlayback | null>(null);

    const [connection, setConnection] = useState<PlaybackConnection>("loading");

    const [message, setMessage] = useState("");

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
        };
        let reading: AbortController | undefined;
        let retry: ReturnType<typeof setTimeout> | undefined;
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
        // Recheck health once per interruption and once when it ends.
        // A failed event stream alone cannot tell us whether Discord is ready.
        let interrupted = false;
        const setInterrupted = (next: boolean) => {
            if (interrupted !== next) {
                interrupted = next;
                onCheckService();
            }
        };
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

            clearTimeout(retry);
            closeSource(reason);
            features.disconnect();
            checkConfirmations();
            setConnection("offline");
            setInterrupted(true);
            retry = setTimeout(() => {
                void connect("retry");
            }, 2_000);
        };
        const connect = async (reason: ConnectReason = "initial") => {
            const ticket = ++generation;

            features.disconnect();
            clearTimeout(retry);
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

            if (reason !== "retry" || latest.current) {
                setConnection("loading");
            }

            try {
                const initial = await readPlayback(
                    guildId,
                    controller.signal,
                    reason,
                );

                if (
                    !active ||
                    ticket !== generation ||
                    controller.signal.aborted
                ) {
                    return;
                }

                latest.reset(initial);
                features.bind(initial);
                const trace = browserTrace("sse", reason);

                sourceTrace = trace;
                const events = new EventSource(
                    `/api/guilds/${guildId}/playback/events${trace ? "?diagnostic=" + trace.id : ""}`,
                );

                source = events;
                listenToPlayback(events, initial, trace, {
                    current: () =>
                        active && ticket === generation && events === source,
                    reconnect,
                    visualization: (data) =>
                        features.accept(data, performance.now()),
                    position: latest.acceptPosition,
                    snapshot: (incoming) => {
                        const next = latest.acceptSnapshot(incoming);

                        features.bind(next, true);
                        checkConfirmations();
                        setConnection("live");
                        setInterrupted(false);
                        setMessage((current) =>
                            current === uncertain ? recovered : current,
                        );
                    },
                });
            } catch (cause: unknown) {
                if (!active || ticket !== generation) {
                    return;
                }

                if (
                    cause instanceof PlaybackApiFailure &&
                    cause.status === 401
                ) {
                    setInterrupted(false);
                    setConnection("offline");
                    auth.current();
                } else if (
                    cause instanceof PlaybackApiFailure &&
                    [403, 404].includes(cause.status)
                ) {
                    readDenied.current = true;
                    setInterrupted(false);
                    setConnection("offline");
                    setMessage(playbackError(cause.code));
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
            clearTimeout(retry);
            setInterrupted(false);
        };
    }, [features, latest, guildId, csrfToken, onCheckService]);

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
