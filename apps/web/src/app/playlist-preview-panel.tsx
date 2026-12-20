"use client";

import { useEffect, useId, useRef, useState } from "react";

import ActionButton from "@discordmusic/web/app/action-button";
import MusicMascot from "@discordmusic/web/app/music-mascot";
import BackgroundImportStatus from "@discordmusic/web/app/background-import-status";
import { usePlaylistImport } from "@discordmusic/web/hooks/use-playlist-import";
import {
    importExclusionReason,
    importHistory,
} from "@discordmusic/web/lib/import-history";
import type { ImportHistory } from "@discordmusic/web/lib/import-history";
import {
    automaticImport,
    hasActiveQueue,
    sameImportContext,
} from "@discordmusic/web/lib/automatic-import";

import {
    playlistPageSize,
    playlistPreviewError,
    PlaylistPreviewFailure,
    playlistPreviewLimit,
    readPlaylistPreview,
    resolvePlaylistMode,
    samePlaylistPrefix,
    unavailableReasons,
} from "@discordmusic/web/lib/playlist-preview";
import type {
    BrowserPlaylistPreview,
    SourceMode,
} from "@discordmusic/web/lib/playlist-preview";
import {
    addPlaylistItems,
    PlaybackApiFailure,
    playbackError,
    startPlaylistItems,
    upcomingQueueLimit,
} from "@discordmusic/web/lib/playback";
import type { BrowserPlayback } from "@discordmusic/web/lib/playback";

const radioNotice =
    "Подборка YouTube без учётной записи может отличаться от вашего микса.";

