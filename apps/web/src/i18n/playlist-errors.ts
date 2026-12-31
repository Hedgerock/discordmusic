import type { Locale } from "@discordmusic/web/i18n/locale";
import { playlistDataErrors } from "@discordmusic/web/i18n/playlist-data-errors";

const ageRu =
    "YouTube требует подтверждения возраста. Бот не может добавить эту запись.";
const ageEn =
    "YouTube requires age verification. The bot can’t add this track.";

const ru = {
    reasons: {
        YOUTUBE_AGE_RESTRICTED: ageRu,
        YOUTUBE_VIDEO_UNAVAILABLE: "Видео недоступно в YouTube",
        YOUTUBE_AUTH_REQUIRED: "Запись требует авторизации в YouTube",
        YOUTUBE_CHECK_FAILED:
            "Не удалось подтвердить доступность. Повторите поиск позднее",
        UNMAPPED_VIDEO: "Проверенная запись в аудиокаталоге пока не найдена",
        MAPPED_TITLE_CHANGED: "Название записи изменилось. Требуется проверка",
        MAPPED_DURATION_UNKNOWN: "Не удалось проверить длительность записи",
        MAPPED_DURATION_CHANGED:
            "Длительность записи отличается. Требуется проверка",
    },
    preview: {
        ...playlistDataErrors.ru,
        YOUTUBE_AGE_RESTRICTED: ageRu,
        SOURCE_PREVIEW_EXPIRED: "Предпросмотр устарел. Покажите записи заново.",
        SOURCE_PREVIEW_MISMATCH: "Источник изменился. Покажите записи заново.",
        SOURCE_BUSY: "Источник занят. Повторите чуть позже.",
        INVALID_YOUTUBE_URL: "Нужна ссылка на конкретное видео YouTube.",
        UNSUPPORTED_RADIO_URL:
            "Нужна ссылка на радиомикс YouTube с параметром list=RD…",
        SOURCE_PROCESS_FAILED:
            "Не удалось получить запись YouTube. Повторите запрос.",
        SOURCE_VIDEO_UNAVAILABLE:
            "Видео недоступно в YouTube. Запись не добавлена.",
        UNAVAILABLE_VIDEO:
            "Запись недоступна текущему источнику и не добавлена.",
        SOURCE_PREVIEW_PENDING: "Дождитесь завершения проверки записей.",
        SOURCE_TIMEOUT: "YouTube не ответил вовремя. Повторите запрос.",
        INVALID_RADIO_QUEUE: "Не удалось получить очередь радиомикса.",
        RADIO_SEED_MISMATCH: "Радиомикс изменился. Повторите запрос.",
        INVALID_PLAYLIST_URL: "Вставьте ссылку на плейлист YouTube.",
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
    },
    background: {
        ...playlistDataErrors.ru,
        YOUTUBE_AGE_RESTRICTED: ageRu,
        IMPORT_BUSY:
            "Предыдущее добавление ещё выполняется. Дождитесь завершения или остановите его.",
        IMPORT_CAPACITY:
            "Сервис занят добавлением плейлистов. Повторите позже.",
        IMPORT_CONTEXT_CHANGED:
            "Целевой сеанс изменился. Дальнейшее добавление остановлено.",
        IMPORT_TIMEOUT:
            "Время добавления истекло. Уже добавленные треки сохранены.",
        IMPORT_CANCELLED:
            "Добавление остановлено. Уже добавленные треки сохранены.",
        IMPORT_UNCERTAIN:
            "Ответ не подтверждён. Проверяется состояние операции. Повторная команда не отправляется.",
        NO_PLAYABLE_TRACKS:
            "В источнике не найдено доступных для воспроизведения записей.",
    },
    previewFailed: "Не удалось получить список треков. Повторите запрос.",
    importFailed:
        "Не удалось завершить добавление. Уже добавленные записи сохранены.",
    queueFull: "Не добавлено: очередь заполнена",
    excluded: "Запись не добавлена",
};

