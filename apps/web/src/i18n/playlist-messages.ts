import type { Locale } from "@discordmusic/web/i18n/locale";

const plurals = new Intl.PluralRules("ru");

function selectedTracks(count: number): string {
    const category = plurals.select(count);

    if (category === "one") {
        return `Выбран ${count} трек`;
    }

    return `Выбрано ${count} ${category === "few" ? "трека" : "треков"}`;
}

const ru = {
    modes: { track: "Трек", playlist: "Плейлист", radio: "Радио" },
    links: {
        track: "Ссылка на трек YouTube",
        radio: "Ссылка на радиомикс YouTube",
        playlist: "Ссылка на плейлист YouTube",
    },
    preview: "Предпросмотр плейлиста",
    heading: "Добавление музыки по ссылке",
    source: "Источник музыки",
    submit: {
        search: {
            track: "Показать трек",
            playlist: "Показать треки",
            radio: "Показать радиомикс",
        },
        play: {
            track: "Включить трек по ссылке",
            playlist: "Включить плейлист",
            radio: "Включить радиомикс",
        },
        add: {
            track: "Добавить трек в очередь",
            playlist: "Добавить плейлист в очередь",
            radio: "Добавить радиомикс в очередь",
        },
    },
    auto: "Добавлять сразу",
    autoHint:
        "Если плеер свободен, начнётся воспроизведение. В очередь попадут доступные треки, для которых есть место. Пауза сохранится.",
    queued: "Треков в очереди",
    loading: "Получаем список треков…",
    cancel: "Отменить проверку",
    radioNotice:
        "Публичное радио может отличаться от вашего микса. Для точного порядка выберите обычный плейлист.",
    selection: "Выбор треков",
    select: "Выбрать треки",
    close: "Закрыть выбор треков",
    capacity: (count: number) => `Не добавлено: недостаточно места (${count})`,
    rejected: (count: number) =>
        `Исключено до добавления: ${count}. Причина указана у каждой записи ниже.`,
    availability: (total: number, available: number) =>
        `Позиций: ${total}. Доступно: ${available}.`,
    partial: (count: number) => `Прочитано позиций: ${count}. Список неполный.`,
    trackLoaded: "Трек загружен.",
    playlistLoaded: "Плейлист прочитан полностью.",
    more: "Загрузить ещё",
    limit: (limit: number) =>
        `Достигнут предел чтения: ${limit} позиций или три страницы. Оставшиеся записи не загружены.`,
    empty: "В плейлисте нет доступных для просмотра позиций.",
    item: (n: number, title: string) => `Выбрать позицию ${n}: ${title}`,
    ready: "Готово к добавлению",
    verified: "Есть проверенная запись в аудиокаталоге",
    pending: "Проверяется доступность…",
    terms: "Условия добавления",
    help: "В пакет попадут только выбранные показанные позиции, прошедшие предварительную проверку. Если принятая запись станет недоступна перед запуском, очередь перейдёт к следующей. Проверка метаданных не гарантирует непрерывность будущего аудиопотока.",
    selected: (count: number, free: number) =>
        `${selectedTracks(count)}. Свободных мест: ${free}.`,
    append: "Добавить выбранные в очередь",
    play: "Воспроизвести выбранные",
};

const en: typeof ru = {
    modes: { track: "Track", playlist: "Playlist", radio: "Radio" },
    links: {
        track: "YouTube track link",
        radio: "YouTube Mix link",
        playlist: "YouTube playlist link",
    },
    preview: "Playlist preview",
    heading: "Add music by link",
    source: "Music source",
    submit: {
        search: {
            track: "Preview track",
            playlist: "Preview playlist",
            radio: "Preview mix",
        },
        play: {
            track: "Play track from link",
            playlist: "Play playlist",
            radio: "Play mix",
        },
        add: {
            track: "Add track to queue",
            playlist: "Add playlist to queue",
            radio: "Add mix to queue",
        },
    },
    auto: "Add automatically",
    autoHint:
        "Start playback if the player is idle. Add available tracks until the queue is full. Paused playback stays paused.",
    queued: "Tracks in queue",
    loading: "Loading tracks…",
    cancel: "Cancel check",
    radioNotice:
        "Public radio may differ from your personal mix. For a fixed order, use a regular playlist.",
    selection: "Track selection",
    select: "Select tracks",
    close: "Close track selection",
    capacity: (count) => `Not added due to queue capacity (${count})`,
    rejected: (count) =>
        `Excluded before import: ${count}. See each track below for the reason.`,
    availability: (total, available) =>
        `Items: ${total}. Available: ${available}.`,
    partial: (count) => `Items loaded: ${count}. More are available.`,
    trackLoaded: "Track loaded.",
    playlistLoaded: "Full playlist loaded.",
    more: "Load more",
    limit: (limit) =>
        `Preview limit reached (${limit} items or three pages). Remaining items were not loaded.`,
    empty: "There are no items to preview in this playlist.",
    item: (n, title) => `Select item ${n}: ${title}`,
    ready: "Ready to add",
    verified: "Verified match in the audio catalog",
    pending: "Checking availability…",
    terms: "How tracks are added",
    help: "Only selected tracks that passed the initial check will be added. If a track becomes unavailable before playback, the player skips to the next one. Checking metadata cannot guarantee uninterrupted audio.",
    selected: (count, free) =>
        `${count} ${count === 1 ? "track" : "tracks"} selected. ${free} ${free === 1 ? "slot" : "slots"} left.`,
    append: "Add selected tracks to queue",
    play: "Play selected tracks",
};

export const playlistMessages = { ru, en } satisfies Record<Locale, typeof ru>;
