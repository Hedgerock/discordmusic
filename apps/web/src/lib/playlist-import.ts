import {
    boundedPreviewJson,
    parsePlaylistPreview,
    PlaylistPreviewFailure,
    unavailableReasons,
} from "@discordmusic/web/lib/playlist-preview";
import type {
    BrowserPlaylistPreview,
    SourceMode,
} from "@discordmusic/web/lib/playlist-preview";
import type { BrowserPlayback } from "@discordmusic/web/lib/playback";

export interface BrowserPlaylistImport {
    readonly id: string;
    readonly requestId: string;
    readonly guildId: string;
    readonly voiceChannelId: string;
    readonly sessionId: string | null;
    readonly state:
        | "checking"
        | "adding"
        | "cancelling"
        | "completed"
        | "cancelled"
        | "failed";
    readonly checked: number;
    readonly total: number;
    readonly addedPositions: readonly number[];
    readonly excluded: readonly {
        readonly position: number;
        readonly title: string;
        readonly code: string;
    }[];
    readonly preview: BrowserPlaylistPreview | null;
    readonly errorCode: string | null;
    readonly updatedAt: number;
}
const object = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
const uuid = (value: unknown): value is string =>
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        value,
    );
const id = (value: unknown): value is string =>
    typeof value === "string" &&
    /^[1-9][0-9]{0,19}$/.test(value) &&
    BigInt(value) <= 2n ** 64n - 1n;
const position = (value: unknown): value is number =>
    Number.isSafeInteger(value) &&
    (value as number) >= 0 &&
    (value as number) < 150;

export const importRunning = (report: BrowserPlaylistImport | null) =>
    Boolean(
        report && ["checking", "adding", "cancelling"].includes(report.state),
    );

export function parsePlaylistImport(value: unknown): BrowserPlaylistImport {
    if (
        !object(value) ||
        !uuid(value.id) ||
        !uuid(value.requestId) ||
        !id(value.guildId) ||
        !id(value.voiceChannelId) ||
        (value.sessionId !== null && !uuid(value.sessionId)) ||
        ![
            "checking",
            "adding",
            "cancelling",
            "completed",
            "cancelled",
            "failed",
        ].includes(value.state as string) ||
        !Number.isSafeInteger(value.checked) ||
        !Number.isSafeInteger(value.total) ||
        (value.checked as number) < 0 ||
        (value.total as number) > 150 ||
        (value.checked as number) > (value.total as number) ||
        !Array.isArray(value.addedPositions) ||
        value.addedPositions.length > 150 ||
        !value.addedPositions.every(position) ||
        new Set(value.addedPositions).size !== value.addedPositions.length ||
        !Array.isArray(value.excluded) ||
        value.excluded.length > 150 ||
        !value.excluded.every(
            (entry: unknown) =>
                object(entry) &&
                position(entry.position) &&
                typeof entry.title === "string" &&
                entry.title.length > 0 &&
                entry.title.length <= 512 &&
                typeof entry.code === "string" &&
                (entry.code === "QUEUE_FULL" ||
                    Object.hasOwn(unavailableReasons, entry.code)),
        ) ||
        new Set(
            value.excluded.map((entry: { position: number }) => entry.position),
        ).size !== value.excluded.length ||
        value.excluded.some(
            (entry: { position: number }) =>
                value.addedPositions instanceof Array &&
                value.addedPositions.includes(entry.position),
        ) ||
        (value.errorCode !== null &&
            (typeof value.errorCode !== "string" ||
                !/^[A-Z0-9_]{1,128}$/.test(value.errorCode))) ||
        !Number.isSafeInteger(value.updatedAt) ||
        (value.updatedAt as number) < 0
    ) {
        throw new PlaylistPreviewFailure(503, "INVALID_RESPONSE");
    }

    const preview =
        value.preview === null ? null : parsePlaylistPreview(value.preview);

    if (
        !preview &&
        (value.checked !== 0 ||
            value.total !== 0 ||
            value.addedPositions.length ||
            value.excluded.length)
    ) {
        throw new PlaylistPreviewFailure(503, "INVALID_RESPONSE");
    }

    if (
        preview &&
        (value.addedPositions.some(
            (index: number) => preview.items[index]?.status !== "admitted",
        ) ||
            value.excluded.some(
                (entry: { position: number; title: string }) =>
                    preview.items[entry.position]?.title !== entry.title,
            ))
    ) {
        throw new PlaylistPreviewFailure(503, "INVALID_RESPONSE");
    }

    return { ...value, preview } as unknown as BrowserPlaylistImport;
}
async function send(
    guildId: string,
    signal: AbortSignal,
    init?: RequestInit,
    suffix = "",
) {
    const response = await fetch(
        `/api/guilds/${encodeURIComponent(guildId)}/playback/imports${suffix}`,
        {
            ...init,
            signal,
            cache: "no-store",
            credentials: "same-origin",
            redirect: "error",
        },
    );
    const value = await boundedPreviewJson(response, signal);

    signal.throwIfAborted();

    if (!response.ok) {
        throw new PlaylistPreviewFailure(
            response.status,
            object(value) &&
                object(value.error) &&
                typeof value.error.code === "string"
                ? value.error.code
                : "REQUEST_FAILED",
        );
    }

    if (
        !object(value) ||
        value.schema !== 1 ||
        typeof value.available !== "boolean" ||
        (!value.available && value.operation !== null)
    ) {
        throw new PlaylistPreviewFailure(503, "INVALID_RESPONSE");
    }

    const operation =
        value.operation === null ? null : parsePlaylistImport(value.operation);

    if (operation && operation.guildId !== guildId) {
        throw new PlaylistPreviewFailure(503, "INVALID_RESPONSE");
    }

    return { available: value.available, operation };
}
export const readPlaylistImport = (guildId: string, signal: AbortSignal) =>
    send(guildId, signal);
export async function startPlaylistImport(
    snapshot: BrowserPlayback,
    voiceChannelId: string,
    url: string,
    mode: SourceMode,
    requestId: string,
    csrfToken: string,
    signal: AbortSignal,
) {
    const result = await send(snapshot.guildId, signal, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({
            requestId,
            voiceChannelId,
            url,
            mode,
            limit: mode === "track" ? 1 : mode === "radio" ? 25 : 150,
            expectedRuntimeId: snapshot.runtimeId,
            expectedSessionId: snapshot.sessionId,
            expectedRevision: snapshot.revision,
        }),
    });

    if (!result.operation || result.operation.requestId !== requestId) {
        throw new PlaylistPreviewFailure(503, "INVALID_RESPONSE");
    }

    return result;
}
export async function cancelPlaylistImport(
    report: BrowserPlaylistImport,
    csrfToken: string,
    signal: AbortSignal,
) {
    const result = await send(
        report.guildId,
        signal,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-CSRF-Token": csrfToken,
            },
            body: "{}",
        },
        `/${encodeURIComponent(report.id)}/cancel`,
    );

    if (!result.operation || result.operation.id !== report.id) {
        throw new PlaylistPreviewFailure(503, "INVALID_RESPONSE");
    }

    return result;
}
export function playlistImportError(cause: unknown): string {
    const code =
        cause instanceof PlaylistPreviewFailure
            ? cause.code
            : "IMPORT_UNCERTAIN";

    return (
        (
            {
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
                    "Ответ не подтверждён. Проверяется состояние операции; повторная команда не отправляется.",
                NO_PLAYABLE_TRACKS:
                    "В источнике не найдено доступных для воспроизведения записей.",
            } as Record<string, string>
        )[code] ??
        "Не удалось завершить добавление. Уже добавленные записи сохранены."
    );
}
