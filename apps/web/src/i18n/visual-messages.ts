import type { Locale } from "@discordmusic/web/i18n/locale";

const ru = {
    notices: {
        waiting: "Включите трек, чтобы увидеть визуализацию.",
        offline: "Визуализация ожидает подтверждения связи.",
        warming: "Готовим аудиовизуализацию…",
        ready: "Визуализация по звуку бота",
        paused: "Пауза · изображение зафиксировано",
        reduced: "Уменьшенное движение · неподвижный вид",
        stale: "Нет свежих аудиоданных. Изображение приостановлено.",
        unavailable: "Аудиоанализ недоступен. Изображение приостановлено.",
        invalid: "Данные визуализации некорректны. Изображение приостановлено.",
    },
    heading: "Визуализация",
    label: "Аудиовизуализация",
    view: "Вид визуализации",
    tunnel: "Туннель",
    ordinary: "Обычный плеер",
    color: "Цвет визуализации",
    appearance: "Оформление",
    base: "Базовый цвет",
    automatic: "Плавная смена цвета",
    hint: "Смена цвета действует во время воспроизведения. Настройки сохраняются в этом браузере.",
    unavailable: "Графика недоступна.",
    fallback: "Туннель недоступен. Включён обычный вид.",
    caption:
        "Звук воспроизводится в Discord. Визуализация следует позиции бота.",
};
const en: typeof ru = {
    notices: {
        waiting: "Play a track to start the visualizer.",
        offline: "Waiting for the connection to resume.",
        warming: "Preparing the visualizer…",
        ready: "Visualizer synced to the bot’s audio",
        paused: "Paused · Image frozen",
        reduced: "Reduced motion · Still image",
        stale: "No recent audio data. Visualizer paused.",
        unavailable: "Audio analysis unavailable. Visualizer paused.",
        invalid: "Invalid visualizer data. Visualizer paused.",
    },
    heading: "Visualizer",
    label: "Audio visualizer",
    view: "Visualizer mode",
    tunnel: "Tunnel",
    ordinary: "Standard player",
    color: "Visualizer color",
    appearance: "Appearance",
    base: "Base color",
    automatic: "Smooth color transitions",
    hint: "Colors change during playback. Settings are saved in this browser.",
    unavailable: "Graphics unavailable.",
    fallback: "Tunnel unavailable. Switched to standard view.",
    caption:
        "Audio plays in Discord. The visualizer follows the bot’s playback position.",
};

export const visualMessages = { ru, en } satisfies Record<Locale, typeof ru>;
