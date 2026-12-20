// Mirrored from the core boundary; contract tests keep both limits aligned.
export const upcomingQueueLimit = 150;

export interface BrowserTrack {
    readonly trackReference: string;
    readonly title: string;
    readonly artist: string;
    readonly durationSeconds: number;
    readonly attribution: string;
}
export type PlaybackState =
    | "idle"
    | "starting"
    | "playing"
    | "paused"
    | "transitioning"
    | "waiting"
    | "stopping"
    | "completed"
    | "stopped"
    | "failed";
export interface BrowserContributor {
    readonly userId: string;
    readonly displayName: string;
    readonly avatarUrl?: string;
}
export interface BrowserQueueItem {
    readonly itemId: string;
    readonly trackReference: string;
    readonly addedBy?: BrowserContributor;
}
export interface BrowserHistory extends BrowserQueueItem {
    readonly outcome: "completed" | "skipped" | "unavailable";
    readonly positionMs: number;
}
export interface BrowserPlayback {
    readonly runtimeId: string;
    readonly guildId: string;
    readonly revision: number;
    readonly controlVersion: number;
    readonly currentItemId: string | null;
    readonly currentAddedBy?: BrowserContributor;
    readonly queueVersion: number;
    readonly pauseRequested: boolean;
    readonly upcoming: readonly BrowserQueueItem[];
    readonly history: readonly BrowserHistory[];
    readonly tracks: readonly BrowserTrack[];
    readonly positionMs: number;
    readonly state: PlaybackState;
    readonly waitingUntil?: number;
    readonly sessionId: string | null;
    readonly voiceChannelId: string | null;
    readonly track: BrowserTrack | null;
    readonly error: { readonly code: string; readonly message: string } | null;
    readonly cleanupComplete: boolean | null;
}
export class PlaybackApiFailure extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
    ) {
        super("The playback request could not be completed.");
    }
}
const object = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string =>
    typeof value === "string" &&
    /^[1-9][0-9]{0,19}$/.test(value) &&
    BigInt(value) <= 2n ** 64n - 1n;
const uuid = (value: unknown): value is string =>
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        value,
    );
const text = (value: unknown, length: number): value is string =>
    typeof value === "string" && value.length > 0 && value.length <= length;
const errorCodes = new Set([
    "TEXT_ACCESS_REVOKED",
    "VOICE_ACCESS_REVOKED",
    "SERVER_MUTED",
    "SOURCE_UNAVAILABLE",
    "SOURCE_AUTH_REQUIRED",
    "NO_PLAYABLE_TRACKS",
    "PAUSE_EXPIRED",
    "PLAYBACK_FAILED",
    "DISCORD_UNAVAILABLE",
    "CLEANUP_INCOMPLETE",
]);

export const isPublicTrackReference = (value: unknown): value is string =>
    value === "audius:B0aN9" ||
    (typeof value === "string" &&
        /^youtube:[\w-]{11}:[a-f0-9]{64}$/.test(value));

