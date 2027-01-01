import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { AuthFailure } from "@discordmusic/adapters/auth/auth-types.js";
import { WebAuthRoutes } from "@discordmusic/adapters/http/web-auth-handler.js";
import type { YoutubeDataUsage } from "@discordmusic/adapters/diagnostics/youtube-data-usage.js";
import type { WebPlaybackOptions } from "@discordmusic/adapters/http/web-playback-handler.js";
import { WebSessions } from "@discordmusic/adapters/auth/web-sessions.js";
import type { OAuthProvider } from "@discordmusic/adapters/auth/auth-types.js";
import type { VoicePeers } from "@discordmusic/core/model/user-directory.js";
import { sessionRequest as request, sessionTrack } from "./session-fixture.js";
import { createWebPlayback } from "./web-playback.js";

export async function createBrowserOAuth(publicOrigin: string) {
    const codes = new Map<string, string>();
    let issued = 0;
    let routes: WebAuthRoutes | undefined;
    let playback: ReturnType<typeof createWebPlayback> | undefined;
    let visualClock: ReturnType<typeof setInterval> | undefined;
    const controls = {
        avatarUrl: undefined as string | undefined,
        guildIconUrl: undefined as string | undefined,
        member: true,
        voiceAccess: true,
        inVoice: true,
        otherVoice: false,
        beforeVoiceRead: undefined as (() => void) | undefined,
        decline: false,
        failExchange: false,
        failDirectory: false,
        clockOffset: 0,
        exchanges: 0,
        guildReads: 0,
        failGuildReadAt: 0,
        visualizationStatus: "ready" as "ready" | "warming" | "unavailable",
    };
    const providerServer = createServer((incoming, response) => {
        const url = new URL(incoming.url ?? "/", "http://127.0.0.1");
        const target = new URL("/auth/discord/callback", publicOrigin);
        const code = `oauth-private-browser-code-${++issued}`;

        codes.set(code, url.searchParams.get("code_challenge") ?? "");
        target.searchParams.set("state", url.searchParams.get("state") ?? "");
        target.searchParams.set("iss", "https://discord.com");
        target.searchParams.set(
            controls.decline ? "error" : "code",
            controls.decline ? "access_denied" : code,
        );
        response
            .writeHead(303, {
                Location: target.href,
                "Cache-Control": "no-store",
            })
            .end();
    });

    await new Promise<void>((resolve) =>
        providerServer.listen(0, "127.0.0.1", resolve),
    );
    const providerOrigin = `http://127.0.0.1:${(providerServer.address() as AddressInfo).port}`;
    const provider: OAuthProvider = {
        authorizationUrl: (state, challenge) =>
            `${providerOrigin}/authorize?state=${state}&code_challenge=${challenge}`,
        exchange: async (code, verifier) => {
            controls.exchanges++;
            const challenge = codes.get(code);

            codes.delete(code);

            if (
                controls.failExchange ||
                challenge !==
                    createHash("sha256").update(verifier).digest("base64url")
            ) {
                throw new Error("oauth-private-exchange-detail");
            }

            return {
                user: {
                    id: request.actorId,
                    displayName: "Test listener",
                    ...(controls.avatarUrl
                        ? { avatarUrl: controls.avatarUrl }
                        : {}),
                },
                accessToken: "oauth-private-browser-access",
                expiresAt: Date.now() + 3_600_000,
            };
        },
        guildIds: async () => {
            controls.guildReads++;

            if (controls.guildReads === controls.failGuildReadAt) {
                throw new AuthFailure("AUTH_UNAVAILABLE", 503);
            }

            return [request.guildId];
        },
    };
    const reset = (
        track = sessionTrack,
        options: {
            visualization?: boolean;
            quota?: YoutubeDataUsage;
            playlistPreview?: WebPlaybackOptions["playlistPreview"];
            youtube?: WebPlaybackOptions["youtube"];
            playbackNow?: () => number;
            watchVoice?: (
                changed: (actorId?: string) => void,
                peersChanged: (channelId: string) => void,
            ) => () => void;
            voicePeers?: () => VoicePeers | undefined;
        } = {},
    ) => {
        clearInterval(visualClock);
        void routes?.close();
        void playback?.sessions.close();
        playback = createWebPlayback(
            track,
            options.visualization
                ? {
                      visualization: (itemId, positionMs) => {
                          if (controls.visualizationStatus === "unavailable") {
                              return {
                                  itemId,
                                  status: "unavailable",
                                  reason: "ANALYSIS_FAILED",
                                  frame: null,
                              };
                          }

                          if (
                              positionMs < 100 ||
                              controls.visualizationStatus === "warming"
                          ) {
                              return {
                                  itemId,
                                  status: "warming",
                                  reason: null,
                                  frame: null,
                              };
                          }

                          const sequence = Math.floor(positionMs / 100);

                          return {
                              itemId,
                              status: "ready",
                              reason: null,
                              frame: {
                                  sequence,
                                  positionMs: sequence * 100,
                                  playbackPositionMs: positionMs,
                                  rms: 80,
                                  peak: 150,
                                  bands: Array.from(
                                      { length: 16 },
                                      (_, index) =>
                                          (sequence * (index + 3) + 80) % 256,
                                  ),
                              },
                          };
                      },
                  }
                : {},
        );

        if (options.visualization) {
            visualClock = setInterval(() => {
                if (
                    playback?.sessions.read(request.guildId)?.state ===
                    "playing"
                ) {
                    playback.controls.positionMs += 100;
                }
            }, 100);
        }

        controls.avatarUrl = undefined;
        controls.guildIconUrl = undefined;
        controls.member = true;
        controls.voiceAccess = true;
        controls.inVoice = true;
        controls.otherVoice = false;
        controls.beforeVoiceRead = undefined;
        controls.decline = false;
        controls.failExchange = false;
        controls.failDirectory = false;
        controls.clockOffset = 0;
        controls.exchanges = 0;
        controls.guildReads = 0;
        controls.failGuildReadAt = 0;
        controls.visualizationStatus = "ready";
        routes = new WebAuthRoutes({
            config: {
                publicOrigin,
                clientId: "567890123456789012",
                clientSecret: "oauth-private-browser-secret",
                secureCookies: false,
                ...(options.quota
                    ? { quotaAdminIds: new Set([request.actorId]) }
                    : {}),
            },
            ...(options.quota ? { youtubeUsage: options.quota } : {}),
            provider,
            ...(options.watchVoice ? { watchVoice: options.watchVoice } : {}),
            playback: {
                ...playback.options,
                ...(options.playbackNow ? { now: options.playbackNow } : {}),
                ...(options.youtube ? { youtube: options.youtube } : {}),
                ...(options.playlistPreview
                    ? { playlistPreview: options.playlistPreview }
                    : {}),
            },
            configuredGuildIds: [request.guildId],
            store: new WebSessions({
                now: () => Date.now() + controls.clockOffset,
            }),
            directory: () => ({
                ...(options.voicePeers
                    ? { voicePeers: options.voicePeers }
                    : {}),
                listGuilds: async () => {
                    if (controls.failDirectory) {
                        throw new Error("private-directory-error");
                    }

                    return {
                        status: "available",
                        guilds: controls.member
                            ? [
                                  {
                                      id: request.guildId,
                                      name: "Test guild",
                                      hasCurrentVoice:
                                          controls.otherVoice ||
                                          (controls.voiceAccess &&
                                              controls.inVoice),
                                      ...(controls.guildIconUrl
                                          ? { iconUrl: controls.guildIconUrl }
                                          : {}),
                                  },
                              ]
                            : [],
                    };
                },
                listVoiceChannels: async () => {
                    controls.beforeVoiceRead?.();

                    return controls.member
                        ? {
                              status: "available",
                              channels: [
                                  ...(controls.voiceAccess
                                      ? [
                                            {
                                                id: request.voiceChannelId,
                                                name: "Main voice",
                                                isCurrent: controls.inVoice,
                                            },
                                        ]
                                      : []),
                                  ...(controls.otherVoice
                                      ? [
                                            {
                                                id: "345678901234567890",
                                                name: "Other voice",
                                                isCurrent: true,
                                            },
                                        ]
                                      : []),
                              ],
                          }
                        : { status: "rejected", code: "FORBIDDEN" };
                },
            }),
        });

        return routes;
    };

    reset();

    return {
        controls,
        get playback() {
            return playback!;
        },
        reset,
        handle: (
            incoming: Parameters<WebAuthRoutes["handle"]>[0],
            response: Parameters<WebAuthRoutes["handle"]>[1],
        ) => routes!.handle(incoming, response),
        close: async () => {
            clearInterval(visualClock);
            const closed = routes?.close();

            providerServer.closeAllConnections();
            await new Promise<void>((resolve, reject) =>
                providerServer.close((error) =>
                    error ? reject(error) : resolve(),
                ),
            );
            await closed;
            await playback?.sessions.close();
        },
    };
}
