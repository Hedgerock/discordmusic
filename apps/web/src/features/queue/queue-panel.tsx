"use client";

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
    readonly moving: boolean;
    readonly locked: boolean;
    readonly canMove: boolean;
    readonly canPlay: boolean;
    readonly grip: ReturnType<typeof useQueueReorder>["grip"];
    readonly onCommand: QueueOptions["onCommand"];
}) {
    const { locale } = useLocale();

    const t = queueMessages[locale];
    const isVideo = track.trackReference.startsWith("youtube:");
    const { pointerStart, begin, handleKey } = grip;
    const activate = () => {
        void onCommand({ action: "activate", itemId: item.itemId });
    };

    return (
        <li
            data-item-id={item.itemId}
            data-queue-motion-id={`upcoming:${item.itemId}`}
            className={`queue-row${moving ? " queue-drag-slot" : ""}`}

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
                    className="queue-button queue-grip"
                    data-move-id={item.itemId}

                    disabled={!canMove}
                    aria-pressed={moving}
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
                    label={t.remove(index + 1, track.title)}
                    className="queue-button"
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
    const { snapshot, disabled, online, onCommand } = options;

    const { motion, heading, notice, draft, positions, commit, cancel, grip } =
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
            <h4 className="sr-only" ref={heading} tabIndex={-1}>
                {t.upcoming}
            </h4>
            <div className="queue-scroll">
                {!snapshot.upcoming.length ? (
                    <div className="queue-empty">
                        {online && snapshot.state !== "idle" && (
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
                                moving={draft?.itemId === item.itemId}
                                locked={locked}
                                canMove={
                                    editable && snapshot.upcoming.length >= 2
                                }
                                canPlay={canPlay}
                                grip={grip}
                                onCommand={onCommand}
                            />
                        ))}
                    </ol>
                )}
            </div>
            {draft?.keyboard && (
                <div className="queue-move" aria-label={t.moving}>
                    <p aria-live="polite">
                        {t.position(draft.index + 1, snapshot.upcoming.length)}
                    </p>
                    <button
                        type="button"
                        onClick={() => {
                            void commit();
                        }}
                    >
                        {t.confirm}
                    </button>
                    <button type="button" onClick={cancel}>
                        {t.cancel}
                    </button>
                </div>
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