function contributor(value: unknown): BrowserContributor | undefined {
    if (value === undefined) {
        return;
    }

    if (
        !object(value) ||
        !id(value.userId) ||
        !text(value.displayName, 128) ||
        !value.displayName.trim()
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    const safeAvatar =
        typeof value.avatarUrl === "string" &&
        new RegExp(
            `^https://cdn\\.discordapp\\.com/avatars/${value.userId}/(?:a_)?[a-f0-9]{32}\\.png\\?size=64$`,
        ).test(value.avatarUrl);

    return {
        userId: value.userId,
        displayName: value.displayName,
        ...(safeAvatar ? { avatarUrl: value.avatarUrl as string } : {}),
    };
}

function track(value: unknown): BrowserTrack {
    if (
        !object(value) ||
        !isPublicTrackReference(value.trackReference) ||
        !text(value.title, 256) ||
        !text(value.artist, 256) ||
        typeof value.durationSeconds !== "number" ||
        !Number.isFinite(value.durationSeconds) ||
        value.durationSeconds <= 0 ||
        value.durationSeconds > 86_400 ||
        !text(value.attribution, 4096)
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    return {
        trackReference: value.trackReference,
        title: value.title,
        artist: value.artist,
        durationSeconds: value.durationSeconds,
        attribution: value.attribution,
    };
}
export function parsePlayback(value: unknown): BrowserPlayback {
    if (
        !object(value) ||
        !uuid(value.runtimeId) ||
        !id(value.guildId) ||
        !Number.isSafeInteger(value.revision) ||
        (value.revision as number) < 0 ||
        !Number.isSafeInteger(value.controlVersion) ||
        (value.controlVersion as number) < 0 ||
        !Number.isSafeInteger(value.positionMs) ||
        (value.positionMs as number) < 0 ||
        ![
            "idle",
            "starting",
            "playing",
            "paused",
            "transitioning",
            "waiting",
            "stopping",
            "completed",
            "stopped",
            "failed",
        ].includes(value.state as string)
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    const idle = value.state === "idle";
    const terminal = ["completed", "stopped", "failed"].includes(
        value.state as string,
    );

    if (
        idle
            ? value.revision !== 0 ||
              value.sessionId !== null ||
              value.voiceChannelId !== null ||
              value.track !== null ||
              value.positionMs !== 0 ||
              value.controlVersion !== 0
            : !uuid(value.sessionId) || !id(value.voiceChannelId)
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    if (
        terminal
            ? typeof value.cleanupComplete !== "boolean"
            : value.cleanupComplete !== null
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    let failure: BrowserPlayback["error"] = null;

    if (value.state === "failed") {
        if (
            !object(value.error) ||
            !errorCodes.has(value.error.code as string) ||
            !text(value.error.message, 256)
        ) {
            throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
        }

        failure = {
            code: value.error.code as string,
            message: value.error.message,
        };
    } else if (value.error !== null) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    const currentTrack = idle ? null : track(value.track);
    const currentAddedBy = contributor(value.currentAddedBy);

    if (idle && currentAddedBy) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    if (
        !Number.isSafeInteger(value.queueVersion) ||
        (value.queueVersion as number) < (idle ? 0 : 1) ||
        typeof value.pauseRequested !== "boolean" ||
        (idle
            ? value.currentItemId !== null ||
              value.queueVersion !== 0 ||
              value.pauseRequested
            : !uuid(value.currentItemId)) ||
        (value.state === "paused" && !value.pauseRequested) ||
        (value.state === "playing" && value.pauseRequested) ||
        (terminal && value.pauseRequested) ||
        !Array.isArray(value.upcoming) ||
        value.upcoming.length > upcomingQueueLimit ||
        !Array.isArray(value.history) ||
        value.history.length > 20 ||
        !Array.isArray(value.tracks) ||
        value.tracks.length > (idle ? 0 : upcomingQueueLimit + 21)
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    const tracks = value.tracks.map(track);

    if (
        new Set(tracks.map((x) => x.trackReference)).size !== tracks.length ||
        (!idle &&
            (!currentTrack ||
                !tracks.some(
                    (x) => JSON.stringify(x) === JSON.stringify(currentTrack),
                )))
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    const decodeItem = (item: unknown): BrowserQueueItem => {
        if (
            !object(item) ||
            !uuid(item.itemId) ||
            !tracks.some((x) => x.trackReference === item.trackReference)
        ) {
            throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
        }

        return {
            itemId: item.itemId,
            trackReference: item.trackReference as string,
            ...(item.addedBy === undefined
                ? {}
                : { addedBy: contributor(item.addedBy)! }),
        };
    };
    const upcoming = value.upcoming.map(decodeItem);
    let waitingUntil: number | undefined;

    if (value.state === "waiting") {
        if (
            upcoming.length ||
            value.pauseRequested ||
            !Number.isSafeInteger(value.waitingUntil) ||
            !Number.isSafeInteger(value.serverTimeMs) ||
            Number(value.waitingUntil) <= 0 ||
            Number(value.serverTimeMs) <= 0
        ) {
            throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
        }

        // Translate the server deadline to the local clock, including after reload.
        waitingUntil =
            Date.now() +
            Math.max(
                0,
                Number(value.waitingUntil) - Number(value.serverTimeMs),
            );
    }

    const history = value.history.map((item: unknown): BrowserHistory => {
        const parsed = decodeItem(item);

        if (
            !object(item) ||
            !["completed", "skipped", "unavailable"].includes(
                item.outcome as string,
            ) ||
            !Number.isSafeInteger(item.positionMs) ||
            (item.positionMs as number) < 0 ||
            (item.positionMs as number) >
                tracks.find((x) => x.trackReference === parsed.trackReference)!
                    .durationSeconds *
                    1000
        ) {
            throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
        }

        return {
            ...parsed,
            outcome: item.outcome as BrowserHistory["outcome"],
            positionMs: item.positionMs as number,
        };
    });
    const referenced = new Set([
        ...(currentTrack ? [currentTrack.trackReference] : []),
        ...upcoming.map((item) => item.trackReference),
        ...history.map((item) => item.trackReference),
    ]);

    if (referenced.size !== tracks.length) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    const ids = [
        ...(idle ? [] : [value.currentItemId]),
        ...upcoming.map((x) => x.itemId),
        ...history.map((x) => x.itemId),
    ];

    if (
        new Set(ids).size !== ids.length ||
        (idle && (upcoming.length || history.length))
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    if (
        currentTrack &&
        (value.positionMs as number) > currentTrack.durationSeconds * 1000
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    return {
        runtimeId: value.runtimeId,
        guildId: value.guildId,
        revision: value.revision as number,
        positionMs: value.positionMs as number,
        controlVersion: value.controlVersion as number,
        currentItemId: value.currentItemId as string | null,
        ...(currentAddedBy ? { currentAddedBy } : {}),
        queueVersion: value.queueVersion as number,
        pauseRequested: value.pauseRequested,
        upcoming,
        history,
        tracks,
        state: value.state as PlaybackState,
        ...(waitingUntil !== undefined ? { waitingUntil } : {}),
        sessionId: value.sessionId as string | null,
        voiceChannelId: value.voiceChannelId as string | null,
        track: currentTrack,
        error: failure,
        cleanupComplete: value.cleanupComplete as boolean | null,
    };
}
export function newerPlayback(
    previous: BrowserPlayback | null,
    incoming: BrowserPlayback,
): BrowserPlayback | null {
    if (!previous) {
        return incoming;
    }

    if (
        incoming.guildId !== previous.guildId ||
        incoming.runtimeId !== previous.runtimeId ||
        incoming.revision <= previous.revision
    ) {
        return previous;
    }

    // A structural snapshot may have been sampled before an already received clock frame.
    if (
        incoming.sessionId === previous.sessionId &&
        incoming.currentItemId === previous.currentItemId &&
        incoming.positionMs < previous.positionMs
    ) {
        return { ...incoming, positionMs: previous.positionMs };
    }

    return incoming;
}
export function applyPosition(
    previous: BrowserPlayback | null,
    value: unknown,
): BrowserPlayback | null {
    if (
        !object(value) ||
        !uuid(value.runtimeId) ||
        !id(value.guildId) ||
        !uuid(value.sessionId) ||
        !uuid(value.currentItemId) ||
        !Number.isSafeInteger(value.revision) ||
        (value.revision as number) < 0 ||
        !Number.isSafeInteger(value.positionMs) ||
        (value.positionMs as number) < 0
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    if (
        !previous ||
        previous.runtimeId !== value.runtimeId ||
        previous.guildId !== value.guildId ||
        previous.sessionId !== value.sessionId ||
        previous.currentItemId !== value.currentItemId ||
        previous.revision !== value.revision
    ) {
        return previous;
    }

    if (
        !previous.track ||
        (value.positionMs as number) > previous.track.durationSeconds * 1000
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    if (
        previous.state !== "playing" ||
        (value.positionMs as number) <= previous.positionMs
    ) {
        return previous;
    }

    return { ...previous, positionMs: value.positionMs as number };
}
export function formatPlaybackTime(milliseconds: number): string {
    const seconds = Math.floor(milliseconds / 1000);

    return (
        String(Math.floor(seconds / 60)) +
        ":" +
        String(seconds % 60).padStart(2, "0")
    );
}
async function request(
    path: string,
    signal: AbortSignal,
    options: RequestInit = {},
): Promise<Response> {
    const response = await fetch(path, {
        ...options,
        signal,
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
    });

    if (!response.ok) {
        let code = "REQUEST_FAILED";

        try {
            const body: unknown = await response.json();

            if (
                object(body) &&
                object(body.error) &&
                typeof body.error.code === "string" &&
                /^[A-Z_]{1,64}$/.test(body.error.code)
            ) {
                code = body.error.code;
            }
        } catch {
            /* A proxy may return a non-JSON error. */
        }

        throw new PlaybackApiFailure(response.status, code);
    }

    return response;
}
export async function readCatalog(signal: AbortSignal): Promise<BrowserTrack> {
    const value: unknown = await (await request("/api/catalog", signal)).json();

    if (
        !object(value) ||
        !Array.isArray(value.tracks) ||
        value.tracks.length !== 1
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    return track(value.tracks[0]);
}
export async function readPlayback(
    guildId: string,
    signal: AbortSignal,
    reason: ConnectReason = "initial",
): Promise<BrowserPlayback> {
    if (!id(guildId)) {
        throw new PlaybackApiFailure(400, "INVALID_REQUEST");
    }

    const trace = browserTrace("snapshot", reason);
    let status: number | undefined;

    try {
        const response = await request(
            `/api/guilds/${guildId}/playback`,
            signal,
            trace ? { headers: { "X-Music-Trace": trace.id } } : {},
        );

        status = response.status;
        const snapshot = parsePlayback(await response.json());

        if (snapshot.guildId !== guildId) {
            throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
        }

        trace?.finish("ok", { revision: snapshot.revision, status });

        return snapshot;
    } catch (cause: unknown) {
        const abortReason = [
            "snapshot_timeout",
            "superseded",
            "effect_cleanup",
        ].includes(signal.reason as string)
            ? (signal.reason as
                  "snapshot_timeout" | "superseded" | "effect_cleanup")
            : "aborted";

        trace?.finish(
            signal.aborted
                ? abortReason
                : cause instanceof PlaybackApiFailure
                  ? cause.code === "INVALID_RESPONSE"
                      ? "invalid_response"
                      : "http_error"
                  : "transport_or_body",
            {
                status:
                    cause instanceof PlaybackApiFailure ? cause.status : status,
            },
        );

        throw cause;
    }
}
export async function startPlayback(
    guildId: string,
    voiceChannelId: string,
    trackReference: string,
    requestId: string,
    csrfToken: string,
    signal: AbortSignal,
): Promise<void> {
    const response = await request(`/api/guilds/${guildId}/playback`, signal, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ requestId, voiceChannelId, trackReference }),
    });
    const value: unknown = await response.json();

    if (
        response.status !== 202 ||
        !object(value) ||
        value.requestId !== requestId ||
        !uuid(value.sessionId)
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }
}
export async function stopPlayback(
    guildId: string,
    sessionId: string,
    csrfToken: string,
    signal: AbortSignal,
): Promise<void> {
    const response = await request(
        `/api/guilds/${guildId}/playback/${sessionId}/stop`,
        signal,
        {
            method: "POST",
            headers: { "X-CSRF-Token": csrfToken },
        },
    );
    const value: unknown = await response.json();

    if (![200, 202].includes(response.status) || !object(value)) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    const snapshot = parsePlayback(value.snapshot);

    if (snapshot.guildId !== guildId || snapshot.sessionId !== sessionId) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }
}
export async function setPlaybackPaused(
    guildId: string,
    sessionId: string,
    paused: boolean,
    expectedControlVersion: number,
    currentItemId: string,
    csrfToken: string,
    signal: AbortSignal,
): Promise<void> {
    const response = await request(
        `/api/guilds/${guildId}/playback/${sessionId}/${paused ? "pause" : "resume"}`,
        signal,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-CSRF-Token": csrfToken,
            },
            body: JSON.stringify({ expectedControlVersion, currentItemId }),
        },
    );
    const value: unknown = await response.json();

    if (response.status !== 200 || !object(value)) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    const snapshot = parsePlayback(value.snapshot);

    if (
        snapshot.guildId !== guildId ||
        snapshot.sessionId !== sessionId ||
        (paused
            ? snapshot.state !== "paused"
            : !["playing", "transitioning"].includes(snapshot.state) ||
              snapshot.pauseRequested)
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }
}
export type QueueOperation =
    | { readonly action: "add"; readonly trackReference: string }
    | { readonly action: "remove"; readonly itemId: string }
    | {
          readonly action: "move";
          readonly itemId: string;
          readonly beforeItemId: string | null;
          readonly expectedQueueVersion: number;
      }
    | { readonly action: "activate"; readonly itemId: string }
    | { readonly action: "next" | "previous" };
export interface PlaylistSelection {
    readonly trackReference?: string;
    readonly position: number;
    readonly videoId: string;
}
export interface PlaylistBatchReceipt {
    readonly revision: number;
    readonly itemIds: readonly string[];
}
export interface PlaylistStartReceipt extends PlaylistBatchReceipt {
    readonly sessionId: string;
}
export async function startPlaylistItems(
    snapshot: BrowserPlayback,
    voiceChannelId: string,
    url: string,
    items: readonly PlaylistSelection[],
    csrfToken: string,
    signal: AbortSignal,
    previewId?: string,
): Promise<PlaylistStartReceipt> {
    const requestId = crypto.randomUUID();
    const response = await request(
        `/api/guilds/${snapshot.guildId}/playback/${previewId ? "source" : "playlist"}`,
        signal,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-CSRF-Token": csrfToken,
            },
            body: JSON.stringify({
                requestId,
                voiceChannelId,
                url,
                items,
                ...(previewId ? { previewId } : {}),
                expectedRuntimeId: snapshot.runtimeId,
                expectedRevision: snapshot.revision,
            }),
        },
    );
    const value: unknown = await response.json();

    signal.throwIfAborted();

    if (
        response.status !== 202 ||
        !object(value) ||
        value.requestId !== requestId ||
        !uuid(value.sessionId) ||
        value.sessionId === snapshot.sessionId ||
        !Number.isSafeInteger(value.revision) ||
        (value.revision as number) <= snapshot.revision ||
        !Array.isArray(value.itemIds) ||
        !value.itemIds.length ||
        value.itemIds.length !== items.length ||
        !value.itemIds.every(uuid) ||
        new Set(value.itemIds).size !== value.itemIds.length
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    return {
        sessionId: value.sessionId,
        revision: value.revision as number,
        itemIds: Object.freeze([...value.itemIds] as string[]),
    };
}
export async function addPlaylistItems(
    snapshot: BrowserPlayback,
    url: string,
    items: readonly PlaylistSelection[],
    csrfToken: string,
    signal: AbortSignal,
    previewId?: string,
): Promise<PlaylistBatchReceipt> {
    const requestId = crypto.randomUUID();
    const response = await request(
        `/api/guilds/${snapshot.guildId}/playback/${snapshot.sessionId}/queue/${previewId ? "source" : "playlist"}`,
        signal,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-CSRF-Token": csrfToken,
            },
            body: JSON.stringify({
                requestId,
                expectedQueueVersion: snapshot.queueVersion,
                url,
                items,
                ...(previewId ? { previewId } : {}),
            }),
        },
    );
    const value: unknown = await response.json();

    signal.throwIfAborted();

    if (
        response.status !== 201 ||
        !object(value) ||
        value.requestId !== requestId ||
        value.sessionId !== snapshot.sessionId ||
        !Number.isSafeInteger(value.revision) ||
        (value.revision as number) <= snapshot.revision ||
        !Array.isArray(value.itemIds) ||
        value.itemIds.length !== items.length ||
        !value.itemIds.length ||
        !value.itemIds.every(uuid) ||
        new Set(value.itemIds).size !== value.itemIds.length
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    return {
        revision: value.revision as number,
        itemIds: Object.freeze([...value.itemIds] as string[]),
    };
}
export async function changeQueue(
    snapshot: BrowserPlayback,
    operation: QueueOperation,
    csrfToken: string,
    signal: AbortSignal,
): Promise<number> {
    const requestId = crypto.randomUUID();
    const base = `/api/guilds/${snapshot.guildId}/playback/${snapshot.sessionId}`;
    const suffix =
        operation.action === "add"
            ? "/queue/items"
            : operation.action === "remove"
              ? `/queue/items/${operation.itemId}`
              : operation.action === "move"
                ? `/queue/items/${operation.itemId}/move`
                : `/${operation.action}`;
    const extra =
        operation.action === "add"
            ? { trackReference: operation.trackReference }
            : operation.action === "move"
              ? { beforeItemId: operation.beforeItemId }
              : operation.action === "activate"
                ? {
                      itemId: operation.itemId,
                      currentItemId: snapshot.currentItemId,
                      expectedControlVersion: snapshot.controlVersion,
                  }
                : operation.action === "next" || operation.action === "previous"
                  ? {
                        currentItemId: snapshot.currentItemId,
                        expectedControlVersion: snapshot.controlVersion,
                    }
                  : {};
    const response = await request(base + suffix, signal, {
        method: operation.action === "remove" ? "DELETE" : "POST",
        headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({
            requestId,
            expectedQueueVersion:
                operation.action === "move"
                    ? operation.expectedQueueVersion
                    : snapshot.queueVersion,
            ...extra,
        }),
    });
    const value: unknown = await response.json();

    if (
        ![200, 201, 202].includes(response.status) ||
        !object(value) ||
        value.requestId !== requestId ||
        value.sessionId !== snapshot.sessionId ||
        !Number.isSafeInteger(value.revision) ||
        (value.revision as number) < snapshot.revision ||
        (operation.action === "add" && !uuid(value.itemId))
    ) {
        throw new PlaybackApiFailure(503, "INVALID_RESPONSE");
    }

    return value.revision as number;
}
export const playbackError = (code: string): string =>
    ({
        NOT_IN_VOICE_CHANNEL:
            "Для управления войдите в голосовой канал воспроизведения.",
        FORBIDDEN:
            "Доступ к этому каналу больше не подтверждён. Обновите доступ.",
        GUILD_UNAVAILABLE: "Сервер больше недоступен. Обновите доступ.",
        BOT_PERMISSIONS:
            "Боту не хватает прав на голосовой или текстовый канал.",
        PLAYBACK_BUSY: "На сервере уже выполняется музыкальный сеанс.",
        STALE_QUEUE: "Очередь уже изменилась. Состояние будет обновлено.",
        STALE_ITEM: "Текущий трек уже сменился. Состояние будет обновлено.",
        QUEUE_FULL: `Очередь заполнена: не более ${upcomingQueueLimit} следующих треков.`,
        SOURCE_PREVIEW_EXPIRED:
            "Предпросмотр устарел. Покажите записи и выберите их заново.",
        SOURCE_PREVIEW_MISMATCH:
            "Источник изменился. Обновите предпросмотр перед добавлением.",
        PLAYLIST_CHANGED:
            "Плейлист изменился. Обновите предпросмотр и выберите позиции заново.",
        PLAYLIST_ITEM_UNAVAILABLE:
            "Одна из выбранных записей больше не доступна для добавления. Обновите предпросмотр.",
        PLAYLIST_PREVIEW_UNAVAILABLE:
            "Добавление плейлистов временно недоступно.",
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
    })[code] ??
    "Не удалось выполнить запрос. Обновите состояние и попробуйте снова.";

export type ConnectReason = "initial" | "retry" | "command_recovery";
type Reason =
    | ConnectReason
    | "ok"
    | "http_error"
    | "invalid_response"
    | "transport_or_body"
    | "aborted"
    | "snapshot_timeout"
    | "superseded"
    | "effect_cleanup"
    | "stream_error"
    | "invalid_event"
    | "runtime_changed"
    | "snapshot_failed"
    | "resync";
interface Fields {
    readonly reason?: Reason | undefined;
    readonly status?: number | undefined;
    readonly revision?: number | undefined;
}
type Event =
    | "snapshot.start"
    | "snapshot.end"
    | "sse.start"
    | "sse.open"
    | "sse.snapshot"
    | "sse.close";
let pageId: string | undefined;

/** Opt-in per tab; no storage reads during rendering and no response bodies in logs. */
export function browserTrace(
    kind: "snapshot" | "sse",
    reason: ConnectReason = "initial",
) {
    try {
        if (
            typeof window === "undefined" ||
            window.sessionStorage.getItem("dm.diagnostics") !== "1"
        ) {
            return;
        }

        pageId ??= crypto.randomUUID();
        const runId = pageId;
        const id = crypto.randomUUID();
        const started = performance.now();
        let ended = false;
        const emit = (event: Event, fields: Fields = {}) => {
            try {
                const record: Record<string, string | number> = {
                    schema: 1,
                    origin: "browser",
                    runId,
                    timestamp: new Date().toISOString(),
                    requestId: id,
                    event,
                    durationMs:
                        Math.round((performance.now() - started) * 10) / 10,
                };

                for (const key of ["status", "revision"] as const) {
                    const value = fields[key];

                    if (
                        typeof value === "number" &&
                        Number.isSafeInteger(value) &&
                        value >= 0
                    ) {
                        record[key] = value;
                    }
                }

                if (
                    fields.reason &&
                    new Set(
                        "initial retry command_recovery ok http_error invalid_response transport_or_body aborted snapshot_timeout superseded effect_cleanup stream_error invalid_event runtime_changed snapshot_failed resync".split(
                            " ",
                        ),
                    ).has(fields.reason)
                ) {
                    record.reason = fields.reason;
                }

                console.info("[music-diagnostic] " + JSON.stringify(record));
            } catch {
                /* Logging does not own the request or stream. */
            }
        };
        const finish = (reason: Reason, fields: Fields = {}) => {
            if (ended) {
                return;
            }

            ended = true;
            emit(kind === "snapshot" ? "snapshot.end" : "sse.close", {
                ...fields,
                reason,
            });
        };

        emit(kind === "snapshot" ? "snapshot.start" : "sse.start", { reason });

        return { id, emit, finish };
    } catch {
        return; /* Blocked storage also disables diagnostics. */
    }
}
export type BrowserTrace = ReturnType<typeof browserTrace>;
