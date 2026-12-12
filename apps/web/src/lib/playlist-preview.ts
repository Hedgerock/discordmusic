export type SourceMode = "track" | "playlist" | "radio";

export class PlaylistPreviewFailure extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
    ) {
        super("Playlist preview could not be completed.");
    }
}

export const unavailableReasons = {
    YOUTUBE_VIDEO_UNAVAILABLE: "Видео недоступно в YouTube",
    UNMAPPED_VIDEO: "Проверенная запись в аудиокаталоге пока не найдена",
    MAPPED_TITLE_CHANGED: "Название записи изменилось; требуется проверка",
    MAPPED_DURATION_UNKNOWN: "Не удалось проверить длительность записи",
    MAPPED_DURATION_CHANGED:
        "Длительность записи отличается; требуется проверка",
} as const;

export const playlistPageSize = 50;
export const playlistPreviewLimit = 150;
export const playlistPreviewLimitBytes = 512 * 1024;

export interface BrowserPlaylistPreview {
    readonly previewId?: string;
    readonly kind?: SourceMode;
    readonly schema: 2;
    readonly provider: "youtube";
    readonly playlistId: string;
    readonly limit: 1 | 25 | 50 | 100 | 150;
    readonly hasMore: boolean;
    readonly items: readonly ({
        readonly position: number;
        readonly videoId: string | null;
        readonly title: string;
    } & (
        | { readonly status: "admitted"; readonly trackReference: string }
        | {
              readonly status: "unavailable";
              readonly code: keyof typeof unavailableReasons;
          }
    ))[];
}

const object = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);

export function parsePlaylistPreview(value: unknown): BrowserPlaylistPreview {
    if (
        !object(value) ||
        value.schema !== 2 ||
        value.provider !== "youtube" ||
        typeof value.playlistId !== "string" ||
        !/^[\w-]{10,128}$/.test(value.playlistId) ||
        Object.hasOwn(value, "previewId") !== Object.hasOwn(value, "kind") ||
        (Object.hasOwn(value, "previewId") &&
            (typeof value.previewId !== "string" ||
                !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
                    value.previewId,
                ) ||
                !["track", "playlist", "radio"].includes(
                    value.kind as string,
                ))) ||
        !(value.kind === "track"
            ? value.limit === 1
            : value.kind === "radio"
              ? value.limit === 25
              : [50, 100, 150].includes(value.limit as number)) ||
        typeof value.hasMore !== "boolean" ||
        !Array.isArray(value.items) ||
        value.items.length > (value.limit as number) ||
        (value.hasMore && value.items.length === 0) ||
        !value.items.every(
            (item: unknown, index) =>
                object(item) &&
                Number.isSafeInteger(item.position) &&
                item.position === index &&
                (item.videoId === null ||
                    (typeof item.videoId === "string" &&
                        /^[\w-]{11}$/.test(item.videoId))) &&
                typeof item.title === "string" &&
                Boolean(item.title.trim()) &&
                item.title.length <= 512 &&
                (item.status === "admitted"
                    ? typeof item.trackReference === "string" &&
                      (value.previewId
                          ? /^youtube:[\w-]{11}:[a-f0-9]{64}$/.test(
                                item.trackReference,
                            ) &&
                            item.trackReference.split(":")[1] === item.videoId
                          : /^audius:[a-zA-Z0-9]{1,64}$/.test(
                                item.trackReference,
                            )) &&
                      item.videoId !== null
                    : item.status === "unavailable" &&
                      typeof item.code === "string" &&
                      Object.hasOwn(unavailableReasons, item.code)),
        )
    ) {
        throw new PlaylistPreviewFailure(503, "INVALID_RESPONSE");
    }

    return value as unknown as BrowserPlaylistPreview;
}

