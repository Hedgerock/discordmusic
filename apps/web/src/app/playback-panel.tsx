"use client";

import { useEffect, useRef, useState } from "react";

import { hasActiveQueue } from "@discordmusic/web/lib/automatic-import";
import QueueContributor from "@discordmusic/web/app/queue-contributor";
import TooltipButton from "@discordmusic/web/app/tooltip-button";
import QueuePanel from "@discordmusic/web/app/queue-panel";
import { WorkspaceOpening } from "@discordmusic/web/app/workspace-state";
import QueueHistory from "@discordmusic/web/app/queue-history";
import type { ImportHistory } from "@discordmusic/web/lib/import-history";
import PlaylistPreviewPanel from "@discordmusic/web/app/playlist-preview-panel";
import VisualizationPanel from "@discordmusic/web/app/visualization-panel";
import { VisualizationFeed } from "@discordmusic/web/lib/visualization";
import type {
    BrowserChannel,
    BrowserSession,
} from "@discordmusic/web/lib/auth";
import {
    applyPosition,
    browserTrace,
    changeQueue,
    formatPlaybackTime,
    newerPlayback,
    parsePlayback,
    PlaybackApiFailure,
    playbackError,
    readCatalog,
    readPlayback,
    setPlaybackPaused,
    startPlayback,
    stopPlayback,
} from "@discordmusic/web/lib/playback";
import type {
    BrowserPlayback,
    BrowserTrace,
    BrowserTrack,
    ConnectReason,
    PlaybackState,
    QueueOperation,
} from "@discordmusic/web/lib/playback";

const uncertain =
    "Ответ команды не получен. Повторная отправка не выполняется.";
const recovered =
    "Состояние обновлено после потери ответа. Повторная команда не отправлялась.";
const labels: Record<PlaybackState, string> = {
    idle: "Музыка пока не играет",
    starting: "Готовим трек к воспроизведению…",
    playing: "Трек воспроизводится",
    paused: "Воспроизведение на паузе",
    transitioning: "Готовим следующий трек…",
    waiting: "Ожидание следующего трека",
    stopping: "Останавливаем и освобождаем ресурсы…",
    completed: "Трек завершён",
    stopped: "Воспроизведение остановлено",
    failed: "Сеанс завершился с ошибкой",
};

function WaitingClock({ deadline }: { readonly deadline: number }) {
    const [seconds, setSeconds] = useState(() =>
        Math.max(0, Math.ceil((deadline - Date.now()) / 1000)),
    );

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const tick = () => {
            const left = deadline - Date.now();

            setSeconds(Math.max(0, Math.ceil(left / 1000)));

            if (left > 0) {
                timer = setTimeout(tick, left % 1000 || 1000);
            }
        };

        tick();

        return () => clearTimeout(timer);
    }, [deadline]);

    return (
        <span role="timer" aria-live="off">
            {formatPlaybackTime(seconds * 1000)}
        </span>
    );
}

