"use client";

import { useId } from "react";

import QueueHistory from "@discordmusic/web/app/queue-history";
import { usePlaylistPreview } from "@discordmusic/web/hooks/use-playlist-preview";
import type { PlaylistContext } from "@discordmusic/web/hooks/use-playlist-preview";
import PlaylistSelection from "@discordmusic/web/app/playlist-selection";
import ActionButton from "@discordmusic/web/app/action-button";
import BackgroundImportStatus from "@discordmusic/web/app/background-import-status";
import { upcomingQueueLimit } from "@discordmusic/web/lib/playback";

const radioNotice =
    "Подборка YouTube без учётной записи может отличаться от вашего микса.";

export default function PlaylistPreviewPanel(
    context: PlaylistContext & {
        readonly canReplay: boolean;
        readonly onReplay: (itemId: string, trackReference: string) => void;
    },
) {
    const model = usePlaylistPreview(context);

    return (
        <>
            <div className="section-heading queue-heading">
                <h3>Очередь</h3>
                <QueueHistory
                    snapshot={context.playback}
                    report={model.report}
                    canReplay={context.canReplay}
                    onReplay={context.onReplay}
                />
            </div>

            <PlaylistForm context={context} model={model} />
        </>
    );
}

function PlaylistForm({
    context,
    model,
}: {
    readonly context: Pick<PlaylistContext, "playback" | "online">;
    readonly model: ReturnType<typeof usePlaylistPreview>;
}) {
    const { playback, online } = context;

    const inputId = useId();

    const {
        selection,
        mode,
        url,
        autoAdd,
        loading,
        progress,
        busy,
        notice,
        serverImport,
        showServerStatus,
        changeMode,
        changeUrl,
        setAutoAdd,
        preview,
        cancelSearch,
    } = model;

    const { importing, manualOpen, result } = selection;

    return (
        <section
            className="playlist-preview"
            aria-label="Предпросмотр плейлиста"
        >
            <div className="section-heading source-heading">
                <h3 className="sr-only">Добавление музыки по ссылке</h3>
                <div
                    className="source-mode-switch"
                    role="group"
                    aria-label="Источник музыки"
                >
                    {(
                        [
                            ["track", "Трек"],
                            ["playlist", "Плейлист"],
                            ["radio", "Радио"],
                        ] as const
                    ).map(([value, label]) => (
                        <button
                            type="button"
                            key={value}
                            aria-pressed={mode === value}
                            disabled={importing}
                            onClick={() => changeMode(value)}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </div>
            <form
                aria-busy={busy}
                onSubmit={(event) => {
                    event.preventDefault();
                    void preview();
                }}
            >
                <label htmlFor={inputId}>
                    {mode === "track"
                        ? "Ссылка на трек YouTube"
                        : mode === "radio"
                          ? "Ссылка на радиомикс YouTube"
                          : "Ссылка на плейлист YouTube"}
                </label>
                <div className="playlist-input-row">
                    <input
                        id={inputId}
                        type="url"
                        required
                        maxLength={2048}
                        value={url}
                        disabled={importing}
                        placeholder={
                            mode === "playlist"
                                ? "https://www.youtube.com/playlist?list=…"
                                : mode === "radio"
                                  ? "https://www.youtube.com/playlist?list=RD…"
                                  : "https://www.youtube.com/watch?v=…"
                        }
                        onChange={(event) => changeUrl(event.target.value)}
                    />
                    <ActionButton
                        label="Показать треки"
                        kind="search"
                        type="submit"
                        disabled={busy || !url.trim()}
                    />
                </div>
            </form>
            <div className="playlist-options">
                <label className="playlist-auto-add">
                    <input
                        type="checkbox"
                        aria-label="Добавлять сразу"
                        checked={autoAdd}
                        disabled={loading || importing}
                        onChange={(event) => setAutoAdd(event.target.checked)}
                    />
                    Добавлять сразу
                    <span className="sr-only">
                        : после поиска добавляются доступные треки, которые
                        помещаются в очередь
                    </span>
                </label>
                <span
                    className="playlist-queue-count"
                    aria-label="Треков в очереди"
                >
                    {playback?.upcoming.length ?? 0}/{upcomingQueueLimit}
                </span>
            </div>
            <div
                className="playlist-feedback"
                role="status"
                aria-live="polite"
                aria-atomic="true"
                data-busy={busy}
            >
                {loading ? (
                    <>
                        <p>{progress ?? "Получаем список треков…"}</p>
                        <ActionButton
                            label="Отменить проверку"
                            kind="cancel"
                            onClick={cancelSearch}
                        />
                    </>
                ) : !importing && showServerStatus ? (
                    <BackgroundImportStatus
                        operation={serverImport.operation}
                        error={serverImport.error}
                        mutating={serverImport.mutating}
                        running={serverImport.running}
                        onCancel={() => {
                            void serverImport.cancel();
                        }}
                    />
                ) : notice ? (
                    <p>{notice}</p>
                ) : mode === "radio" && !result ? (
                    <p>{radioNotice}</p>
                ) : null}
            </div>
            {manualOpen && result && (
                <PlaylistSelection
                    inputId={inputId}
                    selection={selection}
                    result={result}
                    online={online}
                    loading={loading}
                    onExtend={() => void preview(true)}
                    radioNotice={radioNotice}
                />
            )}
        </section>
    );
}
