import type { IncomingMessage, ServerResponse } from "node:http";

import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";
import { playbackBody } from "@discordmusic/adapters/http/playback-json.js";
import type {
    PlaybackHttpContext,
    WebPlaybackOptions,
} from "@discordmusic/adapters/http/web-playback-handler.js";
import { PlaylistImportFailure } from "@discordmusic/adapters/session/playlist-import-types.js";
import type { PlaylistImports } from "@discordmusic/adapters/session/playlist-imports.js";
import type { YoutubeMode } from "@discordmusic/adapters/youtube/source-metadata.js";

const uuid = (value: unknown): value is string =>
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        value,
    );

export class PlaylistImportRoutes {
    constructor(
        private readonly options: WebPlaybackOptions,
        private readonly jobs: PlaylistImports | undefined,
    ) {}
    async route(
        request: IncomingMessage,
        response: ServerResponse,
        guildId: string,
        cancelId: string | undefined,
        context: PlaybackHttpContext,
    ) {
        const method = cancelId ? "POST" : "GET, POST";

        if (!method.split(", ").includes(request.method ?? "")) {
            response.writeHead(405, { Allow: method }).end();

            return;
        }

        if (
            !isDiscordId(guildId) ||
            (cancelId !== undefined && !uuid(cancelId))
        ) {
            throw new PlaylistImportFailure("INVALID_REQUEST", 400);
        }

        if (request.method === "POST") {
            context.assertMutation();
        }

        if (!this.jobs && request.method === "POST") {
            throw new PlaylistImportFailure(
                "PROGRESSIVE_IMPORT_UNAVAILABLE",
                501,
            );
        }

        const operation = await context.invoke(async (signal) => {
            const access = await this.options
                .commands(signal, context.assertCurrent)
                .read.execute({ actorId: context.session.user.id, guildId });

            signal.throwIfAborted();
            context.assertCurrent();

            if (access.status === "rejected") {
                throw new PlaylistImportFailure(
                    access.code,
                    access.code === "FORBIDDEN"
                        ? 403
                        : access.code === "GUILD_UNAVAILABLE"
                          ? 404
                          : 503,
                );
            }

            if (request.method === "GET") {
                return this.jobs?.read(context.session.key, guildId) ?? null;
            }

            const body = await playbackBody(request, signal);

            signal.throwIfAborted();
            context.assertCurrent();

            if (cancelId) {
                if (Object.keys(body).length) {
                    throw new PlaylistImportFailure("INVALID_REQUEST", 400);
                }

                return this.jobs!.cancel(
                    context.session.key,
                    guildId,
                    cancelId,
                );
            }

            const keys = [
                "requestId",
                "voiceChannelId",
                "url",
                "mode",
                "limit",
                "expectedRuntimeId",
                "expectedSessionId",
                "expectedRevision",
            ];
            const validLimit =
                body.mode === "track"
                    ? body.limit === 1
                    : body.mode === "radio"
                      ? body.limit === 25
                      : [50, 100, 150].includes(body.limit as number);

            if (
                Object.keys(body).length !== keys.length ||
                !keys.every((key) => Object.hasOwn(body, key)) ||
                !uuid(body.requestId) ||
                !uuid(body.expectedRuntimeId) ||
                (body.expectedSessionId !== null &&
                    !uuid(body.expectedSessionId)) ||
                !Number.isSafeInteger(body.expectedRevision) ||
                (body.expectedRevision as number) < 0 ||
                typeof body.voiceChannelId !== "string" ||
                !isDiscordId(body.voiceChannelId) ||
                typeof body.url !== "string" ||
                !body.url.trim() ||
                body.url.length > 2048 ||
                !["track", "playlist", "radio"].includes(body.mode as string) ||
                !validLimit
            ) {
                throw new PlaylistImportFailure("INVALID_REQUEST", 400);
            }

            return this.jobs!.start(
                {
                    requestId: body.requestId.toLowerCase(),
                    sessionKey: context.session.key,
                    actorId: context.session.user.id,
                    guildId,
                    voiceChannelId: body.voiceChannelId,
                    url: body.url.trim(),
                    mode: body.mode as YoutubeMode,
                    limit: body.limit as number,
                    expectedRuntimeId: body.expectedRuntimeId.toLowerCase(),
                    expectedSessionId:
                        body.expectedSessionId === null
                            ? null
                            : body.expectedSessionId.toLowerCase(),
                    expectedRevision: body.expectedRevision as number,
                    origin: {
                        runtimeId: access.snapshot.runtimeId,
                        sessionId: access.snapshot.sessionId,
                        revision: access.snapshot.revision,
                        state: access.snapshot.state,
                        cleanupComplete: access.snapshot.cleanupComplete,
                    },
                },
                context.assertCurrent,
            );
        }, context.signal);

        context.assertCurrent();
        const payload = JSON.stringify({
            schema: 1,
            available: Boolean(this.jobs),
            operation,
        });

        if (Buffer.byteLength(payload, "utf8") > 512 * 1024) {
            throw new PlaylistImportFailure("PLAYLIST_RESPONSE_TOO_LARGE", 503);
        }

        response
            .writeHead(request.method === "POST" ? 202 : 200, {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "no-store",
            })
            .end(payload);
    }
}
