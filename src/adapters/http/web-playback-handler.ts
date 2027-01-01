import type { IncomingMessage, ServerResponse } from "node:http";

import { acceptsQueueItems } from "@discordmusic/core/model/playback-session.js";
import { PlaylistImports } from "@discordmusic/adapters/session/playlist-imports.js";
import { PlaylistImportFailure } from "@discordmusic/adapters/session/playlist-import-types.js";
import { PlaylistImportRoutes } from "@discordmusic/adapters/http/playlist-import-routes.js";

import { youtubeReferencePattern } from "@discordmusic/adapters/youtube/source-metadata.js";
import { YoutubeProbeFailure } from "@discordmusic/adapters/youtube/probe-input.js";
import { parseYoutubeSelection } from "@discordmusic/adapters/youtube/preview-library.js";
import type { YoutubeLibrary } from "@discordmusic/adapters/youtube/preview-library.js";
import type { YoutubeMode } from "@discordmusic/adapters/youtube/source-metadata.js";
import {
    parsePlaylistSelection,
    PlaylistSelectionFailure,
    selectionWindowLimit,
    selectPlaylistItems,
} from "@discordmusic/adapters/catalog/playlist-selection.js";
import {
    isPlaylistWindowLimit,
    playlistPageSize,
} from "@discordmusic/adapters/catalog/youtube-playlist.js";
import {
    playlistPreviewLimitBytes,
    playlistRequestLimitBytes,
} from "@discordmusic/adapters/catalog/playlist-preview.js";
import type { PlaylistPreview } from "@discordmusic/adapters/catalog/playlist-preview.js";
import { PlaylistProbeFailure } from "@discordmusic/adapters/catalog/probe-http.js";
import { playlistDataError } from "@discordmusic/adapters/catalog/youtube-data-errors.js";
import { requestTrace } from "@discordmusic/adapters/diagnostics/http-diagnostics.js";
import type { DiagnosticTrace } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import type { StartPlaylistPlayback } from "@discordmusic/core/use-case/start-playlist-playback.js";
import type { ChangeQueue } from "@discordmusic/core/use-case/change-queue.js";
import type { QueueAction } from "@discordmusic/core/port/queue-commands-port.js";
import { PlaybackPayloadFailure } from "@discordmusic/adapters/http/playback-streams.js";
import type {
    ReadPlayback,
    SetPlaybackPaused,
    StartPlayback,
    StopPlayback,
} from "@discordmusic/core/use-case/control-playback.js";
import type {
    PlaybackSession,
    SessionRejectionCode,
    SessionTrack,
} from "@discordmusic/core/model/playback-session.js";
import type { WebSession } from "@discordmusic/adapters/auth/web-sessions.js";
import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";
import { AuthFailure } from "@discordmusic/adapters/auth/auth-types.js";
import { playbackBody } from "@discordmusic/adapters/http/playback-json.js";
import {
    playbackSnapshotLimitBytes,
    PlaybackStreams,
    publicSnapshot,
} from "@discordmusic/adapters/http/playback-streams.js";
import type { PlaybackStreamOptions } from "@discordmusic/adapters/http/playback-streams.js";

export interface WebPlaybackOptions extends PlaybackStreamOptions {
    readonly retainQueue?: (guildId: string, sessionId: string) => () => void;
    readonly track: SessionTrack;
    readonly youtube?: YoutubeLibrary;
    readonly playlistPreview?: (
        url: string,
        signal: AbortSignal,
        limit?: number,
    ) => Promise<PlaylistPreview>;
    readonly commands: (
        signal: AbortSignal,
        assertCurrent: () => void,
        trace?: DiagnosticTrace,
    ) => {
        readonly start: Pick<StartPlayback, "execute">;
        readonly startPlaylist?: Pick<StartPlaylistPlayback, "execute">;
        readonly stop: Pick<StopPlayback, "execute">;
        readonly read: Pick<ReadPlayback, "execute">;
        readonly pause: Pick<SetPlaybackPaused, "execute">;
        readonly queue: Pick<ChangeQueue, "execute">;
    };
    readonly now?: () => number;
    readonly userLimit?: number;
    readonly guildLimit?: number;
}
export interface PlaybackHttpContext {
    readonly session: WebSession;
    readonly signal: AbortSignal;
    readonly assertCurrent: () => void;
    readonly assertMutation: () => void;
    readonly invoke: <T>(
        job: (signal: AbortSignal) => Promise<T>,
        parent: AbortSignal,
    ) => Promise<T>;
}
export const playbackPath = (path: string) =>
    /^\/api\/guilds\/[^/]+\/playback\/imports(?:\/[^/]+\/cancel)?$/.test(
        path,
    ) ||
    path === "/api/catalog" ||
    /^\/api\/guilds\/[^/]+\/playback\/(?:playlist|source)$/.test(path) ||
    /^\/api\/guilds\/[^/]+\/playback\/playlist-preview(?:\/[^/]+\/verify)?$/.test(
        path,
    ) ||
    /^\/api\/guilds\/[^/]+\/playback\/[^/]+\/queue\/(?:playlist|source)$/.test(
        path,
    ) ||
    /^\/api\/guilds\/[^/]+\/playback(?:\/events|\/[^/]+\/(?:stop|pause|resume|next|previous|activate|queue\/items(?:\/[^/]+(?:\/move)?)?))?$/.test(
        path,
    );
