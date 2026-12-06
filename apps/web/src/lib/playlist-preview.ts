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

export interface BrowserPlaylistPreview {
    readonly schema: 1;
    readonly provider: "youtube";
    readonly playlistId: string;
    readonly limit: 5;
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
        value.schema !== 1 ||
        value.provider !== "youtube" ||
        typeof value.playlistId !== "string" ||
        !/^[\w-]{10,128}$/.test(value.playlistId) ||
        value.limit !== 5 ||
        typeof value.hasMore !== "boolean" ||
        !Array.isArray(value.items) ||
        value.items.length > 5 ||
        !value.items.every(
            (item: unknown) =>
                object(item) &&
                Number.isSafeInteger(item.position) &&
                (item.position as number) >= 0 &&
                (item.videoId === null ||
                    (typeof item.videoId === "string" &&
                        /^[\w-]{11}$/.test(item.videoId))) &&
                typeof item.title === "string" &&
                Boolean(item.title.trim()) &&
                item.title.length <= 512 &&
                (item.status === "admitted"
                    ? typeof item.trackReference === "string" &&
                      /^audius:[a-zA-Z0-9]{1,64}$/.test(item.trackReference) &&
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

export async function readPlaylistPreview(
    guildId: string,
    url: string,
    csrfToken: string,
    parent: AbortSignal,
): Promise<BrowserPlaylistPreview> {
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
            body: JSON.stringify({ url }),
        },
    );
    const value: unknown = await response.json();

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

    return parsePlaylistPreview(value);
}

export function playlistPreviewError(cause: unknown): string {
    const code =
        cause instanceof PlaylistPreviewFailure ? cause.code : "REQUEST_FAILED";

    return (
        (
            {
                INVALID_PLAYLIST_URL:
                    "Нужна обычная ссылка на плейлист YouTube. Другие сервисы пока не поддерживаются.",
                YOUTUBE_RADIO_NOT_SUPPORTED:
                    "Радио и автоматически созданные миксы YouTube пока не поддерживаются.",
                PLAYLIST_PREVIEW_UNAVAILABLE:
                    "Просмотр плейлистов временно недоступен.",
                PLAYLIST_SOURCE_UNAVAILABLE:
                    "Не удалось прочитать плейлист YouTube. Проверьте доступность ссылки и повторите запрос.",
                PLAYLIST_PREVIEW_BUSY:
                    "Предыдущая проверка ещё выполняется. Повторите запрос позже.",
                RATE_LIMITED:
                    "Слишком много проверок плейлиста. Повторите через минуту.",
                FORBIDDEN: "Доступ к серверу не подтверждён. Обновите доступ.",
            } as Record<string, string>
        )[code] ?? "Не удалось получить список треков. Повторите запрос."
    );
}
