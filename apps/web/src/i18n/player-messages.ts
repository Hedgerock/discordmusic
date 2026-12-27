import type { Locale } from "@discordmusic/web/i18n/locale";

const ru = {
    feedback: {
        uncertain:
            "Ответ команды не получен. Повторная отправка не выполняется.",
        recovered:
            "Состояние обновлено после потери ответа. Повторная команда не отправлялась.",
        sending: "Отправляем команду…",
        updating: "Ожидаем обновление очереди…",
        start: "Запрос на воспроизведение принят.",
        stop: "Запрос на остановку принят.",
        pause: "Пауза подтверждена.",
        queue: "Команда очереди принята.",
        resume: "Продолжение подтверждено.",
    },
    joinRoom: (roomName: string) =>
        `Музыка играет в канале „${roomName}“. Подключитесь к нему для управления.`,
    joinBot: "Для управления подключитесь к голосовому каналу бота.",
    last: "Последний трек",
    music: "Музыка на сервере",
    attribution: "Источник и атрибуция",
    catalog:
        "Каталог временно недоступен. Обновите доступ, чтобы попробовать снова.",
    join: "Выберите голосовой канал и войдите в него в Discord.",
    previous: "Предыдущий трек",
    play: "Включить трек",
    replay: "Сыграть снова",
    resume: "Продолжить",
    pause: "Пауза",
    next: "Следующий трек",
    stop: "Остановить",
    position: "Позиция воспроизведения",
    of: " из ",
    unconfirmed: "Позиция не подтверждена",
    states: {
        idle: "Музыка пока не играет",
        starting: "Готовим трек к воспроизведению…",
        playing: "Трек воспроизводится",
        paused: "Воспроизведение на паузе",
        transitioning: "Готовим следующий трек…",
        waiting: "Ожидание следующего трека",
        stopping: "Останавливаем и освобождаем ресурсы…",
        completed: "Трек завершён",
        stopped: "Воспроизведение остановлено",
        failed: "Сеанс завершился с ошибкой",
    },
    loading: "Проверяем состояние воспроизведения…",
    offline:
        "Связь потеряна. Состояние не подтверждено; музыка на сервере может продолжаться.",
    sync: "Получаем состояние…",
    cleanup:
        "Предыдущий сеанс не удалось завершить. Новый запуск временно недоступен.",
    participant: "Участник Discord",
    by: "Добавил:",
    unknown: "Участник не указан",
};
const en: typeof ru = {
    feedback: {
        uncertain: "No response received. The command won’t be sent again.",
        recovered:
            "Playback refreshed after a lost response. The command wasn’t sent again.",
        sending: "Sending command…",
        updating: "Waiting for the queue to update…",
        start: "Play request accepted.",
        stop: "Stop request accepted.",
        pause: "Playback paused.",
        queue: "Queue command accepted.",
        resume: "Playback resumed.",
    },
    joinRoom: (roomName: string) =>
        `Music is playing in “${roomName}”. Join that channel to control playback.`,
    joinBot: "Join the bot’s voice channel to control playback.",
    last: "Last track",
    music: "Server music",
    attribution: "Source and attribution",
    catalog:
        "The catalog is temporarily unavailable. Refresh access to try again.",
    join: "Select a voice channel and join it in Discord.",
    previous: "Previous track",
    play: "Play track",
    replay: "Play again",
    resume: "Resume",
    pause: "Pause",
    next: "Next track",
    stop: "Stop",
    position: "Playback position",
    of: " of ",
    unconfirmed: "Position unconfirmed",
    states: {
        idle: "Nothing playing",
        starting: "Preparing track…",
        playing: "Playing",
        paused: "Paused",
        transitioning: "Preparing next track…",
        waiting: "Waiting for the next track",
        stopping: "Stopping playback and releasing resources…",
        completed: "Track finished",
        stopped: "Playback stopped",
        failed: "Session ended with an error",
    },
    loading: "Checking playback…",
    offline: "Connection lost. Music may still be playing on the server.",
    sync: "Loading playback status…",
    cleanup:
        "The previous session couldn’t be closed. Starting a new session is temporarily unavailable.",
    participant: "Discord member",
    by: "Added by",
    unknown: "Contributor unknown",
};

export const playerMessages = { ru, en } satisfies Record<Locale, typeof ru>;

export type PlaybackFeedback =
    keyof typeof ru.feedback | { readonly error: string } | "";
