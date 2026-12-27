import type { usePlaylistSelection } from "@discordmusic/web/features/playlist/hooks/use-playlist-selection";
import ActionButton from "@discordmusic/web/ui/action-button";
import MusicMascot from "@discordmusic/web/ui/music-mascot";
import {
    playlistPreviewLimit,
    unavailableReasons,
} from "@discordmusic/web/api/playlist-preview";
import type { BrowserPlaylistPreview } from "@discordmusic/web/api/playlist-preview";

export default function PlaylistSelection({
    inputId,
    selection,
    result,
    online,
    loading,
    onExtend,
    radioNotice,
}: {
    readonly inputId: string;
    readonly selection: ReturnType<typeof usePlaylistSelection>;
    readonly result: BrowserPlaylistPreview;
    readonly online: boolean;
    readonly loading: boolean;
    readonly onExtend: () => void;
    readonly radioNotice: string;
}) {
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
        <section className="playlist-selection" aria-label="Выбор треков">
            <div className="selection-heading">
                <h3>Выбрать треки</h3>
                <ActionButton
                    label="Закрыть выбор треков"
                    kind="cancel"
                    onClick={close}
                />
            </div>
            <div className="playlist-result-area">
                {excluded.length > 0 && (
                    <details className="playlist-capacity-report">
                        <summary>
                            Не добавлено: недостаточно места ({excluded.length})
                        </summary>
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
                    {unavailable > 0 && (
                        <p>
                            Исключено до добавления: {unavailable}. Причина
                            указана у каждой записи ниже.
                        </p>
                    )}
                    <p>
                        Позиций: {result.items.length}. Доступно: {available}.
                    </p>
                    {result.hasMore ? (
                        <p>
                            Прочитано позиций: {result.items.length}. Список
                            неполный.
                        </p>
                    ) : (
                        <p>
                            {result.kind === "radio"
                                ? radioNotice
                                : result.kind === "track"
                                  ? "Трек загружен."
                                  : "Плейлист прочитан полностью."}
                        </p>
                    )}
                    {result.hasMore && result.limit < playlistPreviewLimit && (
                        <ActionButton
                            label="Загрузить ещё"
                            kind="more"
                            disabled={loading || importing}
                            onClick={onExtend}
                        />
                    )}
                </div>
                {result.hasMore && result.limit >= playlistPreviewLimit && (
                    <p>
                        Достигнут предел чтения: 150 позиций или три страницы.
                        Оставшиеся записи не загружены.
                    </p>
                )}
                {!loading && !result.items.length && (
                    <div className="playlist-no-items">
                        <MusicMascot mood="quiet" />
                        <p>В плейлисте нет доступных для просмотра позиций.</p>
                    </div>
                )}
                <ol className="playlist-preview-items">
                    {result.items.map((item, index) => (
                        <li key={`${item.position}:${index}`}>
                            <label className="playlist-preview-choice">
                                <input
                                    type="checkbox"
                                    aria-label={`Выбрать позицию ${item.position + 1}: ${item.title}`}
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
                                <span
                                    className="playlist-preview-title"
                                    title={item.title}
                                >
                                    {item.position + 1}. {item.title}
                                </span>
                            </label>
                            <span id={`${inputId}-reason-${index}`}>
                                {item.status === "admitted"
                                    ? result.previewId
                                        ? "Готово к добавлению"
                                        : "Есть проверенная запись в аудиокаталоге"
                                    : item.status === "pending"
                                      ? "Проверяется доступность…"
                                      : unavailableReasons[item.code]}
                            </span>
                        </li>
                    ))}
                </ol>
                <details className="playlist-import-help">
                    <summary>Условия добавления</summary>
                    <p>
                        В пакет попадут только выбранные показанные позиции,
                        прошедшие предварительную проверку. Если принятая запись
                        станет недоступна перед запуском, очередь перейдёт к
                        следующей. Проверка метаданных не гарантирует
                        непрерывность будущего аудиопотока.
                    </p>
                </details>
            </div>
            <div className="playlist-import-bar">
                <p>
                    Выбрано: {chosen.length}. Свободных мест: {remaining}.
                </p>
                <ActionButton
                    label={
                        canAppend
                            ? "Добавить выбранные в очередь"
                            : "Воспроизвести выбранные"
                    }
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