const uuid = (value: unknown): value is string =>
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        value,
    );
const statusFor = (code: SessionRejectionCode): number => {
    if (
        ["INVALID_REQUEST", "TRACK_NOT_ALLOWED", "INVALID_CHANNEL"].includes(
            code,
        )
    ) {
        return 400;
    }

    if (code === "GUILD_UNAVAILABLE") {
        return 404;
    }

    if (
        ["FORBIDDEN", "NOT_IN_VOICE_CHANNEL", "BOT_PERMISSIONS"].includes(code)
    ) {
        return 403;
    }

    if (
        [
            "STALE_QUEUE",
            "STALE_ITEM",
            "QUEUE_FULL",
            "NO_NEXT_TRACK",
            "NO_PREVIOUS_TRACK",
            "PLAYBACK_BUSY",
            "STALE_SESSION",
            "REQUEST_CONFLICT",
            "CLEANUP_INCOMPLETE",
            "STALE_CONTROL",
            "PLAYBACK_NOT_READY",
        ].includes(code)
    ) {
        return 409;
    }

    return 503;
};

class PlaybackFailure extends Error {
    constructor(
        readonly code: string,
        readonly status: number,
    ) {
        super(code);
    }
}
export class WebPlaybackRoutes {
    private readonly imports: PlaylistImports | undefined;
    private readonly importRoutes: PlaylistImportRoutes | undefined;
    private readonly previewRunning = new Set<string>();
    private readonly verificationLimits = new Map<
        string,
        { until: number; count: number }
    >();
    private readonly previewLimits = new Map<
        string,
        { until: number; count: number }
    >();
    private readonly streams: PlaybackStreams | undefined;
    private readonly limits = new Map<
        string,
        { until: number; count: number }
    >();
    constructor(private readonly options?: WebPlaybackOptions) {
        this.streams = options ? new PlaybackStreams(options) : undefined;
        this.imports = options?.youtube
            ? new PlaylistImports({
                  youtube: options.youtube,
                  commands: options.commands,
                  ...(options.retainQueue
                      ? { retainQueue: options.retainQueue }
                      : {}),
                  ...(options.now ? { now: options.now } : {}),
              })
            : undefined;
        this.importRoutes = options
            ? new PlaylistImportRoutes(options, this.imports)
            : undefined;
    }
    revokeGuild(guildId: string) {
        this.imports?.revokeGuild(guildId);
        this.streams?.revokeGuild(guildId);
        this.options?.youtube?.revokeGuild(guildId);
    }
    revoke(sessionKey: string) {
        this.imports?.revoke(sessionKey);
        this.streams?.revoke(sessionKey);
        this.options?.youtube?.revoke(sessionKey);
    }
    close() {
        const closing = this.imports?.close() ?? Promise.resolve();

        this.streams?.close();
        this.options?.youtube?.close();
        this.limits.clear();
        this.previewLimits.clear();
        this.verificationLimits.clear();

        return closing;
    }
    private charge(
        actorId: string,
        guildId: string,
        preview = false,
        verification = false,
    ) {
        const now = (this.options?.now ?? Date.now)();
        const limits = verification
            ? this.verificationLimits
            : preview
              ? this.previewLimits
              : this.limits;

        for (const [key, value] of limits) {
            if (value.until <= now) {
                limits.delete(key);
            }
        }

        const pairs = [
            [
                `user:${actorId}`,
                verification
                    ? 180
                    : preview
                      ? 4
                      : (this.options?.userLimit ?? 12),
            ],
            [
                `guild:${guildId}`,
                verification
                    ? 360
                    : preview
                      ? 10
                      : (this.options?.guildLimit ?? 30),
            ],
        ] as const;

        if (
            pairs.some(([key, limit]) => (limits.get(key)?.count ?? 0) >= limit)
        ) {
            throw new PlaybackFailure("RATE_LIMITED", 429);
        }

        if (
            limits.size + pairs.filter(([key]) => !limits.has(key)).length >
            2000
        ) {
            throw new PlaybackFailure("COMMAND_CAPACITY", 503);
        }

        for (const [key] of pairs) {
            const value = limits.get(key) ?? {
                until: now + 60_000,
                count: 0,
            };

            value.count++;
            limits.set(key, value);
        }
    }
    async route(
        request: IncomingMessage,
        response: ServerResponse,
        path: string,
        context: PlaybackHttpContext,
    ): Promise<void> {
        try {
            await this.execute(request, response, path, context);
        } catch (cause: unknown) {
            let failure = cause;

            if (cause instanceof PlaylistImportFailure) {
                failure = new PlaybackFailure(cause.code, cause.status);
            }

            if (cause instanceof YoutubeProbeFailure) {
                const invalid = [
                    "INVALID_REQUEST",
                    "INVALID_YOUTUBE_URL",
                    "UNSUPPORTED_RADIO_URL",
                    "INVALID_PLAYLIST_URL",
                    "YOUTUBE_RADIO_NOT_SUPPORTED",
                ].includes(cause.code);
                const conflict = [
                    "SOURCE_PREVIEW_EXPIRED",
                    "SOURCE_PREVIEW_MISMATCH",
                    "SOURCE_PREVIEW_PENDING",
                    "PLAYLIST_CHANGED",
                ].includes(cause.code);

                failure = new PlaybackFailure(
                    cause.code,
                    invalid
                        ? 400
                        : conflict
                          ? 409
                          : cause.code === "SOURCE_BUSY"
                            ? 429
                            : 503,
                );
            }

            if (
                !(failure instanceof PlaybackFailure) &&
                !(failure instanceof PlaybackPayloadFailure)
            ) {
                throw failure;
            }

            if (response.destroyed || response.writableEnded) {
                return;
            }

            if (failure.status === 429) {
                response.setHeader("Retry-After", "60");
            }

            response
                .writeHead(failure.status, {
                    "Content-Type": "application/json; charset=utf-8",
                })
                .end(
                    JSON.stringify({
                        error: {
                            code: failure.code,
                            message: "Playback request could not be completed.",
                        },
                    }),
                );
        }
    }
    private async loadPlaylist(
        url: string,
        guildId: string,
        context: PlaybackHttpContext,
        signal: AbortSignal,
        before?: (snapshot: PlaybackSession) => void,
        limit = playlistPageSize,
        mode?: YoutubeMode,
    ): Promise<PlaylistPreview> {
        if (mode ? !this.options?.youtube : !this.options?.playlistPreview) {
            throw new PlaybackFailure("PLAYLIST_PREVIEW_UNAVAILABLE", 503);
        }

        const actorId = context.session.user.id;

        this.charge(actorId, guildId, true);

        if (this.previewRunning.has(actorId) || this.previewRunning.size >= 4) {
            throw new PlaybackFailure("PLAYLIST_PREVIEW_BUSY", 429);
        }

        this.previewRunning.add(actorId);
        const authorize = async () => {
            const access = await this.options!.commands(
                signal,
                context.assertCurrent,
            ).read.execute({ actorId, guildId });

            context.assertCurrent();
            signal.throwIfAborted();

            if (access.status === "rejected") {
                throw new PlaybackFailure(access.code, statusFor(access.code));
            }

            return access.snapshot;
        };

        try {
            const current = await authorize();

            before?.(current);
            const payload = mode
                ? await this.options!.youtube!.preview(
                      `${context.session.key}:${guildId}`,
                      url,
                      mode,
                      signal,
                      limit,
                      context.assertCurrent,
                  )
                : await this.options!.playlistPreview!(url, signal, limit);

            await authorize();

            return payload;
        } catch (cause: unknown) {
            if (cause instanceof PlaylistProbeFailure) {
                const invalid = [
                    "INVALID_PLAYLIST_URL",
                    "YOUTUBE_RADIO_NOT_SUPPORTED",
                ].includes(cause.code);

                throw new PlaybackFailure(
                    invalid ? cause.code : playlistDataError(cause.code),
                    invalid ? 400 : 503,
                );
            }

            throw cause;
        } finally {
            this.previewRunning.delete(actorId);
        }
    }
    private async verifyPreview(
        request: IncomingMessage,
        response: ServerResponse,
        guildId: string,
        previewId: string,
        context: PlaybackHttpContext,
    ) {
        if (request.method !== "POST") {
            response.writeHead(405, { Allow: "POST" }).end();

            return;
        }

        context.assertMutation();

        if (
            !isDiscordId(guildId) ||
            !uuid(previewId) ||
            !this.options?.youtube
        ) {
            throw new PlaybackFailure("INVALID_REQUEST", 400);
        }

        const actorId = context.session.user.id;

        this.charge(actorId, guildId, false, true);

        if (this.previewRunning.has(actorId) || this.previewRunning.size >= 4) {
            throw new PlaybackFailure("SOURCE_BUSY", 429);
        }

        this.previewRunning.add(actorId);

        try {
            const result = await context.invoke(async (signal) => {
                const body = await playbackBody(request, signal);

                if (
                    Object.keys(body).length !== 1 ||
                    typeof body.url !== "string" ||
                    body.url.length > 2048 ||
                    !body.url.trim()
                ) {
                    throw new PlaybackFailure("INVALID_REQUEST", 400);
                }

                const authorize = async () => {
                    const access = await this.options!.commands(
                        signal,
                        context.assertCurrent,
                    ).read.execute({ actorId, guildId });

                    context.assertCurrent();
                    signal.throwIfAborted();

                    if (access.status === "rejected") {
                        throw new PlaybackFailure(
                            access.code,
                            statusFor(access.code),
                        );
                    }
                };

                await authorize();
                const preview = await this.options!.youtube!.verify(
                    `${context.session.key}:${guildId}`,
                    body.url.trim(),
                    previewId,
                    signal,
                    context.assertCurrent,
                );

                await authorize();

                return preview;
            }, context.signal);

            context.assertCurrent();
            const json = JSON.stringify(result);

            if (Buffer.byteLength(json, "utf8") > playlistPreviewLimitBytes) {
                throw new PlaybackFailure("PLAYLIST_RESPONSE_TOO_LARGE", 503);
            }

            response
                .writeHead(200, {
                    "Content-Type": "application/json; charset=utf-8",
                })
                .end(json);
        } finally {
            this.previewRunning.delete(actorId);
        }
    }
    private async preview(
        request: IncomingMessage,
        response: ServerResponse,
        guildId: string,
        context: PlaybackHttpContext,
    ) {
        if (request.method !== "POST") {
            response.writeHead(405, { Allow: "POST" }).end();

            return;
        }

        context.assertMutation();

        if (!isDiscordId(guildId)) {
            throw new PlaybackFailure("INVALID_REQUEST", 400);
        }

        const result = await context.invoke(async (signal) => {
            const body = await playbackBody(request, signal);

            context.assertCurrent();

            if (
                Object.keys(body).some(
                    (key) => !["url", "limit", "mode"].includes(key),
                ) ||
                (Object.hasOwn(body, "mode") &&
                    !["track", "playlist", "radio"].includes(
                        body.mode as string,
                    )) ||
                (Object.hasOwn(body, "limit") &&
                    !(body.mode === "track"
                        ? body.limit === 1
                        : body.mode === "radio"
                          ? body.limit === 25
                          : isPlaylistWindowLimit(body.limit))) ||
                typeof body.url !== "string" ||
                !body.url.trim() ||
                body.url.length > 2048
            ) {
                throw new PlaybackFailure("INVALID_REQUEST", 400);
            }

            return this.loadPlaylist(
                body.url.trim(),
                guildId,
                context,
                signal,
                undefined,
                (body.limit as number | undefined) ??
                    (body.mode === "track"
                        ? 1
                        : body.mode === "radio"
                          ? 25
                          : playlistPageSize),
                (body.mode as YoutubeMode | undefined) ??
                    (this.options?.youtube ? "playlist" : undefined),
            );
        }, context.signal);

        context.assertCurrent();
        const json = JSON.stringify(result);

        if (Buffer.byteLength(json, "utf8") > playlistPreviewLimitBytes) {
            throw new PlaybackFailure("PLAYLIST_RESPONSE_TOO_LARGE", 503);
        }

        response
            .writeHead(200, {
                "Content-Type": "application/json; charset=utf-8",
            })
            .end(json);
    }
    private async pinnedSelection(
        body: Record<string, unknown>,
        guildId: string,
        context: PlaybackHttpContext,
        signal: AbortSignal,
    ) {
        if (!this.options?.youtube || !uuid(body.previewId)) {
            throw new PlaybackFailure("SOURCE_PREVIEW_EXPIRED", 409);
        }

        const access = await this.options
            .commands(signal, context.assertCurrent)
            .read.execute({ guildId, actorId: context.session.user.id });

        context.assertCurrent();
        signal.throwIfAborted();

        if (access.status === "rejected") {
            throw new PlaybackFailure(access.code, statusFor(access.code));
        }

        return this.options.youtube.select(
            `${context.session.key}:${guildId}`,
            (body.url as string).trim(),
            body.previewId,
            parseYoutubeSelection(body.items),
        );
    }
    private async startPlaylist(
        request: IncomingMessage,
        response: ServerResponse,
        guildId: string,
        context: PlaybackHttpContext,
        pinned = false,
    ) {
        if (request.method !== "POST") {
            response.writeHead(405, { Allow: "POST" }).end();

            return;
        }

        context.assertMutation();

        if (!isDiscordId(guildId)) {
            throw new PlaybackFailure("INVALID_REQUEST", 400);
        }

        const receipt = await context.invoke(async (signal) => {
            try {
                const body = await playbackBody(
                    request,
                    signal,
                    false,
                    pinned ? 32 * 1024 : playlistRequestLimitBytes,
                );
                const fields = [
                    "url",
                    "items",
                    "requestId",
                    "voiceChannelId",
                    "expectedRuntimeId",
                    "expectedRevision",
                    ...(pinned ? ["previewId"] : []),
                ];

                context.assertCurrent();

                if (
                    Object.keys(body).length !== fields.length ||
                    !fields.every((field) => Object.hasOwn(body, field)) ||
                    (pinned && !uuid(body.previewId)) ||
                    typeof body.url !== "string" ||
                    !body.url.trim() ||
                    body.url.length > 2048 ||
                    !uuid(body.requestId) ||
                    !uuid(body.expectedRuntimeId) ||
                    typeof body.voiceChannelId !== "string" ||
                    !isDiscordId(body.voiceChannelId) ||
                    !Number.isSafeInteger(body.expectedRevision) ||
                    (body.expectedRevision as number) < 0
                ) {
                    throw new PlaybackFailure("INVALID_REQUEST", 400);
                }

                const selected = pinned
                    ? parseYoutubeSelection(body.items)
                    : parsePlaylistSelection(body.items);
                const actor = { actorId: context.session.user.id, guildId };

                this.charge(actor.actorId, guildId);
                const command = this.options!.commands(
                    signal,
                    context.assertCurrent,
                    requestTrace(request),
                ).startPlaylist;

                if (!command) {
                    throw new PlaybackFailure("PLAYBACK_UNAVAILABLE", 503);
                }

                const selection = pinned
                    ? await this.pinnedSelection(body, guildId, context, signal)
                    : {
                          ...selectPlaylistItems(
                              await this.loadPlaylist(
                                  body.url.trim(),
                                  guildId,
                                  context,
                                  signal,
                                  undefined,
                                  selectionWindowLimit(selected),
                              ),
                              selected,
                          ),
                          expired: false,
                      };
                const { expired, ...batch } = selection;

                context.assertCurrent();
                signal.throwIfAborted();
                const result = await command.execute({
                    ...actor,
                    ...batch,
                    requestId: body.requestId.toLowerCase(),
                    voiceChannelId: body.voiceChannelId,
                    expectedRuntimeId: body.expectedRuntimeId.toLowerCase(),
                    expectedRevision: body.expectedRevision as number,
                });

                if (result.status === "rejected") {
                    if (expired && result.code === "TRACK_NOT_ALLOWED") {
                        throw new PlaybackFailure(
                            "SOURCE_PREVIEW_EXPIRED",
                            409,
                        );
                    }

                    throw new PlaybackFailure(
                        result.code,
                        statusFor(result.code),
                    );
                }

                return {
                    requestId: result.requestId,
                    sessionId: result.sessionId,
                    revision: result.revision,
                    itemIds: result.itemIds,
                };
            } catch (cause: unknown) {
                if (cause instanceof PlaylistSelectionFailure) {
                    throw new PlaybackFailure(
                        cause.code,
                        cause.code === "INVALID_REQUEST" ? 400 : 409,
                    );
                }

                throw cause;
            }
        }, context.signal);

        context.assertCurrent();
        response
            .writeHead(202, {
                "Content-Type": "application/json; charset=utf-8",
            })
            .end(JSON.stringify(receipt));
    }
    private async importPlaylist(
        request: IncomingMessage,
        response: ServerResponse,
        guildId: string,
        sessionId: string,
        context: PlaybackHttpContext,
        pinned = false,
    ) {
        if (request.method !== "POST") {
            response.writeHead(405, { Allow: "POST" }).end();

            return;
        }

        context.assertMutation();

        if (!isDiscordId(guildId) || !uuid(sessionId)) {
            throw new PlaybackFailure("INVALID_REQUEST", 400);
        }

        const receipt = await context.invoke(async (signal) => {
            try {
                const body = await playbackBody(
                    request,
                    signal,
                    false,
                    pinned ? 32 * 1024 : playlistRequestLimitBytes,
                );
                const fields = [
                    "url",
                    "items",
                    "requestId",
                    "expectedQueueVersion",
                    ...(pinned ? ["previewId"] : []),
                ];

                context.assertCurrent();

                if (
                    Object.keys(body).length !== fields.length ||
                    !fields.every((field) => Object.hasOwn(body, field)) ||
                    (pinned && !uuid(body.previewId)) ||
                    typeof body.url !== "string" ||
                    !body.url.trim() ||
                    body.url.length > 2048 ||
                    !uuid(body.requestId) ||
                    !Number.isSafeInteger(body.expectedQueueVersion) ||
                    (body.expectedQueueVersion as number) < 0
                ) {
                    throw new PlaybackFailure("INVALID_REQUEST", 400);
                }

                const selected = pinned
                    ? parseYoutubeSelection(body.items)
                    : parsePlaylistSelection(body.items);
                const actor = { actorId: context.session.user.id, guildId };

                this.charge(actor.actorId, guildId);
                const selection = pinned
                    ? await this.pinnedSelection(body, guildId, context, signal)
                    : {
                          ...selectPlaylistItems(
                              await this.loadPlaylist(
                                  body.url.trim(),
                                  guildId,
                                  context,
                                  signal,
                                  (snapshot) => {
                                      if (snapshot.sessionId !== sessionId) {
                                          throw new PlaybackFailure(
                                              "STALE_SESSION",
                                              409,
                                          );
                                      }

                                      if (!acceptsQueueItems(snapshot.state)) {
                                          throw new PlaybackFailure(
                                              "PLAYBACK_NOT_READY",
                                              409,
                                          );
                                      }
                                  },
                                  selectionWindowLimit(selected),
                              ),
                              selected,
                          ),
                          expired: false,
                      };
                const { expired, ...batch } = selection;

                context.assertCurrent();
                signal.throwIfAborted();
                const result = await this.options!.commands(
                    signal,
                    context.assertCurrent,
                    requestTrace(request),
                ).queue.execute({
                    ...actor,
                    ...batch,
                    action: "addMany",
                    sessionId,
                    requestId: body.requestId.toLowerCase(),
                    expectedQueueVersion: body.expectedQueueVersion as number,
                });

                if (result.status === "rejected") {
                    if (expired && result.code === "TRACK_NOT_ALLOWED") {
                        throw new PlaybackFailure(
                            "SOURCE_PREVIEW_EXPIRED",
                            409,
                        );
                    }

                    throw new PlaybackFailure(
                        result.code,
                        statusFor(result.code),
                    );
                }

                return result.receipt;
            } catch (cause: unknown) {
                if (cause instanceof PlaylistSelectionFailure) {
                    throw new PlaybackFailure(
                        cause.code,
                        cause.code === "INVALID_REQUEST" ? 400 : 409,
                    );
                }

                throw cause;
            }
        }, context.signal);

        context.assertCurrent();
        response
            .writeHead(201, {
                "Content-Type": "application/json; charset=utf-8",
            })
            .end(JSON.stringify(receipt));
    }
    private async execute(
        request: IncomingMessage,
        response: ServerResponse,
        path: string,
        context: PlaybackHttpContext,
    ) {
        if (!this.options || !this.streams) {
            throw new PlaybackFailure("PLAYBACK_UNAVAILABLE", 503);
        }

        const importPath = path.match(
            /^\/api\/guilds\/([^/]+)\/playback\/imports(?:\/([^/]+)\/cancel)?$/,
        );

        if (importPath) {
            if (request.method === "POST") {
                this.charge(context.session.user.id, importPath[1]!);
            }

            await this.importRoutes!.route(
                request,
                response,
                importPath[1]!,
                importPath[2],
                context,
            );

            return;
        }

        const verification = path.match(
            /^\/api\/guilds\/([^/]+)\/playback\/playlist-preview\/([^/]+)\/verify$/,
        );

        if (verification) {
            await this.verifyPreview(
                request,
                response,
                verification[1]!,
                verification[2]!,
                context,
            );

            return;
        }

        const preview = path.match(
            /^\/api\/guilds\/([^/]+)\/playback\/playlist-preview$/,
        );

        if (preview) {
            await this.preview(request, response, preview[1]!, context);

            return;
        }

        const initialPlaylist = path.match(
            /^\/api\/guilds\/([^/]+)\/playback\/(playlist|source)$/,
        );

        if (initialPlaylist) {
            await this.startPlaylist(
                request,
                response,
                initialPlaylist[1]!,
                context,
                initialPlaylist[2] === "source",
            );

            return;
        }

        const playlist = path.match(
            /^\/api\/guilds\/([^/]+)\/playback\/([^/]+)\/queue\/(playlist|source)$/,
        );

        if (playlist) {
            await this.importPlaylist(
                request,
                response,
                playlist[1]!,
                playlist[2]!.toLowerCase(),
                context,
                playlist[3] === "source",
            );

            return;
        }

        const match = path.match(
            /^\/api\/guilds\/([^/]+)\/playback(?:\/(events)|\/([^/]+)\/(stop|pause|resume|next|previous|activate|queue\/items)(?:\/([^/]+)(?:\/(move))?)?)?$/,
        );
        const action =
            match?.[4] === "queue/items"
                ? match[6]
                    ? "move"
                    : match[5]
                      ? "remove"
                      : "add"
                : match?.[4];

        if (match?.[5] && match[4] !== "queue/items") {
            throw new PlaybackFailure("INVALID_REQUEST", 400);
        }

        const method =
            action === "remove"
                ? "DELETE"
                : action
                  ? "POST"
                  : match && !match[2]
                    ? "GET, POST"
                    : "GET";

        if (!method.split(", ").includes(request.method ?? "")) {
            response.writeHead(405, { Allow: method }).end();

            return;
        }

        const send = (status: number, body: unknown) => {
            context.assertCurrent();
            const payload = JSON.stringify(body);

            if (
                Buffer.byteLength(payload, "utf8") > playbackSnapshotLimitBytes
            ) {
                throw new PlaybackPayloadFailure();
            }

            response
                .writeHead(status, {
                    "Content-Type": "application/json; charset=utf-8",
                })
                .end(payload);
        };

        if (path === "/api/catalog") {
            const {
                trackReference,
                title,
                artist,
                durationSeconds,
                attribution,
            } = this.options.track;

            send(200, {
                tracks: [
                    {
                        trackReference,
                        title,
                        artist,
                        durationSeconds,
                        attribution,
                    },
                ],
            });

            return;
        }

        const guildId = match?.[1];

        if (!isDiscordId(guildId ?? "")) {
            throw new AuthFailure("INVALID_REQUEST", 400);
        }

        const actor = { actorId: context.session.user.id, guildId: guildId! };
        const read = (signal: AbortSignal) =>
            context.invoke(async (operation) => {
                const result = await this.options!.commands(
                    operation,
                    context.assertCurrent,
                    requestTrace(request),
                ).read.execute(actor);

                context.assertCurrent();

                if (result.status === "rejected") {
                    throw new PlaybackFailure(
                        result.code,
                        statusFor(result.code),
                    );
                }

                return result.snapshot;
            }, signal);

        if (request.method === "GET") {
            if (match?.[2]) {
                if (!this.streams.hasCapacity(context.session.key)) {
                    throw new PlaybackFailure("SUBSCRIPTION_CAPACITY", 503);
                }

                await this.streams.open(request, response, guildId!, {
                    ...context,
                    read,
                    trace: requestTrace(request),
                });
            } else {
                send(200, publicSnapshot(await read(context.signal)));
            }

            return;
        }

        context.assertMutation();
        const body = await context.invoke(
            (signal) => playbackBody(request, signal, action === "stop"),
            context.signal,
        );

        context.assertCurrent();
        const exact = (keys: string[]) =>
            Object.keys(body).length === keys.length &&
            keys.every((key) => Object.hasOwn(body, key));
        const version = (key: string) =>
            Number.isSafeInteger(body[key]) && (body[key] as number) >= 0;

        if (action) {
            if (!uuid(match?.[3])) {
                throw new AuthFailure("INVALID_REQUEST", 400);
            }

            if (action === "stop") {
                if (!exact([])) {
                    throw new AuthFailure("INVALID_REQUEST", 400);
                }
            } else if (action === "pause" || action === "resume") {
                if (
                    !exact(["expectedControlVersion", "currentItemId"]) ||
                    !version("expectedControlVersion") ||
                    !uuid(body.currentItemId)
                ) {
                    throw new AuthFailure("INVALID_REQUEST", 400);
                }
            } else {
                const extra =
                    action === "add"
                        ? ["trackReference"]
                        : action === "move"
                          ? ["beforeItemId"]
                          : action === "next" ||
                              action === "previous" ||
                              action === "activate"
                            ? [
                                  "currentItemId",
                                  "expectedControlVersion",
                                  ...(action === "activate" ? ["itemId"] : []),
                              ]
                            : [];

                if (
                    !exact(["requestId", "expectedQueueVersion", ...extra]) ||
                    !uuid(body.requestId) ||
                    !version("expectedQueueVersion")
                ) {
                    throw new AuthFailure("INVALID_REQUEST", 400);
                }

                if (action === "activate" && !uuid(body.itemId)) {
                    throw new AuthFailure("INVALID_REQUEST", 400);
                }

                if (
                    (action === "move" || action === "remove") &&
                    !uuid(match?.[5])
                ) {
                    throw new AuthFailure("INVALID_REQUEST", 400);
                }

                if (
                    action === "add" &&
                    !(
                        body.trackReference ===
                            this.options.track.trackReference ||
                        (this.options.youtube &&
                            typeof body.trackReference === "string" &&
                            youtubeReferencePattern.test(body.trackReference))
                    )
                ) {
                    throw new AuthFailure("INVALID_REQUEST", 400);
                }

                if (
                    action === "move" &&
                    body.beforeItemId !== null &&
                    !uuid(body.beforeItemId)
                ) {
                    throw new AuthFailure("INVALID_REQUEST", 400);
                }

                if (
                    (action === "next" ||
                        action === "previous" ||
                        action === "activate") &&
                    (!uuid(body.currentItemId) ||
                        !version("expectedControlVersion"))
                ) {
                    throw new AuthFailure("INVALID_REQUEST", 400);
                }
            }
        } else if (
            !exact(["requestId", "voiceChannelId", "trackReference"]) ||
            !uuid(body.requestId) ||
            !isDiscordId(String(body.voiceChannelId ?? "")) ||
            typeof body.voiceChannelId !== "string" ||
            !(
                body.trackReference === this.options.track.trackReference ||
                (this.options.youtube &&
                    typeof body.trackReference === "string" &&
                    youtubeReferencePattern.test(body.trackReference))
            )
        ) {
            throw new AuthFailure("INVALID_REQUEST", 400);
        }

        this.charge(actor.actorId, actor.guildId);
        await context.invoke(async (signal) => {
            const commands = this.options!.commands(
                signal,
                context.assertCurrent,
                requestTrace(request),
            );
            const sessionId = match?.[3]?.toLowerCase();

            if (action === "pause" || action === "resume") {
                const result = await commands.pause.execute({
                    ...actor,
                    sessionId: sessionId!,
                    currentItemId: (body.currentItemId as string).toLowerCase(),
                    paused: action === "pause",
                    expectedControlVersion:
                        body.expectedControlVersion as number,
                });

                if (result.status === "rejected") {
                    throw new PlaybackFailure(
                        result.code,
                        statusFor(result.code),
                    );
                }

                send(200, { snapshot: publicSnapshot(result.snapshot) });
            } else if (action === "stop") {
                const result = await commands.stop.execute({
                    ...actor,
                    sessionId: sessionId!,
                });

                if (result.status === "rejected") {
                    throw new PlaybackFailure(
                        result.code,
                        statusFor(result.code),
                    );
                }

                this.imports?.cancelTarget(actor.guildId, sessionId!);
                send(result.status === "accepted" ? 202 : 200, {
                    snapshot: publicSnapshot(result.snapshot),
                });
            } else if (action) {
                let operation: QueueAction;

                if (action === "add") {
                    operation = {
                        action,
                        trackReference: body.trackReference as string,
                    };
                } else if (action === "remove") {
                    operation = { action, itemId: match![5]!.toLowerCase() };
                } else if (action === "move") {
                    operation = {
                        action,
                        itemId: match![5]!.toLowerCase(),
                        beforeItemId:
                            body.beforeItemId === null
                                ? null
                                : (body.beforeItemId as string).toLowerCase(),
                    };
                } else if (action === "activate") {
                    operation = {
                        action,
                        itemId: (body.itemId as string).toLowerCase(),
                        currentItemId: (
                            body.currentItemId as string
                        ).toLowerCase(),
                        expectedControlVersion:
                            body.expectedControlVersion as number,
                    };
                } else {
                    operation = {
                        action: action as "next" | "previous",
                        currentItemId: (
                            body.currentItemId as string
                        ).toLowerCase(),
                        expectedControlVersion:
                            body.expectedControlVersion as number,
                    };
                }

                const result = await commands.queue.execute({
                    ...actor,
                    ...operation,
                    sessionId: sessionId!,
                    requestId: (body.requestId as string).toLowerCase(),
                    expectedQueueVersion: body.expectedQueueVersion as number,
                });

                if (result.status === "rejected") {
                    throw new PlaybackFailure(
                        result.code,
                        statusFor(result.code),
                    );
                }

                send(
                    action === "add"
                        ? 201
                        : action === "next" ||
                            action === "previous" ||
                            action === "activate"
                          ? 202
                          : 200,
                    result.receipt,
                );
            } else {
                const result = await commands.start.execute({
                    ...actor,
                    requestId: (body.requestId as string).toLowerCase(),
                    voiceChannelId: body.voiceChannelId as string,
                    trackReference: body.trackReference as string,
                });

                if (result.status === "rejected") {
                    throw new PlaybackFailure(
                        result.code,
                        statusFor(result.code),
                    );
                }

                send(202, {
                    requestId: result.requestId,
                    sessionId: result.sessionId,
                });
            }
        }, context.signal);
    }
}
