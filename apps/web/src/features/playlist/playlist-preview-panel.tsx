"use client";

import { useId } from "react";
import type { Ref } from "react";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { playlistMessages } from "@discordmusic/web/i18n/playlist-messages";
import { queueMessages } from "@discordmusic/web/i18n/queue-messages";
import MusicLinkField from "@discordmusic/web/features/playlist/music-link-field";
import QueueHistory from "@discordmusic/web/features/queue/queue-history";
import { usePlaylistPreview } from "@discordmusic/web/features/playlist/hooks/use-playlist-preview";
import type { PlaylistContext } from "@discordmusic/web/features/playlist/hooks/use-playlist-preview";
import PlaylistSelection from "@discordmusic/web/features/playlist/playlist-selection";
import ActionButton, { ActionIcon } from "@discordmusic/web/ui/action-button";
import TooltipButton from "@discordmusic/web/ui/tooltip-button";
import BackgroundImportStatus from "@discordmusic/web/features/playlist/background-import-status";
import { upcomingQueueLimit } from "@discordmusic/web/api/playback";

export default function PlaylistPreviewPanel(
    context: PlaylistContext & {
        readonly linkInput: Ref<HTMLInputElement>;
        readonly canReplay: boolean;
        readonly onReplay: (itemId: string, trackReference: string) => void;
    },
) {
    const { locale } = useLocale();

    const model = usePlaylistPreview(context);

    return (
        <>
            <div className="section-heading queue-heading">
                <h3>{queueMessages[locale].title}</h3>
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
    readonly context: Pick<PlaylistContext, "playback" | "online"> & {
        readonly linkInput: Ref<HTMLInputElement>;
    };
    readonly model: ReturnType<typeof usePlaylistPreview>;
}) {
    const { playback, online } = context;

    const { locale } = useLocale();

    const inputId = useId();

    const t = playlistMessages[locale];

    const {
        selection,
        mode,
        sourceMode,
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
    const radioHint =
        sourceMode === "radio" &&
        !busy &&
        !notice &&
        !serverImport.hasLinkRequest &&
        !serverImport.error
            ? `${inputId}-radio`
            : undefined;
    const action = !autoAdd
        ? "search"
        : selection.canStart || playback?.state === "waiting"
          ? "play"
          : "add";

    return (
        <section className="playlist-preview" aria-label={t.preview}>
            <div className="section-heading source-heading">
                <h3 className="sr-only">{t.heading}</h3>
                <div
                    className="source-mode-switch"
                    role="group"
                    aria-label={t.source}
                >
                    {(
                        [
                            ["track", t.modes.track],
                            ["playlist", t.modes.playlist],
                            ["radio", t.modes.radio],
                        ] as const
                    ).map(([value, label]) => (
                        <TooltipButton
                            key={value}
                            label={label}
                            aria-pressed={mode === value}
                            disabled={importing}
                            onClick={() => changeMode(value)}
                        >
                            <ActionIcon kind={value} />
                        </TooltipButton>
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
                <label htmlFor={inputId}>{t.links[mode]}</label>
                <div className="playlist-input-row">
                    <MusicLinkField
                        inputRef={context.linkInput}
                        inputId={inputId}
                        radioHint={radioHint}
                        mode={mode}
                        url={url}
                        caption={model.caption}
                        disabled={importing}
                        onChange={changeUrl}
                    />
                    <ActionButton
                        label={t.submit[action][sourceMode]}
                        kind={action}
                        type="submit"
                        disabled={busy || !url.trim()}
                    />
                </div>
            </form>
            <div className="playlist-options">
                <label className="playlist-auto-add">
                    <input
                        type="checkbox"
                        aria-label={t.auto}
                        aria-describedby={`${inputId}-hint`}
                        checked={autoAdd}
                        disabled={loading || importing}
                        onChange={(event) => setAutoAdd(event.target.checked)}
                    />
                    {t.auto}
                    <span className="sr-only" id={`${inputId}-hint`}>
                        {t.autoHint}
                    </span>
                </label>
                <span className="playlist-queue-count" aria-label={t.queued}>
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
                {radioHint ? (
                    <p className="radio-notice" id={radioHint}>
                        {t.radioNotice}
                    </p>
                ) : loading ? (
                    <>
                        <p>{progress ?? t.loading}</p>
                        <ActionButton
                            label={t.cancel}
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
                />
            )}
        </section>
    );
}
