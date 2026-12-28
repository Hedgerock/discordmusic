import type { Locale } from "@discordmusic/web/i18n/locale";

const ru = {
    checking: (checked: number, total: number) =>
        `Проверяем доступность: ${checked} из ${total}…`,
    changed: "Плейлист изменился. Выбор сброшен. Проверьте обновлённый список.",
    tooMany:
        "Выбранный пакет не помещается. Уменьшите выбор. Частичное добавление не выполняется.",
    wait: "Дождитесь подтверждённого завершения текущего сеанса и выберите голосовой канал.",
    cancelled: "Проверка отменена.",
    connection:
        "Не удалось обновить состояние добавления. Проверка будет повторена.",
    busy: "Добавление уже выполняется.",
    starting: "Запускаем добавление…",
    stopping: "Останавливаем дальнейшее добавление…",
    stop: "Остановить добавление",
    reading: "Читаем источник и готовим добавление…",
    complete: (added: number, excluded: number) =>
        `Добавлено: ${added}. Не добавлено: ${excluded}.`,
    progress: (checked: number, total: number, added: number) =>
        `Проверено: ${checked}/${total}. Добавлено: ${added}.`,
    read: (count: number) => `Прочитано позиций: ${count}.`,
    full: (count: number) => `Очередь заполнена. Не добавлено: ${count}.`,
    started: (count: number) => `Запуск принят. Треков: ${count}.`,
    added: (count: number) => `Добавлено в очередь: ${count}.`,
    feedback: {
        access: "Добавление не выполнено. Подтвердите доступ и выберите голосовой канал.",
        empty: "Доступных позиций для добавления нет.",
        start: "Проверяем выбранные позиции и запускаем плейлист…",
        append: "Проверяем выбранные позиции и добавляем пакет…",
        accepted:
            "Пакет принят. Сеанс изменился или состояние ещё не подтверждено. Проверьте очередь.",
        uncertain:
            "Ответ команды не получен. Исход проверяется по очереди. Повторная отправка не выполняется.",
        recovered:
            "Состояние очереди обновлено. Проверьте список: повторная команда не отправлялась.",
        context:
            "Сеанс или канал изменился во время поиска. Проверьте список и добавьте треки вручную.",
    },
};

const en: typeof ru = {
    checking: (checked, total) =>
        `Checking availability: ${checked} of ${total}…`,
    changed:
        "The playlist changed. Review the updated list and select tracks again.",
    tooMany: "Select fewer tracks. The entire selection must fit in the queue.",
    wait: "Wait for the current session to end and select a voice channel.",
    cancelled: "Check cancelled.",
    connection: "Could not refresh import progress. Retrying soon.",
    busy: "An import is already running.",
    starting: "Starting import…",
    stopping: "Stopping import…",
    stop: "Stop import",
    reading: "Reading the source and preparing the import…",
    complete: (added, excluded) => `Added: ${added}. Not added: ${excluded}.`,
    progress: (checked, total, added) =>
        `Checked: ${checked}/${total}. Added: ${added}.`,
    read: (count) => `Items loaded: ${count}.`,
    full: (count) => `Queue full. Not added: ${count}.`,
    started: (count) => `Playback requested. Tracks: ${count}.`,
    added: (count) => `Added to queue: ${count}.`,
    feedback: {
        access: "Tracks could not be added. Refresh access and select a voice channel.",
        empty: "No tracks are available to add.",
        start: "Checking selected tracks and starting playback…",
        append: "Checking selected tracks and adding them to the queue…",
        accepted:
            "Tracks accepted. The session changed or is still awaiting confirmation. Check the queue.",
        uncertain:
            "No response yet. Checking the queue without resending the request.",
        recovered:
            "Queue refreshed. Check the list. The request was not sent again.",
        context:
            "The session or channel changed during the search. Review the list and add tracks manually.",
    },
};

export const importMessages = { ru, en } satisfies Record<Locale, typeof ru>;
export type ImportFeedback =
    | ""
    | keyof typeof ru.feedback
    | { readonly kind: "full" | "started" | "added"; readonly count: number }
    | { readonly error: string };