export default function PlaylistPreviewPanel({
    guildId,
    csrfToken,
    onAuthRequired,
    playback,
    online,
    onQueueResult,
    channelId,
    onStartResult,
    onReport,
}: {
    readonly onReport?: (report: ImportHistory | null) => void;
    readonly channelId: string;
    readonly onStartResult: (
        origin: BrowserPlayback,
        receipt: {
            readonly sessionId: string;
            readonly revision: number;
        } | null,
        signal: AbortSignal,
    ) => Promise<boolean>;
    readonly guildId: string;
    readonly csrfToken: string;
    readonly onAuthRequired: () => void;
    readonly playback: BrowserPlayback | null;
    readonly online: boolean;
    readonly onQueueResult: (
        origin: BrowserPlayback,
        revision: number | null,
        signal: AbortSignal,
    ) => Promise<boolean>;
}) {
    const serverImport = usePlaylistImport(guildId, csrfToken, onAuthRequired);

    const [manualOpen, setManualOpen] = useState(false);

    const inputId = useId();

    const [url, setUrl] = useState("");

    const [regularAutoAdd, setRegularAutoAdd] = useState(true);

    const [radioAutoAdd, setRadioAutoAdd] = useState(false);

    const [excluded, setExcluded] = useState<BrowserPlaylistPreview["items"]>(
        [],
    );

    const latest = useRef({ playback, online, channelId });

    latest.current = { playback, online, channelId };

    const [mode, setMode] = useState<SourceMode>("playlist");

    const autoAdd = mode === "radio" ? radioAutoAdd : regularAutoAdd;

    const [result, setResult] = useState<BrowserPlaylistPreview | null>(null);

    const [message, setMessage] = useState("");

    const [loading, setLoading] = useState(false);

    const [progress, setProgress] = useState<string | null>(null);

    const [chosen, setChosen] = useState<readonly number[]>([]);

    const [importing, setImporting] = useState(false);

    const [importMessage, setImportMessage] = useState("");

    const active = useRef<AbortController | null>(null);

    const activeImport = useRef<AbortController | null>(null);

    useEffect(
        () => () => {
            active.current?.abort();
            active.current = null;
            activeImport.current?.abort();
            activeImport.current = null;
        },
        [],
    );

    useEffect(() => {
        if (!onReport) {
            return;
        }

        if (!result && serverImport.operation) {
            onReport(importHistory(serverImport.operation));

            return;
        }

        onReport(
            result
                ? {
                      summary:
                          importMessage ||
                          `Прочитано позиций: ${result.items.length}.`,
                      excluded: [
                          ...result.items.flatMap((item) =>
                              item.status === "unavailable"
                                  ? [
                                        {
                                            position: item.position,
                                            title: item.title,
                                            reason: importExclusionReason(
                                                item.code,
                                            ),
                                        },
                                    ]
                                  : [],
                          ),
                          ...excluded.map((item) => ({
                              position: item.position,
                              title: item.title,
                              reason: importExclusionReason("QUEUE_FULL"),
                          })),
                      ].sort((a, b) => a.position - b.position),
                  }
                : null,
        );
    }, [onReport, result, excluded, importMessage, serverImport.operation]);

    const cancel = () => {
        active.current?.abort();
        active.current = null;
        setLoading(false);
    };
    const preview = async (extend = false) => {
        if (
            activeImport.current ||
            active.current ||
            serverImport.running ||
            serverImport.mutating
        ) {
            return;
        }

        const searchOrigin = latest.current.playback;
        const searchChannel = latest.current.channelId;
        const sourceUrl = url.trim();
        const searchMode = resolvePlaylistMode(sourceUrl, mode);
        const addImmediately =
            searchMode === "radio" ? radioAutoAdd : regularAutoAdd;

        setMode(searchMode);

        if (
            addImmediately &&
            !extend &&
            searchOrigin &&
            latest.current.online &&
            searchChannel
        ) {
            setResult(null);
            setChosen([]);
            setExcluded([]);
            setMessage("");
            setImportMessage("");
            const outcome = await serverImport.start(
                searchOrigin,
                searchChannel,
                sourceUrl,
                searchMode,
            );

            if (outcome !== "unsupported") {
                return;
            }
        }

        const previous = extend ? result : null;
        const limit =
            searchMode === "track"
                ? 1
                : searchMode === "radio"
                  ? 25
                  : previous
                    ? Math.min(
                          previous.limit + playlistPageSize,
                          playlistPreviewLimit,
                      )
                    : addImmediately
                      ? playlistPreviewLimit
                      : playlistPageSize;

        if (
            extend &&
            (!previous ||
                !previous.hasMore ||
                previous.limit >= playlistPreviewLimit)
        ) {
            return;
        }

        cancel();
        const controller = new AbortController();

        active.current = controller;

        if (!previous) {
            setResult(null);
            setChosen([]);
            setExcluded([]);
        }

        setMessage("");
        setImportMessage("");
        setLoading(true);
        setProgress(null);

        try {
            const next = await readPlaylistPreview(
                guildId,
                sourceUrl,
                csrfToken,
                controller.signal,
                limit,
                searchMode,
                (checked, total) => {
                    if (
                        active.current === controller &&
                        !controller.signal.aborted
                    ) {
                        setProgress(
                            `Проверяем доступность: ${checked} из ${total}…`,
                        );
                    }
                },
            );

            if (active.current === controller && !controller.signal.aborted) {
                setResult(next);

                if (!addImmediately) {
                    setManualOpen(true);
                }

                if (previous && !samePlaylistPrefix(previous, next)) {
                    setChosen([]);
                    setMessage(
                        "Плейлист изменился. Выбор сброшен; проверьте обновлённый список.",
                    );
                } else {
                    const added = next.items
                        .filter(
                            (item) =>
                                item.status === "admitted" &&
                                (!previous ||
                                    item.position >= previous.items.length),
                        )
                        .map((item) => item.position);

                    setChosen((current) =>
                        previous ? [...current, ...added] : added,
                    );

                    if (addImmediately && !extend) {
                        active.current = null;
                        setLoading(false);

                        if (
                            !sameImportContext(
                                searchOrigin,
                                latest.current.playback,
                            ) ||
                            searchChannel !== latest.current.channelId
                        ) {
                            setImportMessage(
                                "Сеанс или канал изменился во время поиска. Проверьте список и добавьте треки вручную.",
                            );
                        } else {
                            await append(next, added, true);
                        }
                    }
                }
            }
        } catch (cause: unknown) {
            if (active.current !== controller || controller.signal.aborted) {
                return;
            }

            if (
                cause instanceof PlaylistPreviewFailure &&
                cause.status === 401
            ) {
                onAuthRequired();
            } else {
                setMessage(playlistPreviewError(cause));
            }
        } finally {
            if (active.current === controller) {
                active.current = null;
                setLoading(false);
            }
        }
    };
    const canAppend = hasActiveQueue(playback);
    const canStart = Boolean(
        playback &&
        channelId &&
        (playback.state === "idle" ||
            (["completed", "stopped", "failed"].includes(playback.state) &&
                playback.cleanupComplete === true)),
    );
    const remaining = canAppend
        ? upcomingQueueLimit - (playback?.upcoming.length ?? 0)
        : upcomingQueueLimit + 1;
    const append = async (
        selection = result,
        positions = chosen,
        automatic = false,
    ) => {
        const {
            playback: current,
            online: connected,
            channelId: channel,
        } = latest.current;
        const adding = hasActiveQueue(current);
        const starting = Boolean(
            current &&
            channel &&
            (current.state === "idle" ||
                (["completed", "stopped", "failed"].includes(current.state) &&
                    current.cleanupComplete === true)),
        );

        if (
            !selection ||
            (!automatic && loading) ||
            !current ||
            (!adding && !starting) ||
            !connected ||
            activeImport.current
        ) {
            if (automatic) {
                setImportMessage(
                    "Добавление не выполнено. Подтвердите доступ и выберите голосовой канал.",
                );
            }

            return;
        }

        const origin = current;
        const plan = automatic
            ? automaticImport(selection, current, upcomingQueueLimit)
            : null;
        const selected = plan?.selected ?? positions;
        const capacity = adding
            ? upcomingQueueLimit - current.upcoming.length
            : upcomingQueueLimit + 1;

        if (plan) {
            setExcluded(plan.excluded);
            setChosen(plan.selected);
        }

        if (!selected.length || selected.length > capacity) {
            setImportMessage(
                plan?.excluded.length
                    ? `Очередь заполнена. Не добавлено: ${plan.excluded.length}.`
                    : "Доступных позиций для добавления нет.",
            );

            return;
        }

        const items = selection.items.flatMap((item) =>
            selected.includes(item.position) &&
            item.status === "admitted" &&
            item.videoId
                ? [
                      {
                          position: item.position,
                          videoId: item.videoId,
                          ...(selection.previewId
                              ? { trackReference: item.trackReference }
                              : {}),
                      },
                  ]
                : [],
        );
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25_000);

        activeImport.current = controller;
        setImporting(true);
        setMessage("");
        setImportMessage(
            !adding && starting
                ? "Проверяем выбранные позиции и запускаем плейлист…"
                : "Проверяем выбранные позиции и добавляем пакет…",
        );

        try {
            const receipt =
                !adding && starting
                    ? await startPlaylistItems(
                          origin,
                          channel,
                          url.trim(),
                          items,
                          csrfToken,
                          controller.signal,
                          selection.previewId,
                      )
                    : await addPlaylistItems(
                          origin,
                          url.trim(),
                          items,
                          csrfToken,
                          controller.signal,
                          selection.previewId,
                      );

            if (activeImport.current !== controller) {
                return;
            }

            setChosen([]);
            setManualOpen(false);
            const confirmed = await (
                !adding && starting && "sessionId" in receipt
                    ? onStartResult(
                          origin,
                          receipt as { sessionId: string; revision: number },
                          controller.signal,
                      )
                    : onQueueResult(origin, receipt.revision, controller.signal)
            ).catch(() => false);

            if (activeImport.current === controller) {
                setImportMessage(
                    confirmed
                        ? !adding && starting
                            ? `Запуск принят. Треков: ${receipt.itemIds.length}.`
                            : `Добавлено в очередь: ${receipt.itemIds.length}.`
                        : "Пакет принят. Сеанс изменился или состояние ещё не подтверждено; проверьте очередь.",
                );
            }
        } catch (cause: unknown) {
            if (activeImport.current !== controller) {
                return;
            }

            if (cause instanceof PlaybackApiFailure && cause.status === 401) {
                onAuthRequired();

                return;
            }

            const uncertain =
                !(cause instanceof PlaybackApiFailure) ||
                [
                    "INVALID_RESPONSE",
                    "REQUEST_FAILED",
                    "AUTH_UNAVAILABLE",
                ].includes(cause.code);

            if (uncertain) {
                setChosen([]);
            }

            setImportMessage(
                uncertain
                    ? "Ответ команды не получен. Исход проверяется по очереди; повторная отправка не выполняется."
                    : playbackError((cause as PlaybackApiFailure).code),
            );
            const recovered = await (
                !adding && starting
                    ? onStartResult(origin, null, controller.signal)
                    : onQueueResult(origin, null, controller.signal)
            ).catch(() => false);

            if (uncertain && recovered && activeImport.current === controller) {
                setImportMessage(
                    "Состояние очереди обновлено. Проверьте список: повторная команда не отправлялась.",
                );
            }
        } finally {
            clearTimeout(timer);

            if (activeImport.current === controller) {
                activeImport.current = null;
                setImporting(false);
            }
        }
    };

    const serverBusy = serverImport.running || serverImport.mutating;
    const busy = loading || importing || serverBusy;
    const selectionNotice =
        chosen.length > remaining
            ? "Выбранный пакет не помещается. Уменьшите выбор; частичное добавление не выполняется."
            : !canAppend && !canStart && result
              ? "Дождитесь подтверждённого завершения текущего сеанса и выберите голосовой канал."
              : "";
    const notice = message || importMessage || selectionNotice;
    const showServerStatus =
        serverBusy ||
        (!result && !notice && (serverImport.operation || serverImport.error));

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
                            onClick={() => {
                                if (mode === value || activeImport.current) {
                                    return;
                                }

                                cancel();
                                setMode(value);
                                setResult(null);
                                setChosen([]);
                                setMessage("");
                                setImportMessage("");
                            }}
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
                        onChange={(event) => {
                            cancel();
                            setUrl(event.target.value);
                            setResult(null);
                            setChosen([]);
                            setMessage("");
                            setImportMessage("");
                        }}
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
                        onChange={(event) =>
                            (mode === "radio"
                                ? setRadioAutoAdd
                                : setRegularAutoAdd)(event.target.checked)
                        }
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
                            onClick={() => {
                                cancel();
                                setMessage("Проверка отменена.");
                            }}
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
                <section
                    className="playlist-selection"
                    aria-label="Выбор треков"
                >
                    <div className="selection-heading">
                        <h3>Выбрать треки</h3>
                        <ActionButton
                            label="Закрыть выбор треков"
                            kind="cancel"
                            onClick={() => setManualOpen(false)}
                        />
                    </div>
                    <div className="playlist-result-area">
                        {result ? (
                            <>
                                {excluded.length > 0 && (
                                    <details className="playlist-capacity-report">
                                        <summary>
                                            Не добавлено: недостаточно места (
                                            {excluded.length})
                                        </summary>
                                        <ol>
                                            {excluded.map((item) => (
                                                <li key={item.position}>
                                                    {item.position + 1}.{" "}
                                                    {item.title}
                                                </li>
                                            ))}
                                        </ol>
                                    </details>
                                )}
                                <div className="playlist-result-summary">
                                    {result.items.some(
                                        (item) => item.status === "unavailable",
                                    ) && (
                                        <p>
                                            Исключено до добавления:{" "}
                                            {
                                                result.items.filter(
                                                    (item) =>
                                                        item.status ===
                                                        "unavailable",
                                                ).length
                                            }
                                            . Причина указана у каждой записи
                                            ниже.
                                        </p>
                                    )}
                                    <p>
                                        Позиций: {result.items.length}.
                                        Доступно:{" "}
                                        {
                                            result.items.filter(
                                                (item) =>
                                                    item.status === "admitted",
                                            ).length
                                        }
                                        .
                                    </p>
                                    {result.hasMore ? (
                                        <p>
                                            Прочитано позиций:{" "}
                                            {result.items.length}. Список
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
                                    {result.hasMore &&
                                        result.limit < playlistPreviewLimit && (
                                            <ActionButton
                                                label="Загрузить ещё"
                                                kind="more"
                                                disabled={loading || importing}
                                                onClick={() => {
                                                    void preview(true);
                                                }}
                                            />
                                        )}
                                </div>
                                {result.hasMore &&
                                    result.limit >= playlistPreviewLimit && (
                                        <p>
                                            Достигнут предел чтения: 150 позиций
                                            или три страницы. Оставшиеся записи
                                            не загружены.
                                        </p>
                                    )}
                                {!loading && !result.items.length && (
                                    <div className="playlist-no-items">
                                        <MusicMascot mood="quiet" />
                                        <p>
                                            В плейлисте нет доступных для
                                            просмотра позиций.
                                        </p>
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
                                                    checked={chosen.includes(
                                                        item.position,
                                                    )}
                                                    disabled={
                                                        importing ||
                                                        loading ||
                                                        item.status !==
                                                            "admitted"
                                                    }
                                                    onChange={(event) => {
                                                        const checked =
                                                            event.target
                                                                .checked;

                                                        setChosen((current) =>
                                                            checked
                                                                ? [
                                                                      ...new Set(
                                                                          [
                                                                              ...current,
                                                                              item.position,
                                                                          ],
                                                                      ),
                                                                  ]
                                                                : current.filter(
                                                                      (
                                                                          position,
                                                                      ) =>
                                                                          position !==
                                                                          item.position,
                                                                  ),
                                                        );
                                                        setImportMessage("");
                                                    }}
                                                />
                                                <span
                                                    className="playlist-preview-title"
                                                    title={item.title}
                                                >
                                                    {item.position + 1}.{" "}
                                                    {item.title}
                                                </span>
                                            </label>
                                            <span
                                                id={`${inputId}-reason-${index}`}
                                            >
                                                {item.status === "admitted"
                                                    ? result.previewId
                                                        ? "Готово к добавлению"
                                                        : "Есть проверенная запись в аудиокаталоге"
                                                    : item.status === "pending"
                                                      ? "Проверяется доступность…"
                                                      : unavailableReasons[
                                                            item.code
                                                        ]}
                                            </span>
                                        </li>
                                    ))}
                                </ol>
                                <details className="playlist-import-help">
                                    <summary>Условия добавления</summary>
                                    <p>
                                        В пакет попадут только выбранные
                                        показанные позиции, прошедшие
                                        предварительную проверку. Если принятая
                                        запись станет недоступна перед запуском,
                                        очередь перейдёт к следующей. Проверка
                                        метаданных не гарантирует непрерывность
                                        будущего аудиопотока.
                                    </p>
                                </details>
                            </>
                        ) : (
                            <p className="playlist-empty">
                                {mode === "playlist"
                                    ? "Добавьте ссылку на плейлист, чтобы выбрать треки."
                                    : mode === "track"
                                      ? "Добавьте ссылку на видео. Из ссылки радио будет выбран только этот трек."
                                      : "Добавьте ссылку на радио. Будет показано до 25 записей публичного микса."}
                            </p>
                        )}
                    </div>
                    <div className="playlist-import-bar">
                        <p>
                            Выбрано: {chosen.length}. Свободных мест:{" "}
                            {remaining}.
                        </p>
                        <ActionButton
                            label={
                                canAppend
                                    ? "Добавить выбранные в очередь"
                                    : "Воспроизвести выбранные"
                            }
                            kind={canAppend ? "add" : "play"}
                            disabled={
                                !result ||
                                (!canAppend && !canStart) ||
                                !online ||
                                loading ||
                                importing ||
                                !chosen.length ||
                                chosen.length > remaining
                            }
                            onClick={() => {
                                void append();
                            }}
                        />
                    </div>
                </section>
            )}
        </section>
    );
}
