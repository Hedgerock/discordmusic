import type { IncomingMessage, ServerResponse } from "node:http";

import { requestTrace } from "@discordmusic/adapters/diagnostics/http-diagnostics.js";
import type { DiagnosticTrace } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import type { WebAuthConfig } from "@discordmusic/app/web-auth-config.js";
import type { UserDirectoryPort } from "@discordmusic/core/port/user-directory-port.js";
import type {
    AvailableGuild,
    AvailableVoiceChannel,
    VoiceDirectoryResult,
} from "@discordmusic/core/model/user-directory.js";
import {
    BrowseGuilds,
    BrowseVoiceChannels,
} from "@discordmusic/core/use-case/browse-guilds.js";
import {
    AuthFailure,
    checkAbort,
} from "@discordmusic/adapters/auth/auth-types.js";
import type { OAuthProvider } from "@discordmusic/adapters/auth/auth-types.js";
import {
    sameNonce,
    WebSessions,
} from "@discordmusic/adapters/auth/web-sessions.js";
import type { WebSession } from "@discordmusic/adapters/auth/web-sessions.js";
import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";
import {
    playbackPath,
    WebPlaybackRoutes,
} from "@discordmusic/adapters/http/web-playback-handler.js";
import type { WebPlaybackOptions } from "@discordmusic/adapters/http/web-playback-handler.js";
import type { GuildTextChannels } from "@discordmusic/adapters/discord/guild-text-channels.js";
import { handleTextChannel } from "@discordmusic/adapters/http/text-channel-route.js";
import { VoiceRoomChanges } from "@discordmusic/adapters/http/voice-room-changes.js";
import {
    canViewQuota,
    quotaPath,
    readQuota,
} from "@discordmusic/adapters/http/youtube-quota.js";
import type { YoutubeDataUsage } from "@discordmusic/adapters/diagnostics/youtube-data-usage.js";

export interface WebAuthOptions {
    readonly config: WebAuthConfig;
    readonly provider: OAuthProvider;
    readonly configuredGuildIds: readonly string[];
    readonly textChannels?: Pick<GuildTextChannels, "summary" | "execute">;
    readonly discovery?: {
        readonly isReady: () => boolean;
        readonly installed: (id: string) => boolean;
    };
    readonly directory: (signal: AbortSignal) => UserDirectoryPort;
    readonly watchVoice?: (
        changed: (actorId?: string) => void,
        peersChanged: (channelId: string) => void,
    ) => () => void;
    readonly store?: WebSessions;
    readonly maxInFlight?: number;
    readonly playback?: WebPlaybackOptions;
    readonly youtubeUsage?: Pick<YoutubeDataUsage, "snapshot">;
}
async function directoryScope(
    options: WebAuthOptions,
    token: string,
    signal: AbortSignal,
) {
    const { configuredGuildIds, provider, discovery } = options;

    if (!discovery) {
        const ids = await provider.guildIds(token, configuredGuildIds, signal);

        return {
            ids,
            visible: configuredGuildIds,
            configured: configuredGuildIds,
            invitations: [],
        };
    }

    if (!discovery.isReady() || !provider.memberships) {
        throw new AuthFailure("AUTH_UNAVAILABLE", 503);
    }

    const memberships = await provider.memberships(token, signal);

    if (!discovery.isReady()) {
        throw new AuthFailure("AUTH_UNAVAILABLE", 503);
    }

    const ids = memberships.map(({ id }) => id);
    const visible = ids.filter(discovery.installed);
    const configured = visible.filter((id) => configuredGuildIds.includes(id));
    const invitations = memberships.flatMap(({ id, invitationName }) =>
        invitationName && !discovery.installed(id)
            ? [
                  {
                      id,
                      name: invitationName,
                      inviteClientId: options.config.clientId,
                  },
              ]
            : [],
    );

    return { ids, visible, configured, invitations };
}

