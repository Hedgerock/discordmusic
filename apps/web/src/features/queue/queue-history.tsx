"use client";

import { useEffect, useRef, useState } from "react";

import ActionButton from "@discordmusic/web/ui/action-button";
import MusicMascot from "@discordmusic/web/ui/music-mascot";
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

    useEffect(() => {
        if (open && dialog.current && !dialog.current.open) {
            dialog.current.showModal();
        } else if (!open && dialog.current?.open) {
            dialog.current.close();
        }
    }, [open]);

    const visibleHistory = recentTracks(snapshot);
    const empty =
        tab === "played" ? !visibleHistory.length : !report?.excluded.length;

    return (
        <>
            <span className="history-button">
                <ActionButton
                    label="История и отчёт добавления"
                    kind="history"
                    aria-expanded={open}
                    onClick={() => setOpen(true)}
                />
                {Boolean(report?.excluded.length) && (
                    <span
                        className="history-count"
                        aria-label={`Не добавлено: ${report!.excluded.length}`}
                    >
                        {report!.excluded.length}
                    </span>
                )}
            </span>
            <dialog
                ref={dialog}
                className="queue-history-dialog"
                aria-label="История и отчёт добавления"
                onClose={() => setOpen(false)}
                onCancel={() => setOpen(false)}
            >
                <div className="section-heading">
                    <h3>История</h3>
                    <ActionButton
                        label="Закрыть историю"
                        kind="clear"
                        onClick={() => setOpen(false)}
                    />
                </div>
                <div
                    className="history-tabs"
                    role="group"
                    aria-label="Раздел истории"
                >
                    <button
                        type="button"
                        aria-pressed={tab === "played"}
                        onClick={() => setTab("played")}
                    >
                        Ранее ({visibleHistory.length}/20)
                    </button>
                    <button
                        type="button"
                        aria-pressed={tab === "excluded"}
                        onClick={() => setTab("excluded")}
                    >
                        Не добавлено ({report?.excluded.length ?? 0})
                    </button>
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
                                <p>Предыдущих треков пока нет.</p>
                            ) : report ? (
                                <>
                                    <p>Исключённых треков нет.</p>
                                    <p>{report.summary}</p>
                                </>
                            ) : (
                                <p>Добавлений пока нет.</p>
                            )}
                        </div>
                    ) : tab === "played" ? (
                        <ol
                            className="queue-list history-list"
                            aria-label="Предыдущие треки"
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
                                            <p
                                                className="queue-title"
                                                title={track.title}
                                            >
                                                {track.title}
                                            </p>
                                            <p className="queue-artist">
                                                {track.artist}
                                            </p>
                                            <QueueContributor
                                                contributor={item.addedBy}
                                            />
                                        </div>
                                        <div className="history-row-actions">
                                            <span className="queue-outcome">
                                                {item.outcome === "completed"
                                                    ? "Завершён"
                                                    : item.outcome ===
                                                        "unavailable"
                                                      ? "Недоступен"
                                                      : "Пропущен"}
                                            </span>
                                            {item.outcome === "completed" && (
                                                <ActionButton
                                                    label={`Сыграть снова: ${track.title}`}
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
                            <p>{report?.summary ?? "Добавлений пока нет."}</p>
                            <ol
                                className="queue-list"
                                aria-label="Не добавленные треки"
                            >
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
