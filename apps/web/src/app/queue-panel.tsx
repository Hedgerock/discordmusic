"use client";

import { useEffect, useRef, useState } from "react";

import { hasActiveQueue } from "@discordmusic/web/lib/automatic-import";
import QueueContributor from "@discordmusic/web/app/queue-contributor";
import MusicMascot from "@discordmusic/web/app/music-mascot";
import TooltipButton from "@discordmusic/web/app/tooltip-button";
import { ActionIcon } from "@discordmusic/web/app/action-button";
import { useQueueMotion } from "@discordmusic/web/hooks/use-queue-motion";
import { usePointerQueue } from "@discordmusic/web/hooks/use-pointer-queue";
import type {
    BrowserPlayback,
    BrowserQueueItem,
    QueueOperation,
} from "@discordmusic/web/lib/playback";
import { formatPlaybackTime } from "@discordmusic/web/lib/playback";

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

    const draftRef = useRef<Draft | null>(null);

    const motion = useRef<HTMLDivElement | null>(null);

    const [notice, setNotice] = useState("");

    const pendingFocus = useRef<string | null>(null);

    const heading = useRef<HTMLHeadingElement | null>(null);

    useQueueMotion(
        motion,
        `${snapshot.runtimeId}:${snapshot.sessionId}`,
        `${snapshot.queueVersion}:${draft?.itemId}:${draft?.index}`,
    );

    const updateDraft = (value: Draft | null) => {
        draftRef.current = value;
        setDraft(value);
    };
    const restoreFocus = () => {
        const id = pendingFocus.current;

        if (!id || disabled) {
            return;
        }

        const target = motion.current?.querySelector<HTMLButtonElement>(
            `[data-move-id="${id}"]`,
        );

        if (target && !target.disabled) {
            target.focus({ preventScroll: true });
            pendingFocus.current = null;
        } else if (!target) {
            heading.current?.focus({ preventScroll: true });
            pendingFocus.current = null;
        }
    };
    const active = hasActiveQueue(snapshot);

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
        restoreFocus();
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
        const id = draftRef.current?.itemId;

        updateDraft(null);
        setNotice("Перемещение отменено.");

        if (id) {
            pendingFocus.current = id;
            restoreFocus();
        }
    };
    const choose = (index: number) => {
        const current = draftRef.current;
        const next = Math.max(0, Math.min(snapshot.upcoming.length - 1, index));

        if (current && current.index !== next) {
            updateDraft({ ...current, index: next });
        }
    };
    const commit = async () => {
        const current = draftRef.current;

        if (
            !current ||
            disabled ||
            current.version !== snapshot.queueVersion ||
            current.sessionId !== snapshot.sessionId
        ) {
            return;
        }

        const id = current.itemId;
        const rest = snapshot.upcoming.filter((x) => x.itemId !== id);

        updateDraft(null);

        if (
            snapshot.upcoming.findIndex((x) => x.itemId === id) ===
            current.index
        ) {
            return;
        }

        setNotice("Ожидаем подтверждённый порядок…");
        const accepted = await onCommand({
            action: "move",
            itemId: id,
            beforeItemId: rest[current.index]?.itemId ?? null,
            expectedQueueVersion: current.version,
        });

        setNotice(
            accepted
                ? "Порядок обновлён."
                : "Порядок не подтверждён. Проверьте состояние очереди.",
        );
        pendingFocus.current = id;
        restoreFocus();
    };

    const pointerStart = usePointerQueue(
        motion,
        `${snapshot.runtimeId}:${snapshot.sessionId}:${snapshot.queueVersion}`,
        !disabled && active && online,
        {
            start: (id) => begin(id, false),
            move: choose,
            drop: () => {
                void commit();
            },
            cancel,
        },
    );

    const metadata = (item: BrowserQueueItem) =>
        snapshot.tracks.find((x) => x.trackReference === item.trackReference)!;
    const order = snapshot.upcoming.filter((x) => x.itemId !== draft?.itemId);

    if (draft) {
        const moving = snapshot.upcoming.find((x) => x.itemId === draft.itemId);

        if (moving) {
            order.splice(draft.index, 0, moving);
        }
    }

    const activate = (itemId: string) => {
        if (snapshot.currentItemId) {
            void onCommand({ action: "activate", itemId });
        }
    };

    return (
        <div className="queue-panel" ref={motion}>
            <h4 className="sr-only" ref={heading} tabIndex={-1}>
                Следующие треки
            </h4>
            <div className="queue-scroll">
                {!snapshot.upcoming.length ? (
                    <div className="queue-empty">
                        {online && (
                            <MusicMascot
                                mood={
                                    snapshot.state === "playing"
                                        ? "listening"
                                        : snapshot.state === "failed"
                                          ? "quiet"
                                          : "curious"
                                }
                            />
                        )}
                        <p>Следующих треков пока нет.</p>
                    </div>
                ) : (
                    <ol className="queue-list" aria-label="Следующие треки">
                        {snapshot.upcoming.map((item, index) => {
                            const track = metadata(item);
                            const moving = draft?.itemId === item.itemId;

                            return (
                                <li
                                    key={item.itemId}
                                    data-item-id={item.itemId}
                                    data-queue-motion-id={`upcoming:${item.itemId}`}
                                    className={`queue-row${moving ? " queue-drag-slot" : ""}`}
                                    style={{
                                        order: order.findIndex(
                                            (x) => x.itemId === item.itemId,
                                        ),
                                    }}
                                >
                                    <div className="queue-row-leading">
                                        <TooltipButton
                                            label={`Включить трек ${index + 1}: ${track.title}`}
                                            className="queue-button queue-play"
                                            disabled={
                                                disabled ||
                                                !active ||
                                                !["playing", "paused"].includes(
                                                    snapshot.state,
                                                ) ||
                                                Boolean(draft)
                                            }
                                            onClick={() =>
                                                activate(item.itemId)
                                            }
                                        >
                                            <ActionIcon kind="play" />
                                        </TooltipButton>
                                        <span
                                            className="queue-number"
                                            aria-hidden="true"
                                        >
                                            {order.findIndex(
                                                (x) => x.itemId === item.itemId,
                                            ) + 1}
                                        </span>
                                    </div>
                                    <div className="queue-metadata">
                                        <TooltipButton
                                            label={track.title}
                                            className="queue-title"
                                            disabled={
                                                disabled ||
                                                !active ||
                                                !["playing", "paused"].includes(
                                                    snapshot.state,
                                                ) ||
                                                Boolean(draft)
                                            }
                                            onClick={() =>
                                                activate(item.itemId)
                                            }
                                        >
                                            {track.title}
                                        </TooltipButton>
                                        <p
                                            className="queue-artist"
                                            title={track.artist}
                                        >
                                            {track.artist}
                                        </p>
                                        <QueueContributor
                                            contributor={item.addedBy}
                                        />
                                        <details>
                                            <summary>Подробнее</summary>
                                            <p>{track.attribution}</p>
                                        </details>
                                    </div>
                                    <span className="queue-duration">
                                        {formatPlaybackTime(
                                            track.durationSeconds * 1000,
                                        )}
                                    </span>
                                    <div className="queue-row-actions">
                                        <TooltipButton
                                            label={`Переместить трек ${index + 1}: ${track.title}`}
                                            className="queue-button queue-grip"
                                            data-move-id={item.itemId}
                                            disabled={
                                                disabled ||
                                                !active ||
                                                snapshot.upcoming.length < 2
                                            }
                                            aria-pressed={moving}
                                            onPointerDown={(event) =>
                                                pointerStart(event, item.itemId)
                                            }
                                            onClick={(event) => {
                                                if (event.detail === 0) {
                                                    begin(item.itemId, true);
                                                }
                                            }}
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
                                                        " ",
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
                                                } else if (
                                                    event.key === "Home"
                                                ) {
                                                    choose(0);
                                                } else if (
                                                    event.key === "End"
                                                ) {
                                                    choose(
                                                        snapshot.upcoming
                                                            .length - 1,
                                                    );
                                                } else if (
                                                    event.key === "Escape"
                                                ) {
                                                    cancel();
                                                } else if (
                                                    event.key === "Enter" ||
                                                    event.key === " "
                                                ) {
                                                    void commit();
                                                }
                                            }}
                                        >
                                            <svg
                                                viewBox="0 0 24 24"
                                                width="20"
                                                height="20"
                                                fill="currentColor"
                                                aria-hidden="true"
                                            >
                                                <path d="M8 4h3v3H8zm5 0h3v3h-3zM8 10h3v3H8zm5 0h3v3h-3zM8 16h3v3H8zm5 0h3v3h-3z" />
                                            </svg>
                                        </TooltipButton>
                                        <TooltipButton
                                            label={`Удалить трек ${index + 1}: ${track.title}`}
                                            className="queue-button"
                                            disabled={
                                                disabled ||
                                                !active ||
                                                Boolean(draft)
                                            }
                                            onClick={() => {
                                                void onCommand({
                                                    action: "remove",
                                                    itemId: item.itemId,
                                                });
                                            }}
                                        >
                                            <ActionIcon kind="clear" />
                                        </TooltipButton>
                                    </div>
                                </li>
                            );
                        })}
                    </ol>
                )}
            </div>
            {draft?.keyboard && (
                <div className="queue-move" aria-label="Перемещение трека">
                    <p aria-live="polite">
                        Предварительная позиция {draft.index + 1} из{" "}
                        {snapshot.upcoming.length}. Стрелки — выбор, Enter —
                        подтвердить, Escape — отменить.
                    </p>
                    <button
                        type="button"
                        onClick={() => {
                            void commit();
                        }}
                    >
                        Подтвердить перемещение
                    </button>
                    <button type="button" onClick={cancel}>
                        Отменить перемещение
                    </button>
                </div>
            )}
            <div
                className="queue-feedback sr-only"
                role="status"
                aria-live="polite"
            >
                {notice}
            </div>
        </div>
    );
}