function cookie(request: IncomingMessage, name: string): string | undefined {
    const value = request.headers.cookie;

    if (!value || value.length > 8192) {
        return;
    }

    const values = value
        .split(";")
        .map((part) => part.trim())
        .filter((part) => part.startsWith(`${name}=`));

    return values.length === 1 ? values[0]!.slice(name.length + 1) : undefined;
}
function emptyBody(request: IncomingMessage): Promise<void> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const clean = () => {
            request.off("data", data);
            request.off("end", end);
            request.off("error", failed);
            request.off("aborted", failed);
        };
        const failed = () => {
            clean();
            reject(new AuthFailure("INVALID_REQUEST", 400));
        };
        const data = (chunk: Buffer) => {
            size += chunk.length;

            if (size > 4096) {
                clean();
                request.resume();
                reject(new AuthFailure("PAYLOAD_TOO_LARGE", 413));
            } else {
                chunks.push(chunk);
            }
        };
        const end = () => {
            clean();

            if (size === 0) {
                resolve();

                return;
            }

            try {
                if (
                    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
                        request.headers["content-type"] ?? "",
                    )
                ) {
                    throw new Error();
                }

                const value: unknown = JSON.parse(
                    Buffer.concat(chunks).toString("utf8"),
                );

                if (
                    value === null ||
                    typeof value !== "object" ||
                    Array.isArray(value) ||
                    Object.keys(value).length
                ) {
                    throw new Error();
                }

                resolve();
            } catch {
                reject(new AuthFailure("INVALID_REQUEST", 400));
            }
        };

        request.on("data", data);
        request.once("end", end);
        request.once("error", failed);
        request.once("aborted", failed);
    });
}
const messages: Record<string, string> = {
    TEXT_CHANNEL_UNAVAILABLE: "Select an available text channel.",
    TEXT_CHANNEL_FIXED: "This channel is configured at startup.",
    SETTINGS_CHANGED: "Reload the channel list.",
    SETTINGS_BUSY: "Finish playback before changing channels.",
    SETTINGS_UNAVAILABLE: "Could not save channel settings.",
    AUTH_REQUIRED: "Sign-in required.",
    INVALID_LOGIN: "Sign-in could not be completed.",
    AUTH_FORBIDDEN: "Action denied.",
    AUTH_CAPACITY: "Sign-in service is busy.",
    AUTH_UNAVAILABLE: "Sign-in service is unavailable.",
    INVALID_REQUEST: "Invalid request.",
    PAYLOAD_TOO_LARGE: "Request is too large.",
    FORBIDDEN: "Access denied.",
    GUILD_UNAVAILABLE: "Server unavailable.",
    DISCORD_UNAVAILABLE: "Discord is unavailable.",
};

function publicGuild(
    { id, name, iconUrl, hasCurrentVoice, canManageGuild }: AvailableGuild,
    configured: readonly string[],
    current: VoiceDirectoryResult | undefined,
    textChannels: WebAuthOptions["textChannels"],
) {
    const issue = textChannels?.summary(id);
    const info = {
        id,
        name,
        ...(iconUrl ? { iconUrl } : {}),
        ...(textChannels && canManageGuild ? { canSetTextChannel: true } : {}),
        ...(issue ? { textChannelIssue: issue } : {}),
    };

    if (!configured.includes(id)) {
        return { ...info, setupRequired: true };
    }

    if (hasCurrentVoice === true) {
        return {
            ...info,
            hasCurrentVoice,
            ...(current ? { voice: publicVoice(current) } : {}),
        };
    }

    return info;
}

function validRevision(
    value: string | string[] | undefined,
): value is string | undefined {
    return (
        value === undefined ||
        (typeof value === "string" &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
                value,
            ))
    );
}

function publicChannels(channels: readonly AvailableVoiceChannel[]) {
    return channels.map(({ id, name, isCurrent }) => ({ id, name, isCurrent }));
}

function publicVoice(result: VoiceDirectoryResult) {
    return result.status === "available"
        ? { channels: publicChannels(result.channels) }
        : { error: result.code };
}

