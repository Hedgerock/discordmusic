"use client";

import { useId } from "react";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { queueMessages } from "@discordmusic/web/i18n/queue-messages";
import { useQueueReorder } from "@discordmusic/web/features/queue/hooks/use-queue-reorder";
import type { QueueOptions } from "@discordmusic/web/features/queue/hooks/use-queue-reorder";
import { hasActiveQueue } from "@discordmusic/web/features/queue/active-queue";
import {
    TrackArtist,
    TrackSource,
} from "@discordmusic/web/features/player/track-source";
import QueueContributor from "@discordmusic/web/features/queue/queue-contributor";
import QueueMoveControls from "@discordmusic/web/features/queue/queue-move-controls";
import MusicMascot from "@discordmusic/web/ui/music-mascot";
import TooltipButton from "@discordmusic/web/ui/tooltip-button";
import { ActionIcon } from "@discordmusic/web/ui/action-button";
import type {
    BrowserPlayback,
    BrowserQueueItem,
} from "@discordmusic/web/api/playback";
import { formatPlaybackTime } from "@discordmusic/web/api/playback";

function QueueRow({
    item,
    track,
    index,
    position,
    moving,
    locked,
    canMove,
    canPlay,
    grip,
    onCommand,
}: {
    readonly item: BrowserQueueItem;
    readonly track: BrowserPlayback["tracks"][number];
    readonly index: number;
    readonly position: number;
    readonly moving: "pointer" | "keyboard" | null;
    readonly locked: boolean;
    readonly canMove: boolean;
    readonly canPlay: boolean;
    readonly grip: ReturnType<typeof useQueueReorder>["grip"];
    readonly onCommand: QueueOptions["onCommand"];
}) {
    const { locale } = useLocale();

    const t = queueMessages[locale];
    const isVideo = track.trackReference.startsWith("youtube:");
    const { pointerStart, begin, handleKey, commit } = grip;
    const editing = moving === "keyboard";
    const activate = () => {
        void onCommand({ action: "activate", itemId: item.itemId });
    };

    return (
        <li
            data-item-id={item.itemId}
            data-queue-motion-id={`upcoming:${item.itemId}`}
            className={
                moving === "keyboard"
                    ? "queue-row queue-keyboard-slot"
                    : moving
                      ? "queue-row queue-drag-slot"
                      : "queue-row"
            }

            style={{ order: position }}
        >
            <div className="queue-row-leading">
                <TooltipButton
                    label={t.play(index + 1, track.title)}
                    className="queue-button queue-play"

                    disabled={!canPlay}
                    onClick={activate}
                >
                    <ActionIcon kind="play" />
                </TooltipButton>
                <span className="queue-number" aria-hidden="true">
                    {position + 1}
                </span>
            </div>
            <div className="queue-metadata">
                <TooltipButton
                    label={t.playNow(track.title)}
                    className="queue-title"

                    disabled={!canPlay}
                    onClick={activate}
                >
                    {track.title}
                </TooltipButton>
                <TrackArtist track={track} className="queue-artist" />
                <QueueContributor contributor={item.addedBy} />
                {!isVideo && <TrackSource track={track} details={t.details} />}
            </div>
            <span className="queue-duration">
                {formatPlaybackTime(track.durationSeconds * 1000)}
            </span>
            <div className="queue-row-actions">
                {isVideo && <TrackSource track={track} preferLeft />}
                <TooltipButton
                    label={t.move(index + 1, track.title)}
                    tooltipContent={
                        moving === "keyboard" ? t.moveKeys : t.moveHint
                    }
                    className="queue-button queue-grip"
                    waitForMouseMove
                    data-move-id={item.itemId}

                    disabled={!canMove}
                    aria-keyshortcuts="Space Enter"
                    aria-pressed={Boolean(moving)}
                    onPointerDown={(event) => pointerStart(event, item.itemId)}
                    onClick={(event) => {
                        if (event.detail === 0) {
                            begin(item.itemId, true);
                        }
                    }}

                    onKeyDown={(event) => handleKey(event, item.itemId)}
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
                    label={
                        editing
                            ? t.applyPosition(position + 1)
                            : t.edit(index + 1, track.title)
                    }
                    tooltipContent={editing ? t.moveKeys : t.editHint}
                    className="queue-button queue-edit"
                    waitForMouseMove
                    disabled={!canMove || moving === "pointer"}
                    aria-keyshortcuts="Space Enter"
                    onClick={() => {
                        if (editing) {
                            void commit();
                        } else {
                            begin(item.itemId, true);
                        }
                    }}
                    onKeyDown={(event) => handleKey(event, item.itemId)}
                >
                    <ActionIcon kind={editing ? "confirm" : "edit"} />
                </TooltipButton>
                <TooltipButton
                    label={t.remove(index + 1, track.title)}
                    className="queue-button queue-remove"
                    waitForMouseMove
                    disabled={locked}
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
}
export default function QueuePanel(options: QueueOptions) {
    const { locale } = useLocale();

    const t = queueMessages[locale];
    const { snapshot, disabled, online } = options;

    const headingId = useId();

    const { motion, runRowCommand, notice, draft, positions, moveByKey, grip } =
        useQueueReorder(options);

    const tracks = new Map(
        snapshot.tracks.map((track) => [track.trackReference, track]),
    );
    const editable = !disabled && hasActiveQueue(snapshot);
    const locked = !editable || Boolean(draft);
    const canPlay =
        !locked &&
        Boolean(snapshot.currentItemId) &&
        ["playing", "paused"].includes(snapshot.state);

    return (
        <div className="queue-panel" ref={motion}>
            <h4 className="sr-only" id={headingId}>
                {t.upcoming}
            </h4>
            <div
                className="queue-scroll"
                role="group"
                aria-labelledby={headingId}
                tabIndex={-1}
                onKeyDown={(event) => {
                    if (
                        event.key === " " &&
                        event.target instanceof Element &&
                        !event.target.closest(
                            "button, input, select, textarea, summary, [contenteditable]",
                        )
                    ) {
                        event.preventDefault();
                    }
                }}
            >
                {!snapshot.upcoming.length ? (
                    <div className="queue-empty">
                        {snapshot.state !== "idle" && (
                            <MusicMascot
                                mood={
                                    !online || snapshot.state === "failed"
                                        ? "quiet"
                                        : snapshot.state === "playing"
                                          ? "listening"
                                          : "curious"
                                }
                            />
                        )}
                        <p>{t.empty}</p>
                    </div>
                ) : (
                    <ol className="queue-list" aria-label={t.upcoming}>
                        {snapshot.upcoming.map((item, index) => (
                            <QueueRow
                                key={item.itemId}
                                item={item}
                                track={tracks.get(item.trackReference)!}
                                index={index}
                                position={positions.get(item.itemId) ?? index}
                                moving={
                                    draft?.itemId === item.itemId
                                        ? draft.keyboard
                                            ? "keyboard"
                                            : "pointer"
                                        : null
                                }
                                locked={locked}
                                canMove={
                                    editable &&
                                    snapshot.upcoming.length >= 2 &&
                                    (!draft || draft.itemId === item.itemId)
                                }
                                canPlay={canPlay}
                                grip={grip}
                                onCommand={runRowCommand}
                            />
                        ))}
                    </ol>
                )}
            </div>
            {draft?.keyboard && (
                <QueueMoveControls
                    index={draft.index}
                    count={snapshot.upcoming.length}
                    move={moveByKey}
                    onKeyDown={grip.handleKey}
                />
            )}
            <div
                className="queue-feedback sr-only"
                role="status"
                aria-live="polite"
            >
                {notice && t.notices[notice]}
            </div>
        </div>
    );
}