const en: typeof ru = {
    reasons: {
        YOUTUBE_VIDEO_UNAVAILABLE: "Video unavailable on YouTube",
        YOUTUBE_AUTH_REQUIRED: "This track requires signing in to YouTube",
        YOUTUBE_AGE_RESTRICTED: ageEn,
        YOUTUBE_CHECK_FAILED:
            "Could not verify availability. Try searching again later",
        UNMAPPED_VIDEO: "No verified match in the audio catalog yet",
        MAPPED_TITLE_CHANGED: "The title changed and needs to be checked again",
        MAPPED_DURATION_UNKNOWN: "Could not verify track duration",
        MAPPED_DURATION_CHANGED:
            "The track duration differs and needs to be checked again",
    },
    preview: {
        ...playlistDataErrors.en,
        YOUTUBE_AGE_RESTRICTED: ageEn,
        SOURCE_PREVIEW_EXPIRED: "The preview expired. Load the tracks again.",
        SOURCE_PREVIEW_MISMATCH: "The source changed. Load the tracks again.",
        SOURCE_BUSY: "The source is busy. Try again soon.",
        INVALID_YOUTUBE_URL: "Enter a link to a single YouTube video.",
        UNSUPPORTED_RADIO_URL: "Enter a YouTube Mix link containing list=RD…",
        SOURCE_PROCESS_FAILED: "Could not load the YouTube track. Try again.",
        SOURCE_VIDEO_UNAVAILABLE:
            "The video is unavailable on YouTube. The track was not added.",
        UNAVAILABLE_VIDEO:
            "The track is unavailable from this source and was not added.",
        SOURCE_PREVIEW_PENDING: "Wait for the track checks to finish.",
        SOURCE_TIMEOUT: "YouTube took too long to respond. Try again.",
        INVALID_RADIO_QUEUE: "Could not load the YouTube Mix queue.",
        RADIO_SEED_MISMATCH: "The mix changed. Try again.",
        INVALID_PLAYLIST_URL: "Enter a YouTube playlist link.",
        YOUTUBE_RADIO_NOT_SUPPORTED: "Open this link in Radio or Track mode.",
        PLAYLIST_PREVIEW_UNAVAILABLE:
            "Playlist previews are temporarily unavailable.",
        PLAYLIST_SOURCE_UNAVAILABLE:
            "Could not read the YouTube playlist. Check the link and try again.",
        PLAYLIST_PREVIEW_BUSY:
            "The previous check is still running. Try again later.",
        PLAYLIST_RESPONSE_TOO_LARGE:
            "The list is too large. Refresh the preview.",
        RATE_LIMITED: "Too many playlist checks. Try again in a minute.",
        FORBIDDEN: "Server access could not be confirmed. Refresh access.",
    },
    background: {
        ...playlistDataErrors.en,
        YOUTUBE_AGE_RESTRICTED: ageEn,
        IMPORT_BUSY:
            "An import is already running. Wait for it to finish or stop it.",
        IMPORT_CAPACITY: "The import service is busy. Try again later.",
        IMPORT_CONTEXT_CHANGED: "The session changed. The import stopped.",
        IMPORT_TIMEOUT: "The import timed out. Tracks already added were kept.",
        IMPORT_CANCELLED: "Import stopped. Tracks already added were kept.",
        IMPORT_UNCERTAIN:
            "Checking the import status. The request will not be sent again.",
        NO_PLAYABLE_TRACKS: "No playable tracks were found.",
    },
    previewFailed: "Could not load the track list. Try again.",
    importFailed:
        "Could not finish the import. Tracks already added were kept.",
    queueFull: "Not added because the queue is full",
    excluded: "Track not added",
};

const errors = { ru, en } satisfies Record<Locale, typeof ru>;

export type UnavailableCode = keyof typeof ru.reasons;

export function isUnavailableCode(code: string): code is UnavailableCode {
    return Object.hasOwn(ru.reasons, code);
}

export function importExclusionReason(code: string, locale: Locale): string {
    const t = errors[locale];

    if (code === "QUEUE_FULL") {
        return t.queueFull;
    }

    return isUnavailableCode(code) ? t.reasons[code] : t.excluded;
}

export function playlistPreviewError(code: string, locale: Locale): string {
    const { preview, previewFailed } = errors[locale];

    return Object.hasOwn(preview, code)
        ? preview[code as keyof typeof preview]
        : previewFailed;
}

export function playlistImportError(code: string, locale: Locale): string {
    const { background, importFailed } = errors[locale];

    return Object.hasOwn(background, code)
        ? background[code as keyof typeof background]
        : importFailed;
}
