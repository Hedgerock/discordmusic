"use client";

import { useEffect, useRef, useState } from "react";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { queueMessages } from "@discordmusic/web/i18n/queue-messages";
import ActionButton, { ActionIcon } from "@discordmusic/web/ui/action-button";
import TooltipButton, {
    OverflowText,
} from "@discordmusic/web/ui/tooltip-button";
import MusicMascot from "@discordmusic/web/ui/music-mascot";
import { TrackArtist } from "@discordmusic/web/features/player/track-source";
import QueueContributor from "@discordmusic/web/features/queue/queue-contributor";
import type { ImportHistory } from "@discordmusic/web/features/queue/import-history";
import type { BrowserPlayback } from "@discordmusic/web/api/playback";

function recentTracks(snapshot: BrowserPlayback | null) {
    const played = [...(snapshot?.history ?? [])].reverse();

    if (
        (snapshot?.state === "completed" || snapshot?.state === "waiting") &&
        snapshot.currentItemId &&
        snapshot.track
    ) {
        played.unshift({
            itemId: snapshot.currentItemId,
            trackReference: snapshot.track.trackReference,
            outcome: "completed",
            positionMs: snapshot.positionMs,
            ...(snapshot.currentAddedBy
                ? { addedBy: snapshot.currentAddedBy }
                : {}),
        });
    }

    return played.slice(0, 20);
}

export default function QueueHistory({
    snapshot,
    report,
    canReplay,
    onReplay,
}: {
    readonly snapshot: BrowserPlayback | null;
    readonly report: ImportHistory | null;
    readonly canReplay: boolean;
    readonly onReplay: (itemId: string, trackReference: string) => void;
}) {
    const [open, setOpen] = useState(false);

    const [tab, setTab] = useState<"played" | "excluded">("played");

    const dialog = useRef<HTMLDialogElement | null>(null);

    const heading = useRef<HTMLHeadingElement | null>(null);

    useEffect(() => {
        if (open && dialog.current && !dialog.current.open) {
            dialog.current.showModal();
            heading.current?.focus({ preventScroll: true });
        } else if (!open && dialog.current?.open) {
            dialog.current.close();
        }
    }, [open]);

    const { locale } = useLocale();

    const t = queueMessages[locale];
    const visibleHistory = recentTracks(snapshot);
    const empty =
        tab === "played" ? !visibleHistory.length : !report?.excluded.length;

    return (
        <>
            <span className="history-button">
                <ActionButton
                    label={t.report}
                    kind="history"
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    onClick={() => setOpen(true)}
                />
                {Boolean(report?.excluded.length) && (
                    <span
                        className="history-count"
                        aria-label={t.badge(report!.excluded.length)}
                    >
                        {report!.excluded.length}
                    </span>
                )}
            </span>
            <dialog
                ref={dialog}
                className="queue-history-dialog"
                aria-label={t.report}
                onClose={() => setOpen(false)}
                onCancel={() => setOpen(false)}
            >
                <div className="section-heading">
                    <h3 ref={heading} tabIndex={-1}>
                        {t.history}
                    </h3>
                    <ActionButton
                        label={t.close}
                        kind="clear"
                        onClick={() => setOpen(false)}
                    />
                </div>
                <div className="history-tabs" role="group" aria-label={t.tabs}>
                    <TooltipButton
                        label={`${t.played} (${visibleHistory.length}/20)`}
                        aria-pressed={tab === "played"}
                        onClick={() => setTab("played")}
                    >
                        <ActionIcon kind="history" />
                        {visibleHistory.length}/20
                    </TooltipButton>
                    <TooltipButton
                        label={`${t.excluded} (${report?.excluded.length ?? 0})`}
                        aria-pressed={tab === "excluded"}
                        onClick={() => setTab("excluded")}
                    >
                        <ActionIcon kind="excluded" />
                        {report?.excluded.length ?? 0}
                    </TooltipButton>
                </div>
                <div className="history-content" key={tab}>
                    {empty ? (
                        <div className="history-empty">
                            {open && (
                                <MusicMascot
                                    mood={
                                        tab === "played" ||
                                        report?.state === "failed" ||
                                        report?.state === "cancelled"
                                            ? "quiet"
                                            : report?.state === "completed"
                                              ? "happy"
                                              : "curious"
                                    }
                                />
                            )}
                            {tab === "played" ? (
                                <p>{t.noHistory}</p>
                            ) : report ? (
                                <>
                                    <p>{t.noExclusions}</p>
                                    <p>{report.summary}</p>
                                </>
                            ) : (
                                <p>{t.noImports}</p>
                            )}
                        </div>
                    ) : tab === "played" ? (
                        <ol
                            className="queue-list history-list"
                            aria-label={t.previous}
                        >
                            {visibleHistory.map((item) => {
                                const track = snapshot!.tracks.find(
                                    (value) =>
                                        value.trackReference ===
                                        item.trackReference,
                                )!;

                                return (
                                    <li
                                        key={item.itemId}
                                        className="queue-row queue-history"
                                    >
                                        <div className="queue-metadata">
                                            <OverflowText className="queue-title">
                                                {track.title}
                                            </OverflowText>
                                            <TrackArtist
                                                track={track}
                                                className="queue-artist"
                                            />
                                            <QueueContributor
                                                contributor={item.addedBy}
                                            />
                                        </div>
                                        <div className="history-row-actions">
                                            <span className="queue-outcome">
                                                {item.outcome === "completed"
                                                    ? t.completed
                                                    : item.outcome ===
                                                        "unavailable"
                                                      ? t.unavailable
                                                      : t.skipped}
                                            </span>
                                            {item.outcome === "completed" && (
                                                <ActionButton
                                                    label={t.replay(
                                                        track.title,
                                                    )}
                                                    kind="play"
                                                    disabled={!canReplay}
                                                    onClick={() => {
                                                        onReplay(
                                                            item.itemId,
                                                            item.trackReference,
                                                        );
                                                        setOpen(false);
                                                    }}
                                                />
                                            )}
                                        </div>
                                    </li>
                                );
                            })}
                        </ol>
                    ) : (
                        <div className="import-history">
                            <p>{report?.summary ?? t.noImports}</p>
                            <ol className="queue-list" aria-label={t.notAdded}>
                                {report?.excluded.map((item) => (
                                    <li key={item.position}>
                                        <strong>
                                            {item.position + 1}. {item.title}
                                        </strong>
                                        <p>{item.reason}</p>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    )}
                </div>
            </dialog>
        </>
    );
}