export class WebAuthRoutes {
    private readonly store: WebSessions;
    private readonly lifecycle = new AbortController();
    private readonly operations = new Map<AbortController, Promise<unknown>>();
    private closeResult?: Promise<boolean>;
    private readonly playback: WebPlaybackRoutes;
    private readonly voice = new VoiceRoomChanges();
    private readonly stopVoice?: () => void;
    private readonly stopObserving: () => void;
    constructor(private readonly options?: WebAuthOptions) {
        this.store = options?.store ?? new WebSessions();
        this.playback = new WebPlaybackRoutes(options?.playback);

        if (options?.watchVoice) {
            this.stopVoice = options.watchVoice(
                (id) => this.voice.changed(id),
                (channelId) => this.voice.peersChanged(channelId),
            );
        }

        this.stopObserving = this.store.onInvalidated((key) => {
            this.voice.revoke(key);
            this.playback.revoke(key);
        });
    }
    revokeGuild(guildId: string) {
        this.playback.revokeGuild(guildId);
    }
    private name(kind: "session" | "login"): string {
        return `${this.options?.config.secureCookies ? "__Host-" : ""}dm_${kind}`;
    }
    private setCookie(
        kind: "session" | "login",
        value: string,
        seconds: number,
    ): string {
        return `${this.name(kind)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, seconds)}${this.options?.config.secureCookies ? "; Secure" : ""}`;
    }
    private requireSession(request: IncomingMessage): WebSession {
        const session = this.store.get(cookie(request, this.name("session")));

        if (!session) {
            throw new AuthFailure("AUTH_REQUIRED", 401);
        }

        return session;
    }
    private assertCurrent(session: WebSession) {
        if (!this.store.valid(session)) {
            throw new AuthFailure("AUTH_REQUIRED", 401);
        }
    }
    private async invoke<T>(
        job: (signal: AbortSignal) => Promise<T>,
        parent: AbortSignal,
        trace?: DiagnosticTrace,
    ): Promise<T> {
        if (this.operations.size >= (this.options?.maxInFlight ?? 32)) {
            throw new AuthFailure("AUTH_CAPACITY", 503);
        }

        const controller = new AbortController();
        const signal = AbortSignal.any([parent, controller.signal]);
        let rejectAbort: (cause: unknown) => void = () => {};
        const onAbort = () =>
            rejectAbort(new AuthFailure("AUTH_UNAVAILABLE", 503));
        const abort = new Promise<never>((_resolve, reject) => {
            rejectAbort = reject;
        });

        signal.addEventListener("abort", onAbort, { once: true });
        const operation = Promise.resolve()
            .then(() => {
                checkAbort(signal);

                return job(signal);
            })
            .then((result) => {
                checkAbort(signal);

                return result;
            });

        this.operations.set(controller, operation);
        // Keep the slot until the actual operation settles, including after a timeout.
        void operation
            .finally(() => this.operations.delete(controller))
            .catch(() => {});
        const timer = setTimeout(() => {
            trace?.emit("operation.timeout");
            controller.abort();
        }, 20_000);

        try {
            if (signal.aborted) {
                onAbort();
            }

            return await Promise.race([operation, abort]);
        } finally {
            clearTimeout(timer);
            signal.removeEventListener("abort", onAbort);
            controller.abort();
        }
    }
    handle(request: IncomingMessage, response: ServerResponse): boolean {
        const path = request.url?.split("?")[0];
        const channels = path?.match(
            /^\/api\/guilds\/([^/]+)\/(?:voice-channels|text-channel)$/,
        );

        if (
            ![
                "/auth/discord",
                "/auth/discord/callback",
                "/auth/logout",
                "/api/session",
                quotaPath,
                "/api/session/voice",
                "/api/guilds",
            ].includes(path ?? "") &&
            !channels &&
            !playbackPath(path ?? "")
        ) {
            return false;
        }

        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("X-Content-Type-Options", "nosniff");
        const controller = new AbortController();
        const cancel = () => {
            if (!response.writableFinished) {
                controller.abort();
            }
        };

        request.once("aborted", cancel);
        response.once("close", cancel);
        const signal = AbortSignal.any([
            controller.signal,
            this.lifecycle.signal,
        ]);

        void this.route(request, response, path!, channels?.[1], signal)
            .catch((cause: unknown) => {
                if (response.destroyed || response.writableEnded) {
                    return;
                }

                const failure =
                    cause instanceof AuthFailure
                        ? cause
                        : new AuthFailure("AUTH_UNAVAILABLE", 503);

                if (path === "/auth/discord/callback") {
                    response
                        .writeHead(303, { Location: "/?auth=failed" })
                        .end();

                    return;
                }

                if (failure.code === "AUTH_REQUIRED") {
                    const session = this.store.get(
                        cookie(request, this.name("session")),
                    );

                    if (session) {
                        this.store.logout(
                            session,
                            cookie(request, this.name("login")),
                        );
                    }

                    response.setHeader(
                        "Set-Cookie",
                        this.setCookie("session", "", 0),
                    );
                }

                if (failure.status === 413) {
                    response.setHeader("Connection", "close");
                }

                request.resume();
                response
                    .writeHead(failure.status, {
                        "Content-Type": "application/json; charset=utf-8",
                    })
                    .end(
                        JSON.stringify({
                            error: {
                                code: failure.code,
                                message: messages[failure.code],
                            },
                        }),
                    );
            })
            .finally(() => {
                request.off("aborted", cancel);
                response.off("close", cancel);
            });

        return true;
    }
    private async route(
        request: IncomingMessage,
        response: ServerResponse,
        path: string,
        guildId: string | undefined,
        signal: AbortSignal,
    ): Promise<void> {
        const settings =
            guildId !== undefined && path.endsWith("/text-channel");
        const method = path === "/auth/logout" ? "POST" : "GET";

        if (settings && request.method !== "GET" && request.method !== "POST") {
            response.writeHead(405, { Allow: "GET, POST" }).end();

            return;
        }

        if (!settings && !playbackPath(path) && request.method !== method) {
            response.writeHead(405, { Allow: method }).end();

            return;
        }

        if (!this.options || this.lifecycle.signal.aborted) {
            throw new AuthFailure("AUTH_UNAVAILABLE", 503);
        }

        if (
            !request.url?.startsWith("/") ||
            request.url.startsWith("//") ||
            request.url.length > 4096
        ) {
            throw new AuthFailure("INVALID_REQUEST", 400);
        }

        const url = new URL(request.url, this.options.config.publicOrigin);

        if (path === "/auth/discord") {
            const login = this.store.begin(
                cookie(request, this.name("login")),
                cookie(request, this.name("session")),
            );

            response.setHeader(
                "Set-Cookie",
                this.setCookie("login", login.browser, 300),
            );
            response
                .writeHead(303, {
                    Location: this.options.provider.authorizationUrl(
                        login.attempt.state,
                        login.challenge,
                    ),
                })
                .end();

            return;
        }

        if (path === "/auth/discord/callback") {
            if (
                url.searchParams.getAll("iss").length !== 1 ||
                url.searchParams.get("iss") !== "https://discord.com" ||
                url.searchParams.getAll("state").length !== 1
            ) {
                throw new AuthFailure("INVALID_LOGIN", 400);
            }

            const attempt = this.store.claim(
                url.searchParams.get("state") ?? undefined,
                cookie(request, this.name("login")),
            );

            try {
                if (url.searchParams.has("error")) {
                    const denied =
                        url.searchParams.getAll("error").length === 1 &&
                        url.searchParams.get("error") === "access_denied" &&
                        !url.searchParams.has("code");

                    response
                        .writeHead(303, {
                            Location: denied
                                ? "/?auth=denied"
                                : "/?auth=failed",
                        })
                        .end();

                    return;
                }

                const code = url.searchParams.get("code");

                if (
                    !code ||
                    code.length > 2048 ||
                    url.searchParams.getAll("code").length !== 1
                ) {
                    throw new AuthFailure("INVALID_LOGIN", 400);
                }

                const identity = await this.invoke(
                    (operation) =>
                        this.options!.provider.exchange(
                            code,
                            attempt.verifier,
                            AbortSignal.any([
                                operation,
                                attempt.controller.signal,
                            ]),
                        ),
                    signal,
                );

                checkAbort(signal);
                const created = this.store.finish(
                    attempt,
                    identity,
                    cookie(request, this.name("session")),
                );

                response.setHeader("Set-Cookie", [
                    this.setCookie(
                        "session",
                        created.token,
                        created.maxAgeSeconds,
                    ),
                    this.setCookie("login", "", 0),
                ]);
                response.writeHead(303, { Location: "/" }).end();
            } finally {
                this.store.end(attempt);
            }

            return;
        }

        const session = this.requireSession(request);

        if (path === "/api/session/voice") {
            const revision = request.headers["x-voice-revision"];
            const peersRevision = request.headers["x-voice-peers"];

            if (
                !this.stopVoice ||
                url.search ||
                !validRevision(revision) ||
                (peersRevision !== "-" && !validRevision(peersRevision))
            ) {
                throw new AuthFailure("INVALID_REQUEST", 400);
            }

            const voiceRevision = await this.voice.wait(
                session,
                revision,
                signal,
                peersRevision,
            );

            checkAbort(signal);

            // A replacement login may have set a new cookie during the wait.
            if (!this.store.valid(session)) {
                response.writeHead(401).end();

                return;
            }

            const room = peersRevision ? this.voice.room(session) : undefined;
            const peers =
                room && this.options!.configuredGuildIds.includes(room.guildId)
                    ? this.options!.directory(signal).voicePeers?.(
                          session.user.id,
                          room,
                      )
                    : undefined;

            response
                .writeHead(200, {
                    "Content-Type": "application/json; charset=utf-8",
                })
                .end(
                    JSON.stringify({
                        voiceRevision,
                        ...(room ? { peersRevision: room.revision } : {}),
                        ...(peers && room
                            ? {
                                  peers: {
                                      channelId: room.channelId,
                                      total: peers.total,
                                      preview: peers.preview.map(
                                          ({ displayName, avatarUrl }) => ({
                                              displayName,
                                              avatarUrl,
                                          }),
                                      ),
                                  },
                              }
                            : {}),
                    }),
                );

            return;
        }

        const assertMutation = () => {
            this.assertCurrent(session);
            const csrf = request.headers["x-csrf-token"];

            if (
                request.headers.origin !== this.options!.config.publicOrigin ||
                typeof csrf !== "string" ||
                !sameNonce(csrf, session.csrfToken)
            ) {
                throw new AuthFailure("AUTH_FORBIDDEN", 403);
            }
        };

        if (settings) {
            const options = this.options;
            const service = options.textChannels;
            const save = request.method === "POST";

            if (!service || !isDiscordId(guildId) || url.search || url.hash) {
                throw new AuthFailure("INVALID_REQUEST", 400);
            }

            const payload = await this.invoke(
                (operation) =>
                    handleTextChannel(request, {
                        guildId,
                        service,
                        actorId: session.user.id,
                        signal: operation,
                        scope: () =>
                            directoryScope(
                                options,
                                session.accessToken,
                                operation,
                            ),
                        assertCurrent: save
                            ? assertMutation
                            : () => this.assertCurrent(session),
                        changed: () => this.voice.changed(),
                    }),
                signal,
            );

            this.assertCurrent(session);
            checkAbort(signal);
            response
                .writeHead(200, {
                    "Content-Type": "application/json; charset=utf-8",
                })
                .end(JSON.stringify(payload));

            return;
        }

        if (playbackPath(path)) {
            await this.playback.route(request, response, path, {
                session,
                signal,
                assertCurrent: () => this.assertCurrent(session),
                assertMutation,
                invoke: (job, parent) =>
                    this.invoke(job, parent, requestTrace(request)),
            });

            return;
        }

        if (path === "/auth/logout") {
            assertMutation();
            await this.invoke(() => emptyBody(request), signal);
            this.assertCurrent(session);
            this.store.logout(session, cookie(request, this.name("login")));
            response.setHeader("Set-Cookie", [
                this.setCookie("session", "", 0),
                this.setCookie("login", "", 0),
            ]);
            response.writeHead(204).end();

            return;
        }

        let payload: unknown;

        if (path === quotaPath) {
            payload = readQuota(
                request,
                session,
                this.options.config,
                this.options.youtubeUsage,
            );
        } else if (path === "/api/session") {
            payload = {
                user: session.user,
                ...(canViewQuota(this.options.config, session)
                    ? { canViewYoutubeQuota: true }
                    : {}),
                csrfToken: session.csrfToken,
                expiresAt: session.expiresAt,
                youtubeAccess: this.options?.playback?.youtube
                    ? "public"
                    : this.options?.playback?.playlistPreview
                      ? "preview"
                      : "disabled",
                ...(this.stopVoice
                    ? { voiceRevision: this.voice.revision(session) }
                    : {}),
            };
        } else {
            if (guildId !== undefined && !isDiscordId(guildId)) {
                throw new AuthFailure("INVALID_REQUEST", 400);
            }

            const result = await this.invoke(async (operation) => {
                const { ids, visible, configured, invitations } =
                    await directoryScope(
                        this.options!,
                        session.accessToken,
                        operation,
                    );

                this.assertCurrent(session);
                checkAbort(operation);
                const directory = this.options!.directory(operation);
                const voice = new BrowseVoiceChannels(configured, directory);

                if (guildId !== undefined) {
                    return voice.execute(session.user.id, guildId, ids);
                }

                const list = await new BrowseGuilds(visible, directory).execute(
                    session.user.id,
                    ids,
                );

                if (list.status === "rejected") {
                    return list;
                }

                this.assertCurrent(session);
                checkAbort(operation);
                const candidates = list.guilds.filter(
                    (guild) =>
                        configured.includes(guild.id) && guild.hasCurrentVoice,
                );
                const selected =
                    candidates.length === 1 ? candidates[0] : undefined;

                // Share this request's OAuth result only. The directory still
                // checks current membership and channel permissions.
                const current = selected
                    ? await voice.execute(session.user.id, selected.id, ids)
                    : undefined;

                return {
                    ...list,
                    current,
                    currentGuildId: selected?.id,
                    configured,
                    invitations,
                };
            }, signal);

            this.assertCurrent(session);

            if (this.stopVoice) {
                const list = "guilds" in result ? result.current : result;
                const server =
                    "guilds" in result ? result.currentGuildId : guildId;
                const channel =
                    list?.status === "available"
                        ? list.channels.find((entry) => entry.isCurrent)
                        : undefined;

                this.voice.observe(
                    session,
                    server && channel
                        ? { guildId: server, channelId: channel.id }
                        : undefined,
                );
            }

            if (result.status === "rejected") {
                const status =
                    result.code === "FORBIDDEN"
                        ? 403
                        : result.code === "GUILD_UNAVAILABLE"
                          ? 404
                          : result.code === "INVALID_REQUEST"
                            ? 400
                            : 503;

                response
                    .writeHead(status, {
                        "Content-Type": "application/json; charset=utf-8",
                    })
                    .end(
                        JSON.stringify({
                            error: {
                                code: result.code,
                                message: messages[result.code],
                            },
                        }),
                    );

                return;
            }

            payload =
                "guilds" in result
                    ? {
                          guilds: [
                              ...result.guilds.map((guild) =>
                                  publicGuild(
                                      guild,
                                      result.configured,
                                      result.current,
                                      this.options?.textChannels,
                                  ),
                              ),
                              ...result.invitations,
                          ],
                      }
                    : { channels: publicChannels(result.channels) };
        }

        checkAbort(signal);
        response
            .writeHead(200, {
                "Content-Type": "application/json; charset=utf-8",
            })
            .end(JSON.stringify(payload));
    }
    close(timeoutMs = 20_000): Promise<boolean> {
        this.closeResult ??= (async () => {
            this.lifecycle.abort();
            this.stopVoice?.();
            const playbackClosing = this.playback.close();

            this.store.close();
            this.stopObserving();

            for (const controller of this.operations.keys()) {
                controller.abort();
            }

            let timer: ReturnType<typeof setTimeout> | undefined;
            const settled = await Promise.race([
                Promise.allSettled([
                    ...this.operations.values(),
                    playbackClosing,
                ]).then(() => true),
                new Promise<boolean>((resolve) => {
                    timer = setTimeout(() => resolve(false), timeoutMs);
                }),
            ]);

            clearTimeout(timer);

            return settled;
        })();

        return this.closeResult;
    }
}
