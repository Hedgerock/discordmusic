import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { playlistMessages } from "@discordmusic/web/i18n/playlist-messages";
import { importExclusionReason } from "@discordmusic/web/i18n/playlist-errors";
import type { usePlaylistSelection } from "@discordmusic/web/features/playlist/hooks/use-playlist-selection";
import ActionButton from "@discordmusic/web/ui/action-button";
import MusicMascot from "@discordmusic/web/ui/music-mascot";
import { OverflowText } from "@discordmusic/web/ui/tooltip-button";
import { playlistPreviewLimit } from "@discordmusic/web/api/playlist-preview";
import type { BrowserPlaylistPreview } from "@discordmusic/web/api/playlist-preview";

export default function PlaylistSelection({
    inputId,
    selection,
    result,
    online,
    loading,
    onExtend,
}: {
    readonly inputId: string;
    readonly selection: ReturnType<typeof usePlaylistSelection>;
    readonly result: BrowserPlaylistPreview;
    readonly online: boolean;
    readonly loading: boolean;
    readonly onExtend: () => void;
}) {
    const { locale } = useLocale();

    const t = playlistMessages[locale];
    const {
        chosen,
        excluded,
        canAppend,
        canStart,
        remaining,
        importing,
        toggle,
        close,
        submit,
    } = selection;
    const unavailable = result.items.filter(
        (item) => item.status === "unavailable",
    ).length;
    const available = result.items.filter(
        (item) => item.status === "admitted",
    ).length;

    return (
        <section className="playlist-selection" aria-label={t.selection}>
            <div className="selection-heading">
                <h3>{t.select}</h3>
                <ActionButton label={t.close} kind="cancel" onClick={close} />
            </div>
            <div className="playlist-result-area">
                {excluded.length > 0 && (
                    <details className="playlist-capacity-report">
                        <summary>{t.capacity(excluded.length)}</summary>
                        <ol>
                            {excluded.map((item) => (
                                <li key={item.position}>
                                    {item.position + 1}. {item.title}
                                </li>
                            ))}
                        </ol>
                    </details>
                )}
                <div className="playlist-result-summary">
                    {unavailable > 0 && <p>{t.rejected(unavailable)}</p>}
                    <p>{t.availability(result.items.length, available)}</p>
                    {result.hasMore ? (
                        <p>{t.partial(result.items.length)}</p>
                    ) : (
                        <p>
                            {result.kind === "radio"
                                ? t.radioNotice
                                : result.kind === "track"
                                  ? t.trackLoaded
                                  : t.playlistLoaded}
                        </p>
                    )}
                    {result.hasMore && result.limit < playlistPreviewLimit && (
                        <ActionButton
                            label={t.more}
                            kind="more"
                            disabled={loading || importing}
                            onClick={onExtend}
                        />
                    )}
                </div>
                {result.hasMore && result.limit >= playlistPreviewLimit && (
                    <p>{t.limit(playlistPreviewLimit)}</p>
                )}
                {!loading && !result.items.length && (
                    <div className="playlist-no-items">
                        <MusicMascot mood="quiet" />
                        <p>{t.empty}</p>
                    </div>
                )}
                <ol className="playlist-preview-items">
                    {result.items.map((item, index) => (
                        <li key={`${item.position}:${index}`}>
                            <label className="playlist-preview-choice">
                                <input
                                    type="checkbox"
                                    aria-label={t.item(
                                        item.position + 1,
                                        item.title,
                                    )}
                                    aria-describedby={`${inputId}-reason-${index}`}
                                    checked={chosen.includes(item.position)}
                                    disabled={
                                        importing ||
                                        loading ||
                                        item.status !== "admitted"
                                    }
                                    onChange={(event) =>
                                        toggle(
                                            item.position,
                                            event.target.checked,
                                        )
                                    }
                                />
                                <OverflowText
                                    as="span"
                                    className="playlist-preview-title"
                                >
                                    {`${item.position + 1}. ${item.title}`}
                                </OverflowText>
                            </label>
                            <span id={`${inputId}-reason-${index}`}>
                                {item.status === "admitted"
                                    ? result.previewId
                                        ? t.ready
                                        : t.verified
                                    : item.status === "pending"
                                      ? t.pending
                                      : importExclusionReason(
                                            item.code,
                                            locale,
                                        )}
                            </span>
                        </li>
                    ))}
                </ol>
                <details className="playlist-import-help">
                    <summary>{t.terms}</summary>
                    <p>{t.help}</p>
                </details>
            </div>
            <div className="playlist-import-bar">
                <p>{t.selected(chosen.length, remaining)}</p>
                <ActionButton
                    label={canAppend ? t.append : t.play}
                    kind={canAppend ? "add" : "play"}
                    disabled={
                        (!canAppend && !canStart) ||
                        !online ||
                        loading ||
                        importing ||
                        !chosen.length ||
                        chosen.length > remaining
                    }
                    onClick={() => {
                        void submit();
                    }}
                />
            </div>
        </section>
    );
}
