import {
    ApiFailure,
    authErrorDescription,
    json,
    named,
} from "@discordmusic/web/lib/auth";

interface Choice {
    readonly id: string;
    readonly name: string;
    readonly category?: string;
}
export interface TextChannels {
    readonly version: string;
    readonly fixed: boolean;
    readonly unavailable: boolean;
    readonly selected: string | null;
    readonly channels: readonly Choice[];
}
const path = (guildId: string) => `/api/guilds/${guildId}/text-channel`;

function validOption(value: unknown): value is Choice {
    if (!named(value)) {
        return false;
    }

    return (
        !("category" in value) ||
        (typeof value.category === "string" &&
            value.category.length > 0 &&
            Array.from(value.category).length <= 100)
    );
}

export async function readTextChannels(
    guildId: string,
    signal: AbortSignal,
): Promise<TextChannels> {
    const result = await json(path(guildId), signal);

    if (
        !result ||
        typeof result !== "object" ||
        !("channels" in result) ||
        !Array.isArray(result.channels) ||
        result.channels.length > 1000 ||
        !result.channels.every(validOption) ||
        !("version" in result) ||
        typeof result.version !== "string" ||
        !/^[a-f0-9-]{36}$/.test(result.version) ||
        !("fixed" in result) ||
        typeof result.fixed !== "boolean" ||
        !("unavailable" in result) ||
        typeof result.unavailable !== "boolean" ||
        !("selected" in result) ||
        (result.selected !== null &&
            (typeof result.selected !== "string" ||
                !result.channels.some((item) => item.id === result.selected)))
    ) {
        throw new ApiFailure(503, "INVALID_RESPONSE");
    }

    return {
        channels: result.channels,
        version: result.version,
        fixed: result.fixed,
        unavailable: result.unavailable,
        selected: result.selected,
    };
}

export async function saveTextChannel(
    guildId: string,
    csrfToken: string,
    channelId: string,
    version: string,
    signal: AbortSignal,
) {
    const result = await json(
        path(guildId),
        signal,
        { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        JSON.stringify({ channelId, version }),
    );

    if (
        !result ||
        typeof result !== "object" ||
        !("saved" in result) ||
        result.saved !== true
    ) {
        throw new ApiFailure(503, "INVALID_RESPONSE");
    }
}

export function textChannelError(cause: unknown) {
    if (cause instanceof ApiFailure) {
        const message = {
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
        }[cause.code];

        if (message) {
            return message;
        }
    }

    return authErrorDescription(cause);
}