function ControlIcon({
    kind,
}: {
    readonly kind: "play" | "pause" | "stop" | "previous" | "next" | "add";
}) {
    return (
        <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            aria-hidden="true"
            focusable="false"
            fill="currentColor"
        >
            {kind === "previous" || kind === "next" ? (
                <>
                    <path
                        d={kind === "next" ? "M5 5v14l10-7z" : "M19 5v14L9 12z"}
                    />
                    <rect
                        x={kind === "next" ? 17 : 4}
                        y="5"
                        width="3"
                        height="14"
                    />
                </>
            ) : kind === "add" ? (
                <path d="M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z" />
            ) : kind === "play" ? (
                <path d="M8 5v14l11-7z" />
            ) : kind === "pause" ? (
                <>
                    <rect x="6" y="5" width="4" height="14" rx="1" />
                    <rect x="14" y="5" width="4" height="14" rx="1" />
                </>
            ) : (
                <rect x="5" y="5" width="14" height="14" rx="2" />
            )}
        </svg>
    );
}
export default function PlaybackPanel({
    session,
    guildId,
    channelId,
    channels,
    onAuthRequired,
    onCheckService,
}: {
    readonly session: BrowserSession;
    readonly guildId: string;
    readonly channelId: string;
    readonly channels: readonly BrowserChannel[];
    readonly onAuthRequired: () => void;
    readonly onCheckService: () => void;
}) {
    const [features] = useState(() => new VisualizationFeed());

    const [snapshot, setSnapshot] = useState<BrowserPlayback | null>(null);

    const [catalog, setCatalog] = useState<BrowserTrack | null>(null);

    const [catalogFailed, setCatalogFailed] = useState(false);

    const [connection, setConnection] = useState<
        "loading" | "live" | "offline"
    >("loading");

    const [message, setMessage] = useState("");

    const [pending, setPending] = useState(false);

    const [importReport, setImportReport] = useState<ImportHistory | null>(
        null,
    );

    const latest = useRef<BrowserPlayback | null>(null);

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
        const catalogRequest = new AbortController();
        const catalogDeadline = setTimeout(() => {
            catalogRequest.abort();

            if (active) {
                setCatalogFailed(true);
            }
        }, 8_000);

        void readCatalog(catalogRequest.signal)
            .then((track) => {
                if (active && !catalogRequest.signal.aborted) {
                    setCatalog(track);
                }
            })
            .catch((cause: unknown) => {
                if (active && !catalogRequest.signal.aborted) {
                    if (
                        cause instanceof PlaybackApiFailure &&
                        cause.status === 401
                    ) {
                        auth.current();
                    } else {
                        setCatalogFailed(true);
                    }
                }
            })
            .finally(() => clearTimeout(catalogDeadline));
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

                latest.current = initial;
                setSnapshot(initial);
                features.bind(initial);
                const trace = browserTrace("sse", reason);

                sourceTrace = trace;
                const events = new EventSource(
                    `/api/guilds/${guildId}/playback/events${trace ? "?diagnostic=" + trace.id : ""}`,
                );

                events.onopen = () => {
                    if (active && events === source) {
                        trace?.emit("sse.open");
                    }
                };
                source = events;
                events.addEventListener(
                    "playback",
                    (event: MessageEvent<string>) => {
                        if (
                            !active ||
                            ticket !== generation ||
                            events !== source
                        ) {
                            return;
                        }

                        try {
                            const incoming = parsePlayback(
                                JSON.parse(event.data) as unknown,
                            );

                            if (
                                incoming.guildId !== guildId ||
                                incoming.runtimeId !== initial.runtimeId
                            ) {
                                reconnect("runtime_changed");

                                return;
                            }

                            trace?.emit("sse.snapshot", {
                                revision: incoming.revision,
                            });
                            latest.current = newerPlayback(
                                latest.current,
                                incoming,
                            );
                            setSnapshot(latest.current);
                            features.bind(latest.current!, true);
                            checkConfirmations();
                            setConnection("live");
                            setInterrupted(false);
                            setMessage((current) =>
                                current === uncertain ? recovered : current,
                            );
                        } catch {
                            reconnect("invalid_event");
                        }
                    },
                );
                events.addEventListener(
                    "visualization",
                    (event: MessageEvent<string>) => {
                        if (
                            !active ||
                            ticket !== generation ||
                            events !== source
                        ) {
                            return;
                        }

                        features.accept(event.data, performance.now());
                    },
                );
                events.addEventListener(
                    "position",
                    (event: MessageEvent<string>) => {
                        if (
                            !active ||
                            ticket !== generation ||
                            events !== source
                        ) {
                            return;
                        }

                        try {
                            latest.current = applyPosition(
                                latest.current,
                                JSON.parse(event.data) as unknown,
                            );
                            setSnapshot(latest.current);
                        } catch {
                            reconnect("invalid_event");
                        }
                    },
                );
                events.onerror = () => {
                    if (active && ticket === generation && events === source) {
                        reconnect("stream_error");
                    }
                };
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
            catalogRequest.abort();
            command.current?.abort();
            clearTimeout(catalogDeadline);
            clearTimeout(retry);
            setInterrupted(false);
        };
    }, [features, guildId, session.csrfToken, onCheckService]);

    useEffect(() => {
        if (channelId && readDenied.current) {
            readDenied.current = false;
            setMessage("");
            void synchronize.current();
        }
    }, [channelId]);

    const run = async (
        action: "start" | "stop" | "pause" | "resume" | "queue",
        operation?: QueueOperation,
        requestedTrack?: string,
    ) => {
        if (command.current || connection !== "live" || !channelId) {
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
        setMessage("Отправляем команду…");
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
                    guildId,
                    channelId,
                    startReference!,
                    crypto.randomUUID(),
                    session.csrfToken,
                    controller.signal,
                );
            } else if (action === "queue") {
                const revision = await changeQueue(
                    current,
                    operation!,
                    session.csrfToken,
                    controller.signal,
                );

                if (mounted.current) {
                    setMessage("Ожидаем обновление очереди…");
                }

                synchronizeNeeded = !(await confirmQueue.current(
                    current,
                    revision,
                    controller.signal,
                ));
            } else if (action === "stop") {
                await stopPlayback(
                    guildId,
                    current.sessionId!,
                    session.csrfToken,
                    controller.signal,
                );
            } else {
                await setPlaybackPaused(
                    guildId,
                    current.sessionId!,
                    action === "pause",
                    current.controlVersion,
                    current.currentItemId!,
                    session.csrfToken,
                    controller.signal,
                );
            }

            accepted = true;

            if (mounted.current) {
                setMessage(
                    action === "start"
                        ? "Запрос на воспроизведение принят."
                        : action === "stop"
                          ? "Запрос на остановку принят."
                          : action === "pause"
                            ? "Пауза подтверждена."
                            : action === "queue"
                              ? "Команда очереди принята."
                              : "Продолжение подтверждено.",
                );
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
                        ? playbackError(cause.code)
                        : uncertain,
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
    const busy = hasActiveQueue(snapshot) || snapshot?.state === "stopping";
    const confirmed = connection === "live";
    const otherRoom = busy && channelId !== snapshot?.voiceChannelId;
    const canControl = confirmed && Boolean(channelId) && !otherRoom;
    const roomName = otherRoom
        ? channels.find((room) => room.id === snapshot?.voiceChannelId)?.name
        : undefined;
    const roomHint =
        confirmed && otherRoom
            ? roomName
                ? `Музыка играет в канале „${roomName}“. Подключитесь к нему для управления.`
                : "Для управления подключитесь к голосовому каналу бота."
            : "";
    const selected = snapshot && (snapshot.track ?? catalog);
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

    if (!snapshot && connection === "loading") {
        return <WorkspaceOpening />;
    }

    return (
        <section className="playback-card" aria-labelledby="playback-heading">
            <h3 id="playback-heading" className="sr-only">
                {snapshot &&
                ["waiting", "completed", "stopped", "failed"].includes(
                    snapshot.state,
                )
                    ? "Последний трек"
                    : "Музыка на сервере"}
            </h3>
            <div className="playback-layout">
                <div className="player-deck">
                    <VisualizationPanel feed={features} />
                    <div className="track-summary">
                        {selected && (
                            <>
                                <p
                                    className="track-title"
                                    title={selected.title}
                                >
                                    {selected.title}
                                </p>
                                <p
                                    className="track-artist"
                                    title={selected.artist}
                                >
                                    {selected.artist}
                                </p>
                                <details className="track-attribution">
                                    <summary>Источник и атрибуция</summary>
                                    <p>{selected.attribution}</p>
                                </details>
                                <QueueContributor
                                    contributor={snapshot?.currentAddedBy}
                                />
                            </>
                        )}
                        {catalogFailed && (
                            <p>
                                Каталог временно недоступен. Обновите доступ,
                                чтобы попробовать снова.
                            </p>
                        )}
                    </div>
                    <div
                        className={`playback-status${confirmed && ["playing", "paused", "completed", "stopped", "idle"].includes(snapshot?.state ?? "") ? " playback-status-compact" : ""}`}
                        role="status"
                        aria-live="polite"
                        data-playback-state={snapshot?.state ?? "unknown"}
                    >
                        <p>
                            {connection === "loading"
                                ? "Проверяем состояние воспроизведения…"
                                : connection === "offline"
                                  ? "Связь потеряна. Состояние не подтверждено; музыка на сервере может продолжаться."
                                  : snapshot
                                    ? roomHint || labels[snapshot.state]
                                    : "Получаем состояние…"}
                            {confirmed &&
                                snapshot?.waitingUntil !== undefined && (
                                    <>
                                        {" "}
                                        ·{" "}
                                        <WaitingClock
                                            deadline={snapshot.waitingUntil}
                                        />
                                    </>
                                )}
                        </p>
                        {snapshot?.error && (
                            <p>{playbackError(snapshot.error.code)}</p>
                        )}
                        {snapshot?.cleanupComplete === false && (
                            <p>
                                Предыдущий сеанс не удалось завершить. Новый
                                запуск временно недоступен.
                            </p>
                        )}
                    </div>
                    <div className="playback-progress-slot">
                        {selected && (
                            <div
                                className="playback-progress"
                                data-moving={
                                    confirmed && snapshot?.state === "playing"
                                }
                            >
                                <progress
                                    aria-label="Позиция воспроизведения"
                                    aria-valuetext={
                                        formatPlaybackTime(
                                            snapshot?.positionMs ?? 0,
                                        ) +
                                        " из " +
                                        formatPlaybackTime(
                                            selected.durationSeconds * 1000,
                                        )
                                    }
                                    value={snapshot?.positionMs ?? 0}
                                    max={selected.durationSeconds * 1000}
                                />
                                <p className="playback-time">
                                    <span data-testid="playback-position">
                                        {formatPlaybackTime(
                                            snapshot?.positionMs ?? 0,
                                        )}
                                    </span>
                                    <span>
                                        {formatPlaybackTime(
                                            selected.durationSeconds * 1000,
                                        )}
                                    </span>
                                </p>
                                {!confirmed && (
                                    <p className="clock-note">
                                        Позиция не подтверждена
                                    </p>
                                )}
                            </div>
                        )}
                    </div>
                    <div className="playback-actions">
                        <TooltipButton
                            className="player-button"
                            label="Предыдущий трек"
                            disabled={
                                !canControl ||
                                pending ||
                                !snapshot ||
                                !["playing", "paused"].includes(
                                    snapshot.state,
                                ) ||
                                !snapshot.history.some(
                                    (item) => item.outcome !== "unavailable",
                                )
                            }
                            onClick={() => {
                                void run("queue", { action: "previous" });
                            }}
                        >
                            <ControlIcon kind="previous" />
                        </TooltipButton>

                        <TooltipButton
                            className="player-button"
                            label="Включить трек"
                            hidden={busy}
                            disabled={
                                !canControl ||
                                pending ||
                                busy ||
                                !catalog ||
                                snapshot?.cleanupComplete === false
                            }
                            onClick={() => {
                                void run("start");
                            }}
                        >
                            <ControlIcon kind="play" />
                        </TooltipButton>
                        <TooltipButton
                            className="player-button"
                            hidden={!busy}
                            label={
                                snapshot?.state === "waiting"
                                    ? "Сыграть снова"
                                    : snapshot?.state === "paused"
                                      ? "Продолжить"
                                      : "Пауза"
                            }
                            disabled={
                                !canControl ||
                                pending ||
                                !snapshot ||
                                (snapshot.state === "waiting"
                                    ? !canReplay
                                    : !["playing", "paused"].includes(
                                          snapshot.state,
                                      ))
                            }
                            onClick={() => {
                                if (
                                    snapshot?.state === "waiting" &&
                                    snapshot.currentItemId &&
                                    snapshot.track
                                ) {
                                    replay(
                                        snapshot.currentItemId,
                                        snapshot.track.trackReference,
                                    );

                                    return;
                                }

                                void run(
                                    snapshot?.state === "paused"
                                        ? "resume"
                                        : "pause",
                                );
                            }}
                        >
                            <ControlIcon
                                kind={
                                    snapshot?.state === "paused" ||
                                    snapshot?.state === "waiting"
                                        ? "play"
                                        : "pause"
                                }
                            />
                        </TooltipButton>
                        <TooltipButton
                            className="player-button"
                            label="Следующий трек"
                            disabled={
                                !canControl ||
                                pending ||
                                !snapshot ||
                                !["playing", "paused"].includes(
                                    snapshot.state,
                                ) ||
                                !snapshot.upcoming.length
                            }
                            onClick={() => {
                                void run("queue", { action: "next" });
                            }}
                        >
                            <ControlIcon kind="next" />
                        </TooltipButton>
                        <TooltipButton
                            className="player-button"
                            label="Остановить"
                            disabled={
                                !canControl ||
                                pending ||
                                !busy ||
                                snapshot?.state === "stopping"
                            }
                            onClick={() => {
                                void run("stop");
                            }}
                        >
                            <ControlIcon kind="stop" />
                        </TooltipButton>
                    </div>

                    <div
                        className="playback-feedback"
                        data-busy={pending}
                        role="status"
                        aria-live="polite"
                    >
                        {roomHint ? null : message ? (
                            <p className="account-message">{message}</p>
                        ) : (
                            !channelId && (
                                <p>
                                    Выберите голосовой канал и войдите в него в
                                    Discord.
                                </p>
                            )
                        )}
                    </div>
                </div>
                <div className="player-rail">
                    <aside
                        className="player-queue"
                        aria-label="Очередь и история"
                    >
                        <div className="section-heading queue-heading">
                            <h3>Очередь</h3>
                            <QueueHistory
                                snapshot={snapshot}
                                report={importReport}
                                canReplay={canReplay}
                                onReplay={replay}
                            />
                        </div>
                        <PlaylistPreviewPanel
                            key={`${guildId}:${channelId}:${session.csrfToken}`}
                            guildId={guildId}
                            csrfToken={session.csrfToken}
                            playback={snapshot}
                            online={canControl && !pending}
                            channelId={channelId}
                            onStartResult={reconcilePlaylistStart}
                            onQueueResult={reconcileBatch}
                            onAuthRequired={onAuthRequired}
                            onReport={setImportReport}
                        />
                        {snapshot && (
                            <QueuePanel
                                snapshot={snapshot}
                                online={connection !== "offline"}
                                disabled={!canControl || pending}
                                onCommand={(operation) =>
                                    run("queue", operation)
                                }
                            />
                        )}
                    </aside>
                </div>
            </div>
        </section>
    );
}