export function samePlaylistPrefix(
    before: BrowserPlaylistPreview,
    next: BrowserPlaylistPreview,
): boolean {
    return (
        before.provider === next.provider &&
        before.kind === next.kind &&
        before.playlistId === next.playlistId &&
        before.items.length <= next.items.length &&
        before.items.every((item, index) => {
            const current = next.items[index]!;

            return (
                item.position === current.position &&
                item.videoId === current.videoId &&
                item.title === current.title &&
                item.status === current.status &&
                (item.status === "admitted"
                    ? current.status === "admitted" &&
                      item.trackReference === current.trackReference
                    : current.status === "unavailable" &&
                      item.code === current.code)
            );
        })
    );
}
async function boundedPreviewJson(
    response: Response,
    signal: AbortSignal,
): Promise<unknown> {
    if (!response.body) {
        throw new PlaylistPreviewFailure(503, "INVALID_RESPONSE");
    }

    const reader = response.body.getReader();
    const abort = () => {
        void reader.cancel().catch(() => {});
    };
    const chunks: Uint8Array[] = [];
    let size = 0;

    signal.addEventListener("abort", abort, { once: true });

    try {
        while (true) {
            signal.throwIfAborted();
            const part = await reader.read();

            if (part.done) {
                break;
            }

            size += part.value.byteLength;

            if (size > playlistPreviewLimitBytes) {
                throw new PlaylistPreviewFailure(
                    503,
                    "PLAYLIST_RESPONSE_TOO_LARGE",
                );
            }

            chunks.push(part.value);
        }

        signal.throwIfAborted();
        const bytes = new Uint8Array(size);
        let offset = 0;

        for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
        }

        return JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        ) as unknown;
    } finally {
        signal.removeEventListener("abort", abort);
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}
export async function readPlaylistPreview(
    guildId: string,
    url: string,
    csrfToken: string,
    parent: AbortSignal,
    limit: number = playlistPageSize,
    mode: SourceMode = "playlist",
): Promise<BrowserPlaylistPreview> {
    if (
        !(mode === "track"
            ? limit === 1
            : mode === "radio"
              ? limit === 25
              : [50, 100, 150].includes(limit))
    ) {
        throw new PlaylistPreviewFailure(400, "INVALID_REQUEST");
    }

    const signal = AbortSignal.any([parent, AbortSignal.timeout(25_000)]);
    const response = await fetch(
        `/api/guilds/${encodeURIComponent(guildId)}/playback/playlist-preview`,
        {
            method: "POST",
            signal,
            cache: "no-store",
            credentials: "same-origin",
            redirect: "error",
            headers: {
                "Content-Type": "application/json",
                "X-CSRF-Token": csrfToken,
            },
            body: JSON.stringify({
                url,
                limit,
                ...(mode !== "playlist" ? { mode } : {}),
            }),
        },
    );
    const value = await boundedPreviewJson(response, signal);

    signal.throwIfAborted();

    if (!response.ok) {
        const code =
            object(value) &&
            object(value.error) &&
            typeof value.error.code === "string"
                ? value.error.code
                : "REQUEST_FAILED";

        throw new PlaylistPreviewFailure(response.status, code);
    }

    const parsed = parsePlaylistPreview(value);

    if (
        parsed.limit !== limit ||
        (mode !== "playlist" && parsed.kind !== mode)
    ) {
        throw new PlaylistPreviewFailure(503, "INVALID_RESPONSE");
    }

    return parsed;
}

export function playlistPreviewError(cause: unknown): string {
    const code =
        cause instanceof PlaylistPreviewFailure ? cause.code : "REQUEST_FAILED";

    return (
        (
            {
                SOURCE_PREVIEW_EXPIRED:
                    "Предпросмотр устарел. Покажите записи заново.",
                SOURCE_PREVIEW_MISMATCH:
                    "Источник изменился. Покажите записи заново.",
                SOURCE_BUSY: "Источник занят. Повторите чуть позже.",
                INVALID_YOUTUBE_URL:
                    "Нужна ссылка на конкретное видео YouTube.",
                UNSUPPORTED_RADIO_URL:
                    "Нужна ссылка на радиомикс RD выбранного видео.",
                SOURCE_PROCESS_FAILED:
                    "Не удалось получить запись YouTube. Повторите запрос.",
                SOURCE_TIMEOUT: "YouTube не ответил вовремя. Повторите запрос.",
                UNAVAILABLE_VIDEO:
                    "Видео недоступно или не подходит для воспроизведения.",
                INVALID_RADIO_QUEUE: "Не удалось получить очередь радиомикса.",
                RADIO_SEED_MISMATCH: "Радиомикс изменился. Повторите запрос.",
                INVALID_PLAYLIST_URL:
                    "Нужна обычная ссылка на плейлист YouTube. Другие сервисы пока не поддерживаются.",
                YOUTUBE_RADIO_NOT_SUPPORTED:
                    "Откройте такую ссылку в режиме «Радио» или «Трек».",
                PLAYLIST_PREVIEW_UNAVAILABLE:
                    "Просмотр плейлистов временно недоступен.",
                PLAYLIST_SOURCE_UNAVAILABLE:
                    "Не удалось прочитать плейлист YouTube. Проверьте доступность ссылки и повторите запрос.",
                PLAYLIST_PREVIEW_BUSY:
                    "Предыдущая проверка ещё выполняется. Повторите запрос позже.",
                PLAYLIST_RESPONSE_TOO_LARGE:
                    "Список превысил допустимый размер. Обновите предпросмотр.",
                RATE_LIMITED:
                    "Слишком много проверок плейлиста. Повторите через минуту.",
                FORBIDDEN: "Доступ к серверу не подтверждён. Обновите доступ.",
            } as Record<string, string>
        )[code] ?? "Не удалось получить список треков. Повторите запрос."
    );
}
