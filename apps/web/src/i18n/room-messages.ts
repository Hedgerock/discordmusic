import type { Locale } from "@discordmusic/web/i18n/locale";

const ru = {
    loadingVoice: "Получаем голосовые каналы…",
    failedVoice: "Не удалось получить каналы. Обновите доступ.",
    retryVoice: "Повторить загрузку каналов",
    noVoice: "Доступных голосовых каналов нет.",
    voice: "Голосовой канал",
    voices: "Голосовые каналы",
    resetVoice: "Сбросить выбор канала",
    here: "Вы здесь",
    servers: "Серверы и каналы",
    resetRoom: "Сбросить выбор комнаты",
    loading: "Получаем доступные серверы…",
    failed: "Не удалось обновить доступ. Попробуйте ещё раз.",
    empty: "Доступных серверов пока нет.",
    rooms: "Комнаты Discord",
    server: "Сервер",
    saved: "Канал сообщений сохранён.",
    refreshHint: "Если список не обновился, нажмите «Обновить доступ».",
    invite: "Добавить бота",
    missing: "Канал сообщений недоступен.",
    denied: "Бот не может отправлять сообщения.",
    required: "Требуется настройка",
    configure: "Настроить канал",
    channel: "Канал сообщений",
    loadingText: "Загружаем каналы…",
    saving: "Сохраняем канал…",
    fixed: "Канал задан в конфигурации запуска. Для изменения через панель снимите привязку в настройках запуска.",
    noText: "Нет доступных каналов. Разрешите боту просмотр канала и отправку сообщений.",
    unavailable:
        "Прежний канал недоступен. Выберите другой или восстановите права бота.",
    permissions: "Боту нужны права на просмотр канала и отправку сообщений.",
    close: "Закрыть настройку канала",
    about: "Здесь бот будет публиковать сведения о текущем треке и его источнике.",
    text: "Текстовый канал",
    choose: "Выберите канал",
    reload: "Обновить список",
    save: "Сохранить",
    inviteTo: "Добавить бота на сервер",
    errors: {
        AUTH_CAPACITY: "Сервис занят проверками доступа. Повторите чуть позже.",
        AUTH_UNAVAILABLE:
            "Не удалось подтвердить доступ через Discord. Повторите проверку.",
        DISCORD_UNAVAILABLE:
            "Discord временно не подтвердил доступ. Повторите проверку.",
        REQUEST_TIMEOUT:
            "Проверка доступа не завершилась вовремя. Повторите проверку.",
        INVALID_RESPONSE:
            "Получен некорректный ответ сервиса. Повторите проверку.",
        FORBIDDEN:
            "Доступ больше не подтверждён. Обновите доступ или проверьте разрешения.",
        GUILD_UNAVAILABLE: "Сервер больше недоступен для этой учётной записи.",
        REQUEST_FAILED:
            "Не удалось получить подтверждённый ответ. Повторите проверку.",
    },
    settingsErrors: {
        AUTH_FORBIDDEN:
            "Проверьте право «Управлять сервером» и обновите доступ.",
        SETTINGS_CHANGED:
            "Настройка уже изменилась. Обновите список и проверьте выбор.",
        TEXT_CHANNEL_FIXED: "Канал задан при запуске сервиса.",
        SETTINGS_BUSY:
            "Завершите воспроизведение на этом сервере и повторите попытку.",
        TEXT_CHANNEL_UNAVAILABLE:
            "Канал недоступен. Проверьте права бота на просмотр и отправку сообщений.",
        SETTINGS_UNAVAILABLE:
            "Канал не сохранён. Проверьте доступность хранилища.",
    },
};
const en: typeof ru = {
    loadingVoice: "Loading voice channels…",
    failedVoice: "Couldn’t load channels. Refresh access.",
    retryVoice: "Retry loading channels",
    noVoice: "No voice channels available.",
    voice: "Voice channel",
    voices: "Voice channels",
    resetVoice: "Clear channel selection",
    here: "You’re here",
    servers: "Servers and channels",
    resetRoom: "Clear room selection",
    loading: "Loading servers…",
    failed: "Couldn’t refresh access. Try again.",
    empty: "No servers available yet.",
    rooms: "Discord rooms",
    server: "Server",
    saved: "Message channel saved.",
    refreshHint: "If the list hasn’t changed, select Refresh access.",
    invite: "Add bot",
    missing: "Message channel unavailable.",
    denied: "The bot can’t send messages.",
    required: "Setup required",
    configure: "Set up channel",
    channel: "Message channel",
    loadingText: "Loading channels…",
    saving: "Saving channel…",
    fixed: "The startup settings specify this channel. Remove that setting before choosing a channel here.",
    noText: "No channels available. Allow the bot to view a channel and send messages.",
    unavailable:
        "The previous channel is unavailable. Choose another or restore the bot’s permissions.",
    permissions:
        "The bot needs permission to view the channel and send messages.",
    close: "Close channel settings",
    about: "The bot will post the current track and its source here.",
    text: "Text channel",
    choose: "Choose a channel",
    reload: "Refresh list",
    save: "Save",
    inviteTo: "Add bot to",
    errors: {
        AUTH_CAPACITY:
            "Too many access checks are in progress. Try again shortly.",
        AUTH_UNAVAILABLE: "Couldn’t verify Discord access. Try again.",
        DISCORD_UNAVAILABLE: "Discord couldn’t confirm access. Try again.",
        REQUEST_TIMEOUT: "Access check timed out. Try again.",
        INVALID_RESPONSE:
            "The service returned an invalid response. Try again.",
        FORBIDDEN:
            "Access is no longer confirmed. Refresh access or check permissions.",
        GUILD_UNAVAILABLE:
            "This server is no longer available to your account.",
        REQUEST_FAILED: "Couldn’t verify the response. Try again.",
    },
    settingsErrors: {
        AUTH_FORBIDDEN:
            "Check the Manage Server permission and refresh access.",
        SETTINGS_CHANGED:
            "The setting has changed. Refresh the list and check your selection.",
        TEXT_CHANNEL_FIXED: "The channel is set at startup.",
        SETTINGS_BUSY: "Stop playback on this server and try again.",
        TEXT_CHANNEL_UNAVAILABLE:
            "Channel unavailable. Check that the bot can view it and send messages.",
        SETTINGS_UNAVAILABLE:
            "Channel not saved. Check that storage is available.",
    },
};

export const roomMessages = { ru, en } satisfies Record<Locale, typeof ru>;

export function roomError(
    code: string,
    locale: Locale,
    settings = false,
): string {
    const { errors, settingsErrors } = roomMessages[locale];

    if (settings && Object.hasOwn(settingsErrors, code)) {
        return settingsErrors[code as keyof typeof settingsErrors];
    }

    return Object.hasOwn(errors, code)
        ? errors[code as keyof typeof errors]
        : errors.REQUEST_FAILED;
}
