"use client";

import { useEffect, useRef, useState } from "react";

import QueueContributor from "@discordmusic/web/app/queue-contributor";
import { useQueueMotion } from "@discordmusic/web/hooks/use-queue-motion";

import type {
    BrowserPlayback,
    BrowserQueueItem,
    QueueOperation,
} from "@discordmusic/web/lib/playback";
import {
    formatPlaybackTime,
    upcomingQueueLimit,
} from "@discordmusic/web/lib/playback";

function Icon({
    kind,
}: {
    readonly kind: "move" | "remove" | "up" | "down" | "confirm";
}) {
    return (
        <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
            focusable="false"
        >
            {kind === "move" ? (
                <>
                    <path
                        d="M9 5h1m4 0h1M9 12h1m4 0h1M9 19h1m4 0h1"
                        strokeLinecap="round"
                    />
                </>
            ) : kind === "remove" ? (
                <path d="m6 6 12 12M6 18 18 6" />
            ) : kind === "confirm" ? (
                <path d="m5 12 4 4L19 6" />
            ) : (
                <path d={kind === "up" ? "m6 14 6-6 6 6" : "m6 10 6 6 6-6"} />
            )}
        </svg>
    );
}
interface Draft {
    itemId: string;
    version: number;
    sessionId: string;
    index: number;
    keyboard: boolean;
}
export default function QueuePanel({
    snapshot,
    disabled,
    online,
    onCommand,
}: {
    readonly snapshot: BrowserPlayback;
    readonly disabled: boolean;
    readonly online: boolean;
    readonly onCommand: (operation: QueueOperation) => Promise<boolean>;
}) {
    const [draft, setDraft] = useState<Draft | null>(null);

    const motion = useRef<HTMLDivElement | null>(null);

    useQueueMotion(
        motion,
        `${snapshot.runtimeId}:${snapshot.sessionId}`,
        snapshot.queueVersion,
    );

    const draftRef = useRef<Draft | null>(null);

    const updateDraft = (value: Draft | null) => {
        draftRef.current = value;
        setDraft(value);
    };

    const [notice, setNotice] = useState("");

    const handles = useRef(new Map<string, HTMLButtonElement>());

    const pendingFocus = useRef<string | null>(null);

    const heading = useRef<HTMLHeadingElement | null>(null);

    const restoreFocus = () => {
        const id = pendingFocus.current;

        if (!id) {
            return;
        }

        const target = handles.current.get(id);

        if (target && !target.disabled) {
            target.focus();
            pendingFocus.current = null;
        } else if (!target && !disabled) {
            heading.current?.focus();
            pendingFocus.current = null;
        }
    };
    const active = ["starting", "transitioning", "playing", "paused"].includes(
        snapshot.state,
    );

    useEffect(() => {
        if (
            draft &&
            (!online ||
                draft.version !== snapshot.queueVersion ||
                draft.sessionId !== snapshot.sessionId)
        ) {
            pendingFocus.current = draft.itemId;
            updateDraft(null);
            setNotice(
                "Очередь изменилась или связь потеряна. Перемещение отменено.",
            );
        }
    }, [draft, online, snapshot.queueVersion, snapshot.sessionId]);

    useEffect(() => {
        if (!disabled) {
            restoreFocus();
        }
    }, [disabled, snapshot.queueVersion]);

    const begin = (itemId: string, keyboard: boolean) => {
        if (disabled || !active) {
            return;
        }

        updateDraft({
            itemId,
            keyboard,
            index: snapshot.upcoming.findIndex((x) => x.itemId === itemId),
            version: snapshot.queueVersion,
            sessionId: snapshot.sessionId!,
        });
        setNotice("");
    };
    const cancel = () => {
        const id = draft?.itemId;

        updateDraft(null);
        setNotice("Перемещение отменено.");

        if (id) {
            handles.current.get(id)?.focus();
        }
    };
    const choose = (index: number) => {
        const current = draftRef.current;

        if (current) {
            updateDraft({
                ...current,
                index: Math.max(
                    0,
                    Math.min(snapshot.upcoming.length - 1, index),
                ),
            });
        }
    };
    const commit = async () => {
        const draft = draftRef.current;

        if (
            !draft ||
            disabled ||
            draft.version !== snapshot.queueVersion ||
            draft.sessionId !== snapshot.sessionId
        ) {
            return;
        }

        const id = draft.itemId;
        const rest = snapshot.upcoming.filter((x) => x.itemId !== id);
        const beforeItemId = rest[draft.index]?.itemId ?? null;

        updateDraft(null);
        setNotice("Ожидаем подтверждённый порядок…");
        const accepted = await onCommand({
            action: "move",
            itemId: id,
            beforeItemId,
            expectedQueueVersion: draft.version,
        });

        setNotice(
            accepted
                ? "Команда принята. Показан порядок сервера."
                : "Порядок не подтверждён. Проверьте состояние очереди.",
        );
        pendingFocus.current = id;
        restoreFocus();
    };
    const metadata = (item: BrowserQueueItem) =>
        snapshot.tracks.find((x) => x.trackReference === item.trackReference)!;
    const rowText = (item: BrowserQueueItem) => {
        const track = metadata(item);

        return (
            <div className="queue-metadata">
                <p className="queue-title">{track.title}</p>
                <p className="queue-artist">{track.artist}</p>
                <QueueContributor contributor={item.addedBy} />
                <details>
                    <summary>Подробнее</summary>
                    <p>{track.title}</p>
                    <p>{track.artist}</p>
                </details>
            </div>
        );
    };

    return (
        <div className="queue-panel" ref={motion}>
            <div className="queue-scroll">
                <h4 ref={heading} tabIndex={-1}>
                    {snapshot.state === "failed" ? "Не проиграно" : "Далее"}{" "}
                    <span>
                        ({snapshot.upcoming.length}/{upcomingQueueLimit})
                    </span>
                </h4>
                {!snapshot.upcoming.length ? (
                    <p className="queue-empty">Следующих треков пока нет.</p>
                ) : (
                    <ol className="queue-list" aria-label="Следующие треки">
                        {snapshot.upcoming.map((item, index) => (
                            <li
                                key={item.itemId}
                                data-item-id={item.itemId}
                                data-queue-motion-id={`upcoming:${item.itemId}`}
                                className={
                                    draft &&
                                    snapshot.upcoming.filter(
                                        (x) => x.itemId !== draft.itemId,
                                    )[draft.index]?.itemId === item.itemId
                                        ? "queue-row drop-before"
                                        : "queue-row"
                                }
                                onDragOver={(event) => {
                                    if (!draft || draft.keyboard || disabled) {
                                        return;
                                    }

                                    event.preventDefault();
                                    event.dataTransfer.dropEffect = "move";
                                    const rest = snapshot.upcoming.filter(
                                        (x) => x.itemId !== draft.itemId,
                                    );
                                    const at = rest.findIndex(
                                        (x) => x.itemId === item.itemId,
                                    );

                                    if (at >= 0) {
                                        choose(at);
                                    }
                                }}
                                onDrop={(event) => {
                                    event.preventDefault();

                                    if (
                                        draft &&
                                        !draft.keyboard &&
                                        event.dataTransfer.getData(
                                            "application/x-discord-music-item",
                                        ) === draft.itemId
                                    ) {
                                        void commit();
                                    }
                                }}
                            >
                                <span
                                    className="queue-number"
                                    aria-hidden="true"
                                >
                                    {index + 1}
                                </span>
                                {rowText(item)}
                                <span className="queue-duration">
                                    {formatPlaybackTime(
                                        metadata(item).durationSeconds * 1000,
                                    )}
                                </span>
                                <div className="queue-row-actions">
                                    <button
                                        className="queue-button"
                                        aria-label={`Переместить трек ${index + 1}: ${metadata(item).title}`}
                                        title="Переместить"
                                        disabled={
                                            disabled ||
                                            !active ||
                                            snapshot.upcoming.length < 2
                                        }
                                        ref={(element) => {
                                            if (element) {
                                                handles.current.set(
                                                    item.itemId,
                                                    element,
                                                );
                                            } else {
                                                handles.current.delete(
                                                    item.itemId,
                                                );
                                            }
                                        }}
                                        draggable={
                                            !disabled &&
                                            active &&
                                            snapshot.upcoming.length > 1
                                        }
                                        onDragStart={(event) => {
                                            begin(item.itemId, false);
                                            event.dataTransfer.setData(
                                                "application/x-discord-music-item",
                                                item.itemId,
                                            );
                                            event.dataTransfer.effectAllowed =
                                                "move";
                                        }}
                                        onDragEnd={() => {
                                            if (!draftRef.current?.keyboard) {
                                                updateDraft(null);
                                            }
                                        }}
                                        onClick={() => begin(item.itemId, true)}
                                        onKeyDown={(event) => {
                                            if (
                                                !draft?.keyboard ||
                                                draft.itemId !== item.itemId
                                            ) {
                                                return;
                                            }

                                            if (
                                                [
                                                    "ArrowUp",
                                                    "ArrowDown",
                                                    "Home",
                                                    "End",
                                                    "Enter",
                                                    "Escape",
                                                ].includes(event.key)
                                            ) {
                                                event.preventDefault();
                                            }

                                            if (event.key === "ArrowUp") {
                                                choose(draft.index - 1);
                                            } else if (
                                                event.key === "ArrowDown"
                                            ) {
                                                choose(draft.index + 1);
                                            } else if (event.key === "Home") {
                                                choose(0);
                                            } else if (event.key === "End") {
                                                choose(
                                                    snapshot.upcoming.length -
                                                        1,
                                                );
                                            } else if (event.key === "Escape") {
                                                cancel();
                                            } else if (event.key === "Enter") {
                                                void commit();
                                            }
                                        }}
                                    >
                                        <Icon kind="move" />
                                    </button>
                                    <button
                                        className="queue-button"
                                        aria-label={`Удалить трек ${index + 1}: ${metadata(item).title}`}
                                        title="Удалить"
                                        disabled={disabled || !active}
                                        onClick={() => {
                                            void onCommand({
                                                action: "remove",
                                                itemId: item.itemId,
                                            });
                                        }}
                                    >
                                        <Icon kind="remove" />
                                    </button>
                                </div>
                            </li>
                        ))}
                    </ol>
                )}
                {draft && !draft.keyboard && (
                    <div
                        className="queue-drop-end"
                        onDragOver={(event) => {
                            event.preventDefault();
                            choose(snapshot.upcoming.length - 1);
                        }}
                        onDrop={(event) => {
                            event.preventDefault();

                            if (
                                event.dataTransfer.getData(
                                    "application/x-discord-music-item",
                                ) === draft.itemId
                            ) {
                                void commit();
                            }
                        }}
                    >
                        В конец очереди
                    </div>
                )}
                {draft?.keyboard && (
                    <div className="queue-move" aria-label="Перемещение трека">
                        <p aria-live="polite">
                            Предварительная позиция {draft.index + 1} из{" "}
                            {snapshot.upcoming.length}. Стрелки — выбор, Enter —
                            подтвердить, Escape — отменить.
                        </p>
                        <div className="queue-row-actions">
                            <button
                                className="queue-button"
                                aria-label="Выше"
                                disabled={disabled || draft.index === 0}
                                onClick={() => choose(draft.index - 1)}
                            >
                                <Icon kind="up" />
                            </button>
                            <button
                                className="queue-button"
                                aria-label="Ниже"
                                disabled={
                                    disabled ||
                                    draft.index === snapshot.upcoming.length - 1
                                }
                                onClick={() => choose(draft.index + 1)}
                            >
                                <Icon kind="down" />
                            </button>
                            <button
                                className="queue-button"
                                aria-label="Подтвердить перемещение"
                                disabled={disabled}
                                onClick={() => {
                                    void commit();
                                }}
                            >
                                <Icon kind="confirm" />
                            </button>
                            <button
                                className="queue-button"
                                aria-label="Отменить перемещение"
                                onClick={cancel}
                            >
                                <Icon kind="remove" />
                            </button>
                        </div>
                    </div>
                )}
                <h4>
                    Ранее <span>({snapshot.history.length}/20)</span>
                </h4>
                {!snapshot.history.length ? (
                    <p className="queue-empty">Предыдущих треков пока нет.</p>
                ) : (
                    <ol className="queue-list" aria-label="Предыдущие треки">
                        {[...snapshot.history].reverse().map((item) => (
                            <li
                                className="queue-row queue-history"
                                key={item.itemId}
                                data-queue-motion-id={`history:${item.itemId}`}
                            >
                                {rowText(item)}
                                <span className="queue-duration">
                                    {item.outcome === "completed"
                                        ? "Завершён"
                                        : item.outcome === "unavailable"
                                          ? "Недоступен"
                                          : "Пропущен"}
                                </span>
                            </li>
                        ))}
                    </ol>
                )}
            </div>
            <div className="queue-feedback" role="status" aria-live="polite">
                {notice && <p className="queue-notice">{notice}</p>}
            </div>
        </div>
    );
}
