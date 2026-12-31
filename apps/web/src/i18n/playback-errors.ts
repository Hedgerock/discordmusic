import type { Locale } from "@discordmusic/web/i18n/locale";
import { playlistDataErrors } from "@discordmusic/web/i18n/playlist-data-errors";

const ru = {
    ...playlistDataErrors.ru,
    NOT_IN_VOICE_CHANNEL:
        "Для управления войдите в голосовой канал воспроизведения.",
    FORBIDDEN: "Доступ к этому каналу больше не подтверждён. Обновите доступ.",
    GUILD_UNAVAILABLE: "Сервер больше недоступен. Обновите доступ.",
    BOT_PERMISSIONS: "Боту не хватает прав на голосовой или текстовый канал.",
    PLAYBACK_BUSY: "На сервере уже выполняется музыкальный сеанс.",
    STALE_QUEUE: "Очередь уже изменилась. Состояние будет обновлено.",
    STALE_ITEM: "Текущий трек уже сменился. Состояние будет обновлено.",
    QUEUE_FULL: (limit: number) =>
        `Очередь заполнена: не более ${limit} следующих треков.`,
    SOURCE_PREVIEW_EXPIRED:
        "Предпросмотр устарел. Покажите записи и выберите их заново.",
    SOURCE_PREVIEW_MISMATCH:
        "Источник изменился. Обновите предпросмотр перед добавлением.",
    PLAYLIST_CHANGED:
        "Плейлист изменился. Обновите предпросмотр и выберите позиции заново.",
    PLAYLIST_ITEM_UNAVAILABLE:
        "Одна из выбранных записей больше не доступна для добавления. Обновите предпросмотр.",
    PLAYLIST_PREVIEW_UNAVAILABLE: "Добавление плейлистов временно недоступно.",
    PLAYLIST_SOURCE_UNAVAILABLE:
        "Не удалось перепроверить плейлист YouTube. Пакет не добавлен.",
    PLAYLIST_PREVIEW_BUSY:
        "Предыдущая проверка списка ещё выполняется. Повторите запрос позже.",
    NO_NEXT_TRACK: "Следующего трека нет.",
    NO_PREVIOUS_TRACK: "Предыдущего трека нет.",
    TEXT_ACCESS_REVOKED: "Не хватает текстовых прав для следующего трека.",
    STALE_SESSION: "Сеанс уже изменился. Состояние будет обновлено.",
    STALE_CONTROL:
        "Управление изменилось в другой вкладке. Состояние будет обновлено.",
    PLAYBACK_NOT_READY:
        "Сейчас действие недоступно. Состояние будет обновлено.",
    PAUSE_EXPIRED: "Сеанс завершён после 10 минут непрерывной паузы.",
    CLEANUP_INCOMPLETE:
        "Завершение сеанса не подтверждено. Нужна проверка backend.",
    VOICE_ACCESS_REVOKED:
        "Воспроизведение завершено после потери голосовых разрешений.",
    SERVER_MUTED: "Бот заглушён на сервере. Воспроизведение завершено.",
    SOURCE_UNAVAILABLE: "Источник трека временно недоступен.",
    NO_PLAYABLE_TRACKS:
        "В очереди не осталось доступных записей для продолжения. Добавьте другой трек и запустите воспроизведение.",
    SOURCE_AUTH_REQUIRED:
        "Запись требует авторизации в YouTube и недоступна текущему источнику. Выберите другую запись.",
    RATE_LIMITED: "Слишком много команд. Подождите минуту.",
    DISCORD_UNAVAILABLE: "Discord временно недоступен. Попробуйте позже.",
    AUTH_REQUIRED: "Срок входа истёк. Войдите снова.",
    REQUEST_FAILED:
        "Не удалось выполнить запрос. Обновите состояние и попробуйте снова.",
};
const en: typeof ru = {
    ...playlistDataErrors.en,
    NOT_IN_VOICE_CHANNEL:
        "Join the voice channel where music is playing to control playback.",
    FORBIDDEN: "Channel access is no longer confirmed. Refresh access.",
    GUILD_UNAVAILABLE: "Server no longer available. Refresh access.",
    BOT_PERMISSIONS:
        "The bot needs additional voice or text channel permissions.",
    PLAYBACK_BUSY: "Music is already playing on this server.",
    STALE_QUEUE: "The queue has changed. Refreshing the queue…",
    STALE_ITEM: "The current track has changed. Refreshing playback…",
    QUEUE_FULL: (limit: number) =>
        `The queue is full. You can queue up to ${limit} upcoming tracks.`,
    SOURCE_PREVIEW_EXPIRED:
        "The preview has expired. Load it again and select your tracks.",
    SOURCE_PREVIEW_MISMATCH:
        "The source has changed. Refresh the preview before adding tracks.",
    PLAYLIST_CHANGED:
        "The playlist has changed. Refresh the preview and select your tracks again.",
    PLAYLIST_ITEM_UNAVAILABLE:
        "A selected track is no longer available. Refresh the preview.",
    PLAYLIST_PREVIEW_UNAVAILABLE: "Playlist import is temporarily unavailable.",
    PLAYLIST_SOURCE_UNAVAILABLE:
        "Couldn’t verify the YouTube playlist again. No tracks were added.",
    PLAYLIST_PREVIEW_BUSY:
        "A playlist check is still running. Try again later.",
    NO_NEXT_TRACK: "No next track.",
    NO_PREVIOUS_TRACK: "No previous track.",
    TEXT_ACCESS_REVOKED:
        "The bot needs text channel permissions for the next track.",
    STALE_SESSION: "The session has changed. Refreshing playback…",
    STALE_CONTROL:
        "Playback controls changed in another tab. Refreshing playback…",
    PLAYBACK_NOT_READY: "This action is unavailable. Refreshing playback…",
    PAUSE_EXPIRED: "The session ended after 10 minutes on pause.",
    CLEANUP_INCOMPLETE:
        "Couldn’t confirm that the session ended. Check the backend.",
    VOICE_ACCESS_REVOKED:
        "Playback ended because the bot lost voice permissions.",
    SERVER_MUTED: "The bot was muted on the server. Playback ended.",
    SOURCE_UNAVAILABLE: "The track source is temporarily unavailable.",
    NO_PLAYABLE_TRACKS:
        "No playable tracks remain in the queue. Add another track and start playback.",
    SOURCE_AUTH_REQUIRED:
        "This video requires YouTube sign-in. Choose another track.",
    RATE_LIMITED: "Too many commands. Wait a minute.",
    DISCORD_UNAVAILABLE: "Discord is temporarily unavailable. Try again later.",
    AUTH_REQUIRED: "Your session has expired. Sign in again.",
    REQUEST_FAILED: "Request failed. Refresh and try again.",
};

export const playbackErrors = { ru, en } satisfies Record<Locale, typeof ru>;
