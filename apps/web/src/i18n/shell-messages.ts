import { productName } from "@discordmusic/web/i18n/brand";
import type { Locale } from "@discordmusic/web/i18n/locale";

const ru = {
    title: `${productName} — музыкальный бот для Discord с общей очередью`,
    description:
        "Слушайте музыку вместе в голосовом канале Discord. Добавляйте треки, плейлисты и радиомиксы YouTube по ссылке и управляйте общей очередью.",
    home: `${productName} — главная`,
    heading: `${productName} — музыка для вашей комнаты`,
    connection: "Подключение к сервису",
    lost: "Нет связи с плеером",
    reconnecting: "Восстанавливаем связь…",
    refresh: "Проверить снова",
    room: "Музыкальная комната",
    language: "Язык интерфейса",
    together: "Музыка объединяет.",
    audio: "Звук остаётся в Discord.",
    health: {
        loading: {
            label: "Проверяем доступность…",
            description: "Устанавливаем соединение с музыкальным сервисом.",
        },
        ready: {
            label: "Сервис готов",
            description: "Соединение установлено.",
        },
        unavailable: {
            label: "Сервис пока не готов",
            description:
                "Соединение установлено. Воспроизведение пока недоступно.",
        },
        failed: {
            label: "Не удалось подключиться",
            description: "Проверьте соединение и попробуйте ещё раз.",
        },
    },
    account: {
        player: "Плеер Discord",
        room: "Комната Discord",
        listening: "ПРОСЛУШИВАНИЕ",
        heading: "Ваша комната",
        platforms: "Платформы",
        signedIn: "Вы вошли",
        youtube: {
            public: "Без входа",
            preview: "Превью",
            disabled: "Отключён",
            unknown: "Нет данных",
        },
        hint: "Войдите, чтобы увидеть доступные серверы и голосовые каналы.",
        controls: "Действия аккаунта",
        refresh: "Обновить доступ",
        ending: "Выходим…",
        logout: "Выйти",
        retry: "Повторить проверку входа",
        login: "Войти через Discord",
    },
    session: {
        checkWarning:
            "Не удалось перепроверить вход. Повторите проверку, когда связь восстановится.",
        denied: "Вход отменён. Его можно начать снова.",
        failed: "Не удалось завершить вход. Попробуйте ещё раз.",
        unavailable: "Вход временно недоступен. Попробуйте позже.",
        invalid: "Сессия больше не действует. Войдите снова.",
        expired: "Срок входа истёк. Войдите снова.",
        checkingLogout: "Проверяем результат выхода.",
        signedOut: "Вы вышли из аккаунта.",
        logoutFailed:
            "Не удалось выйти. Проверьте соединение и попробуйте снова.",
    },
    welcome: {
        loading: "Загружаем плеер…",
        anonymous: "Любимые треки. Хорошая компания.",
        signIn: "Войдите через Discord, соберите очередь и слушайте музыку вместе. Звук играет в вашем голосовом канале.",
        unavailable: "Не удалось проверить доступ",
        retry: "Проверьте соединение и повторите проверку в разделе «Ваша комната».",
        empty: "Пока нет доступных серверов",
        checkServers:
            "Убедитесь, что бот добавлен на ваш сервер, и обновите доступ.",
        installed: "Бот уже на сервере",
        install: "Добавьте бота на сервер",
        configure:
            "Для запуска плеера нужно настроить текстовый канал для сообщений бота.",
        setup: "В разделе «Ваша комната» выберите сервер и подтвердите установку в Discord.",
        choose: "Выберите свою комнату",
        select: "Выберите сервер и голосовой канал. Здесь появятся плеер и общая очередь.",
        join: "Войдите в голосовой канал Discord и нажмите «Обновить доступ». Комнату можно выбрать вручную.",
        queue: "Общая очередь",
        visualization: "Живая визуализация",
        voice: "Ваш голосовой канал",
    },
};

const en: typeof ru = {
    title: `${productName} — Music bot for Discord with a shared queue`,
    description:
        "Listen together in a Discord voice channel. Add YouTube tracks, playlists and mixes by link and manage a shared queue with friends.",
    home: `${productName} — Home`,
    heading: `${productName} — Music for your room`,
    connection: "Service connection",
    lost: "Player disconnected",
    reconnecting: "Reconnecting…",
    refresh: "Check again",
    room: "Music room",
    language: "Interface language",
    together: "Music brings us together.",
    audio: "Audio stays in Discord.",
    health: {
        loading: {
            label: "Checking service…",
            description: "Connecting to the music service.",
        },
        ready: {
            label: "Service ready",
            description: "Connected to the music service.",
        },
        unavailable: {
            label: "Service not ready",
            description: "Connected. Playback is currently unavailable.",
        },
        failed: {
            label: "Connection failed",
            description: "Check your connection and try again.",
        },
    },
    account: {
        player: "Discord player",
        room: "Discord room",
        listening: "LISTENING",
        heading: "Your room",
        platforms: "Platforms",
        signedIn: "Signed in",
        youtube: {
            public: "No sign-in",
            preview: "Preview only",
            disabled: "Disabled",
            unknown: "Unknown",
        },
        hint: "Sign in to see available servers and voice channels.",
        controls: "Account actions",
        refresh: "Refresh access",
        ending: "Signing out…",
        logout: "Sign out",
        retry: "Retry sign-in check",
        login: "Sign in with Discord",
    },
    session: {
        checkWarning:
            "Couldn’t verify your sign-in. Try again when you’re back online.",
        denied: "Sign-in cancelled. You can try again.",
        failed: "Couldn’t complete sign-in. Try again.",
        unavailable: "Sign-in is temporarily unavailable. Try again later.",
        invalid: "Your session is no longer valid. Sign in again.",
        expired: "Your session has expired. Sign in again.",
        checkingLogout: "Checking if you’re signed out.",
        signedOut: "You’re signed out.",
        logoutFailed: "Couldn’t sign out. Check your connection and try again.",
    },
    welcome: {
        loading: "Loading player…",
        anonymous: "Favourite tracks. Great company.",
        signIn: "Sign in with Discord, build a queue and listen together in your voice channel.",
        unavailable: "Couldn’t verify access",
        retry: "Check your connection and try again under Your room.",
        empty: "No servers available yet",
        checkServers:
            "Make sure the bot has joined your server, then refresh access.",
        installed: "The bot is on your server",
        install: "Add the bot to your server",
        configure:
            "Choose a text channel for bot messages to start using the player.",
        setup: "Select a server under Your room and confirm the installation in Discord.",
        choose: "Choose your room",
        select: "Select a server and a voice channel to see the player and shared queue here.",
        join: "Join a Discord voice channel and select Refresh access. You can also choose a room manually.",
        queue: "Shared queue",
        visualization: "Live visualizer",
        voice: "Your voice channel",
    },
};

export type SessionMessage = keyof typeof ru.session | "";
export const shellMessages = { ru, en } satisfies Record<Locale, typeof ru>;
