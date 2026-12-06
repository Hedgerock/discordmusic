"use client";

import { useEffect, useId, useRef, useState } from "react";

import {
    playlistPreviewError,
    PlaylistPreviewFailure,
    readPlaylistPreview,
    unavailableReasons,
} from "@discordmusic/web/lib/playlist-preview";
import type { BrowserPlaylistPreview } from "@discordmusic/web/lib/playlist-preview";

export default function PlaylistPreviewPanel({
    guildId,
    csrfToken,
    onAuthRequired,
}: {
    readonly guildId: string;
    readonly csrfToken: string;
    readonly onAuthRequired: () => void;
}) {
    const inputId = useId();

    const [url, setUrl] = useState("");

    const [result, setResult] = useState<BrowserPlaylistPreview | null>(null);

    const [message, setMessage] = useState("");

    const [loading, setLoading] = useState(false);

    const active = useRef<AbortController | null>(null);

    useEffect(
        () => () => {
            active.current?.abort();
            active.current = null;
        },
        [],
    );

    const cancel = () => {
        active.current?.abort();
        active.current = null;
        setLoading(false);
    };
    const preview = async () => {
        cancel();
        const controller = new AbortController();

        active.current = controller;
        setResult(null);
        setMessage("");
        setLoading(true);

        try {
            const next = await readPlaylistPreview(
                guildId,
                url.trim(),
                csrfToken,
                controller.signal,
            );

            if (active.current === controller && !controller.signal.aborted) {
                setResult(next);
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

    return (
        <section
            className="playlist-preview"
            aria-label="Предпросмотр плейлиста"
        >
            <h3>Плейлист по ссылке</h3>
            <p>Просмотр списка YouTube. Треки пока не добавляются в очередь.</p>
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    void preview();
                }}
            >
                <label htmlFor={inputId}>Ссылка на плейлист YouTube</label>
                <input
                    id={inputId}
                    type="url"
                    required
                    maxLength={2048}
                    value={url}
                    placeholder="https://www.youtube.com/playlist?list=…"
                    onChange={(event) => {
                        cancel();
                        setUrl(event.target.value);
                        setResult(null);
                        setMessage("");
                    }}
                />
                <div className="playlist-preview-actions">
                    <button type="submit" disabled={loading || !url.trim()}>
                        Показать треки
                    </button>
                    {loading && (
                        <button
                            type="button"
                            onClick={() => {
                                cancel();
                                setMessage("Проверка отменена.");
                            }}
                        >
                            Отменить проверку
                        </button>
                    )}
                </div>
            </form>
            <div role="status" aria-live="polite">
                {loading && <p>Получаем список треков…</p>}
                {message && <p>{message}</p>}
                {result && (
                    <p>
                        Позиций: {result.items.length}. Проверенных
                        соответствий:{" "}
                        {
                            result.items.filter(
                                (item) => item.status === "admitted",
                            ).length
                        }
                        .
                    </p>
                )}
            </div>
            {result && (
                <>
                    {result.hasMore && (
                        <p>
                            Показаны только первые {result.limit} позиций.
                            Список неполный.
                        </p>
                    )}
                    {!result.items.length && (
                        <p>В плейлисте нет доступных для просмотра позиций.</p>
                    )}
                    <ol className="playlist-preview-items">
                        {result.items.map((item, index) => (
                            <li key={`${item.position}:${index}`}>
                                <span
                                    className="playlist-preview-title"
                                    title={item.title}
                                >
                                    {item.position + 1}. {item.title}
                                </span>
                                <span>
                                    {item.status === "admitted"
                                        ? "Есть проверенная запись в аудиокаталоге"
                                        : unavailableReasons[item.code]}
                                </span>
                            </li>
                        ))}
                    </ol>
                    <p>
                        Доступность аудио дополнительно проверяется при
                        воспроизведении.
                    </p>
                </>
            )}
        </section>
    );
}
