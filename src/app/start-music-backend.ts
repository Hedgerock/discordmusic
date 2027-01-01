import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

import { Events } from "discord.js";
import type { Client, Guild } from "discord.js";

import { checkYoutubePreviewTrack } from "@discordmusic/adapters/youtube/check-preview-track.js";
import { YoutubeExtractor } from "@discordmusic/adapters/youtube/source-metadata.js";
import { YoutubeLibrary } from "@discordmusic/adapters/youtube/preview-library.js";
import { YoutubeMusicSource } from "@discordmusic/adapters/youtube/music-source.js";
import { verifyYoutubeProbe } from "@discordmusic/app/run-youtube-source-probe.js";
import { verifyYoutubeProbeArguments } from "@discordmusic/adapters/youtube/probe-process.js";
import type { BackendLog } from "@discordmusic/adapters/diagnostics/backend-log.js";
import { DiagnosticLog } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import type {
    DiagnosticFields,
    DiagnosticTrace,
} from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import { verifyFfmpeg } from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import { AudioAnalysis } from "@discordmusic/adapters/audio/audio-analysis.js";
import type { AnalysisPool } from "@discordmusic/adapters/audio/audio-analysis.js";
import { DiscordPlaybackAccess } from "@discordmusic/adapters/discord/playback-access.js";
import { verifyTextChannel } from "@discordmusic/adapters/discord/session-channels.js";
import { sessionTrack } from "@discordmusic/adapters/discord/session-runner.js";
import { bounded } from "@discordmusic/adapters/music/pilot-control.js";
import { SessionUnavailable } from "@discordmusic/adapters/session/playback-sessions.js";
import { QueueSessions } from "@discordmusic/adapters/session/queue-sessions.js";
import type { QueueRuntimeFactory } from "@discordmusic/adapters/session/queue-sessions.js";
import { DiscordQueuePlayback } from "@discordmusic/adapters/discord/queue-playback.js";
import { StartPlaylistPlayback } from "@discordmusic/core/use-case/start-playlist-playback.js";
import type { PlaylistStartPort } from "@discordmusic/core/port/playlist-start-port.js";
import { ChangeQueue } from "@discordmusic/core/use-case/change-queue.js";
import type { QueueCommandsPort } from "@discordmusic/core/port/queue-commands-port.js";
import type { PlaybackAccessPort } from "@discordmusic/core/port/playback-access-port.js";
import type { PlaybackSessionsPort } from "@discordmusic/core/port/playback-sessions-port.js";
import { DiscordOAuth } from "@discordmusic/adapters/auth/discord-oauth.js";
import {
    DiscordWebDirectory,
    GuildChannelReads,
} from "@discordmusic/adapters/discord/web-directory.js";
import { GuildTextChannels } from "@discordmusic/adapters/discord/guild-text-channels.js";
import { watchGuildInstallations } from "@discordmusic/adapters/discord/guild-installations.js";
import { watchVoiceRooms } from "@discordmusic/adapters/discord/voice-room-events.js";
import { WebAuthRoutes } from "@discordmusic/adapters/http/web-auth-handler.js";
import type { WebAuthOptions } from "@discordmusic/adapters/http/web-auth-handler.js";
import {
    ReadPlayback,
    SetPlaybackPaused,
    StartPlayback,
    StopPlayback,
} from "@discordmusic/core/use-case/control-playback.js";
import { BackendFailure } from "@discordmusic/app/backend-failure.js";
import type { BackendConfig } from "@discordmusic/app/backend-config.js";
import type { PendingGuildSettings } from "@discordmusic/app/persistent-config.js";
import { createHttpServer } from "@discordmusic/app/create-http-server.js";
import { createVoiceSmokeClient } from "@discordmusic/app/run-voice-smoke.js";
import { readPlaylistPreview } from "@discordmusic/adapters/catalog/playlist-preview.js";

export interface BackendDependencies {
    readonly settings?: PendingGuildSettings;
    readonly signal?: AbortSignal;
    readonly youtube?: {
        readonly extractor: YoutubeExtractor;
        readonly library: YoutubeLibrary;
    };
    readonly diagnostics?: DiagnosticLog;
    readonly log?: BackendLog;
    readonly createClient?: () => Client;
    readonly verify?: typeof verifyFfmpeg;
    readonly webAuth?: Pick<WebAuthOptions, "provider" | "directory" | "store">;
    readonly createRunner?: (client: Client) => QueueRuntimeFactory;
    readonly analysis?: AnalysisPool;
    readonly createAccess?: (
        client: Client,
        isReady: () => boolean,
        signal: AbortSignal,
    ) => PlaybackAccessPort;
}

export async function startMusicBackend(
    config: BackendConfig,
    dependencies: BackendDependencies = {},
) {
    const { log } = dependencies;
    const youtubeUsage = config.youtubeApiKey
        ? log?.metrics.enableYoutubeUsage(config.youtubeDataDailyLimit)
        : undefined;
    const diagnostics =
        dependencies.diagnostics ??
        (config.diagnostics
            ? new DiagnosticLog((line) => console.info(line))
            : undefined);

    // Validate the local audio executable before creating a Discord client.
    try {
        await bounded(
            (dependencies.verify ?? verifyFfmpeg)(config.ffmpegPath),
            20_000,
            "FFmpeg verification",
            dependencies.signal,
        );
    } catch (cause: unknown) {
        throw new BackendFailure("FFmpeg verification", { cause });
    }

    let youtube = dependencies.youtube;

    if (config.youtubePlayback && !youtube) {
        const executable = fileURLToPath(
            new URL("../../tools/yt-dlp/yt-dlp.exe", import.meta.url),
        );
        const extractor = new YoutubeExtractor({ executable });

        try {
            await bounded(
                (async () => {
                    await verifyYoutubeProbe(executable);
                    await verifyYoutubeProbeArguments(
                        extractor.command,
                        extractor.args,
                        dependencies.signal ?? new AbortController().signal,
                    );
                })(),
                20_000,
                "YouTube verification",
                dependencies.signal,
            );
        } catch (cause: unknown) {
            throw new BackendFailure("YouTube verification", { cause });
        }

        youtube = {
            extractor,
            library: new YoutubeLibrary(
                (url, mode, signal, limit) =>
                    extractor.preview(
                        url,
                        mode,
                        signal,
                        limit,
                        config.youtubeApiKey,
                        youtubeUsage,
                    ),
                Date.now,
                checkYoutubePreviewTrack(extractor),
            ),
        };
    }

    dependencies.signal?.throwIfAborted();
    const client = (dependencies.createClient ?? createVoiceSmokeClient)();
    const lifecycle = new AbortController();
    let closing = false;
    let started = false;
    let gatewayReady = false;
    let invalidated = false;
    const pendingShards = new Set<number>();
    const sdkReady = () => {
        try {
            return client.isReady();
        } catch {
            return false;
        }
    };
    let readinessSignature = "";
    const isReady = () => {
        const sdk = sdkReady();
        const ready =
            !closing &&
            !invalidated &&
            !lifecycle.signal.aborted &&
            gatewayReady &&
            pendingShards.size === 0 &&
            sdk;

        if (diagnostics) {
            const signature = JSON.stringify([
                ready,
                sdk,
                gatewayReady,
                closing,
                invalidated,
                lifecycle.signal.aborted,
                pendingShards.size,
            ]);

            if (signature !== readinessSignature) {
                readinessSignature = signature;
                diagnostics.scope().emit("backend.readiness", {
                    ready,
                    sdkReady: sdk,
                    gatewayReady,
                    closing,
                    invalidated,
                    lifecycleAborted: lifecycle.signal.aborted,
                    pendingShardCount: pendingShards.size,
                });
            }
        }

        return ready;
    };
    const analysis = dependencies.analysis ?? new AudioAnalysis();
    const guilds = new Map(
        config.guilds.map((guild) => [guild.guildId, guild]),
    );
    const configuredGuildIds = [...guilds.keys()];
    const installations = config.discoverGuilds
        ? watchGuildInstallations(client, onInstallationRemoved)
        : undefined;
    const sessions = new QueueSessions({
        guildIds: configuredGuildIds,
        ...(log ? { log } : {}),
        tracks: [sessionTrack],
        isReady,
        createRuntime:
            dependencies.createRunner?.(client) ??
            ((queue, signal, changed, waitForUpcoming) =>
                new DiscordQueuePlayback(client, {
                    ...config,
                    guilds: [...guilds.values()],
                    queue,
                    signal,
                    analysis,
                    ...(waitForUpcoming ? { waitForUpcoming } : {}),
                    ...(youtube
                        ? {
                              createSource: (track, trace) =>
                                  new YoutubeMusicSource(
                                      youtube.extractor,
                                      track,
                                      trace,
                                  ),
                          }
                        : {}),
                    onSnapshot: () => changed(),
                    ...(diagnostics ? { diagnosticLog: diagnostics } : {}),
                    ...(log ? { log } : {}),
                })),
    });
    const createCommands = (
        signal: AbortSignal,
        assertCurrent?: () => void,
        trace?: DiagnosticTrace,
    ) => {
        const combined = AbortSignal.any([lifecycle.signal, signal]);
        const access =
            dependencies.createAccess?.(client, isReady, combined) ??
            new DiscordPlaybackAccess(
                client,
                guilds,
                isReady,
                combined,
                installations?.has,
            );
        const observedAccess: PlaybackAccessPort = trace
            ? {
                  check: (...args) =>
                      trace
                          .with({ guildId: args[0] })
                          .run("access", () => access.check(...args), combined),
              }
            : access;
        const assertMutation = () => {
            assertCurrent?.();
            combined.throwIfAborted();
        };
        const guarded: PlaybackSessionsPort &
            QueueCommandsPort &
            PlaylistStartPort = {
            startPlaylist: (request) => {
                assertMutation();

                return sessions.startPlaylist(request);
            },
            mutateQueue: (request) => {
                assertMutation();

                return sessions.mutateQueue(request);
            },
            read: (guildId) => sessions.read(guildId),
            start: (request) => {
                assertMutation();
                const result = sessions.start(request);

                if (result.status === "accepted") {
                    const snapshot = sessions.read(request.guildId);

                    trace?.emit("session.accepted", {
                        guildId: request.guildId,
                        runtimeId: snapshot?.runtimeId,
                        sessionId: result.sessionId,
                        itemId: snapshot?.currentItemId ?? undefined,
                    });
                }

                return result;
            },
            setPaused: (request) => {
                assertMutation();

                return sessions.setPaused(request);
            },
            stop: (guildId, sessionId) => {
                assertMutation();

                return sessions.stop(guildId, sessionId);
            },
        };

        return {
            startPlaylist: new StartPlaylistPlayback(
                observedAccess,
                assertCurrent ? guarded : sessions,
            ),
            queue: new ChangeQueue(
                observedAccess,
                assertCurrent ? guarded : sessions,
            ),
            start: new StartPlayback(
                observedAccess,
                assertCurrent ? guarded : sessions,
            ),
            stop: new StopPlayback(
                observedAccess,
                assertCurrent ? guarded : sessions,
            ),
            read: new ReadPlayback(observedAccess, sessions),
            pause: new SetPlaybackPaused(
                observedAccess,
                assertCurrent ? guarded : sessions,
            ),
        };
    };
    const commands = createCommands(lifecycle.signal);
    const channelReads = new GuildChannelReads();
    const store = dependencies.settings?.channels;
    const textChannels = store
        ? new GuildTextChannels({
              client,
              store,
              bindings: guilds,
              configured: configuredGuildIds,
              ready: () => started && isReady(),
              installed: installations?.has ?? ((id) => guilds.has(id)),
              busy: (id) => sessions.busy(id),
          })
        : undefined;
    const webAuth = new WebAuthRoutes(
        config.auth
            ? {
                  config: config.auth,
                  ...(youtubeUsage ? { youtubeUsage } : {}),
                  provider:
                      dependencies.webAuth?.provider ??
                      new DiscordOAuth(config.auth),
                  configuredGuildIds,
                  ...(textChannels ? { textChannels } : {}),
                  ...(installations
                      ? {
                            discovery: {
                                isReady,
                                installed: installations.has,
                            },
                        }
                      : {}),
                  watchVoice: (changed, peersChanged) =>
                      watchVoiceRooms(
                          client,
                          configuredGuildIds,
                          changed,
                          config.discoverGuilds,
                          (id) => guilds.get(id)?.textChannelId,
                          peersChanged,
                      ),
                  directory:
                      dependencies.webAuth?.directory ??
                      ((signal) =>
                          new DiscordWebDirectory(
                              client,
                              isReady,
                              signal,
                              channelReads,
                          )),
                  ...(dependencies.webAuth?.store
                      ? { store: dependencies.webAuth.store }
                      : {}),
                  playback: {
                      track: sessionTrack,
                      ...(youtube ? { youtube: youtube.library } : {}),
                      ...(config.youtubeApiKey
                          ? {
                                playlistPreview: (
                                    url: string,
                                    signal: AbortSignal,
                                    limit?: number,
                                ) =>
                                    readPlaylistPreview(
                                        url,
                                        config.youtubeApiKey!,
                                        signal,
                                        fetch,
                                        limit,
                                        youtubeUsage,
                                    ),
                            }
                          : {}),
                      position: (guildId) => sessions.position(guildId),
                      visualization: (guildId) =>
                          sessions.visualization(guildId),
                      commands: createCommands,
                      retainQueue: (guildId, sessionId) =>
                          sessions.retainQueue(guildId, sessionId),
                      subscribe: (guildId, changed) =>
                          sessions.subscribe(guildId, changed),
                  },
              }
            : undefined,
    );
    const server = createHttpServer({ isReady }, webAuth, diagnostics);

    function onInstallationRemoved(guildId: string) {
        webAuth.revokeGuild(guildId);
        sessions.removeGuild(guildId, new SessionUnavailable());

        try {
            if (textChannels?.removeInstallation(guildId) === false) {
                log?.emit("settings.cleanup_failed");
            }
        } catch {
            log?.emit("settings.cleanup_failed");
        }
    }

    let closeResult: Promise<boolean> | undefined;
    let markReady = () => {};
    const ready = new Promise<void>((resolve) => {
        markReady = resolve;
    });
    const reportGateway = (
        gatewayEvent: NonNullable<DiagnosticFields["gatewayEvent"]>,
        shardId?: number,
        cause?: unknown,
    ) => {
        if (started && !closing) {
            log?.gateway(gatewayReady, invalidated);
        }

        if (!diagnostics) {
            return;
        }

        let code: unknown;

        try {
            code =
                cause && typeof cause === "object" && "code" in cause
                    ? cause.code
                    : undefined;
        } catch {
            /* Exception details remain optional diagnostic input. */
        }

        diagnostics?.scope().emit("gateway.state", {
            gatewayEvent,
            shardId,
            sdkReady: sdkReady(),
            gatewayReady,
            closing,
            invalidated,
            lifecycleAborted: lifecycle.signal.aborted,
            pendingShardCount: pendingShards.size,
            errorCode: typeof code === "string" ? code : undefined,
            closeCode:
                gatewayEvent === "shard_disconnect" && typeof code === "number"
                    ? code
                    : undefined,
        });
    };
    const onReady = () => {
        if (closing || invalidated) {
            return;
        }

        pendingShards.clear();
        gatewayReady = true;
        reportGateway("client_ready");
        markReady();
    };
    const onUnavailable = (
        event: NonNullable<DiagnosticFields["gatewayEvent"]>,
        cause?: unknown,
        shardId?: number,
    ) => {
        gatewayReady = false;
        channelReads.clear();

        if (
            shardId !== undefined &&
            Number.isSafeInteger(shardId) &&
            shardId >= 0
        ) {
            pendingShards.add(shardId);
        }

        reportGateway(event, shardId, cause);
        const failure = new SessionUnavailable({ cause });

        sessions.cancelAll(failure);

        if (!started) {
            lifecycle.abort(failure);
        }
    };
    const recovered = (
        event: "shard_ready" | "shard_resume",
        shardId: number,
    ) => {
        if (closing || invalidated) {
            return;
        }

        pendingShards.delete(shardId);

        if (started && pendingShards.size === 0 && sdkReady()) {
            gatewayReady = true;
        }

        reportGateway(event, shardId);
    };
    const onShardReady = (id: number) => recovered("shard_ready", id);
    const onShardResume = (id: number) => recovered("shard_resume", id);
    const onClientError = (cause: Error) =>
        onUnavailable("client_error", cause);
    const onShardError = (cause: Error, id: number) =>
        onUnavailable("shard_error", cause, id);
    const onShardDisconnect = (event: { code: number }, id: number) =>
        onUnavailable("shard_disconnect", event, id);
    const onShardReconnecting = (id: number) =>
        onUnavailable("shard_reconnecting", undefined, id);
    const onInvalidated = () => {
        invalidated = true;
        onUnavailable("invalidated");
    };
    const onGuildUnavailable = (guild: Guild) =>
        sessions.cancel(guild.id, new SessionUnavailable());

    client.on(Events.ClientReady, onReady);
    client.on(Events.ShardReady, onShardReady);
    client.on(Events.ShardResume, onShardResume);
    client.on(Events.Error, onClientError);
    client.on(Events.ShardError, onShardError);
    client.on(Events.ShardDisconnect, onShardDisconnect);
    client.on(Events.ShardReconnecting, onShardReconnecting);
    client.on(Events.Invalidated, onInvalidated);
    client.on(Events.GuildUnavailable, onGuildUnavailable);
    client.on(Events.GuildDelete, onGuildUnavailable);

    const close = (): Promise<boolean> => {
        closeResult ??= (async () => {
            if (started) {
                log?.emit("backend.stopping");
            }

            diagnostics?.scope().emit("backend.stopping");
            closing = true;
            gatewayReady = false;
            channelReads.clear();
            const webClosed = webAuth.close();

            lifecycle.abort();
            let clean = await sessions.close();
            const release = async (
                operation: () => Promise<unknown>,
                phase: string,
                timeout: number,
            ) => {
                try {
                    await bounded(operation(), timeout, phase);
                } catch {
                    clean = false;
                }
            };

            await release(
                () =>
                    new Promise<void>((resolve, reject) => {
                        server.close((error) =>
                            error &&
                            !(
                                "code" in error &&
                                error.code === "ERR_SERVER_NOT_RUNNING"
                            )
                                ? reject(error)
                                : resolve(),
                        );
                        server.closeAllConnections();
                    }),
                "HTTP cleanup",
                2_000,
            );
            await release(() => client.destroy(), "Discord cleanup", 5_000);
            await release(
                async () => {
                    if (!(await analysis.close())) {
                        throw new Error("Analysis cleanup was not confirmed.");
                    }
                },
                "analysis cleanup",
                2_000,
            );

            if (!(await webClosed)) {
                clean = false;
            }

            client.off(Events.ClientReady, onReady);
            client.off(Events.ShardReady, onShardReady);
            client.off(Events.ShardResume, onShardResume);
            client.off(Events.Error, onClientError);
            client.off(Events.ShardError, onShardError);
            client.off(Events.ShardDisconnect, onShardDisconnect);
            client.off(Events.ShardReconnecting, onShardReconnecting);
            client.off(Events.Invalidated, onInvalidated);
            client.off(Events.GuildUnavailable, onGuildUnavailable);
            client.off(Events.GuildDelete, onGuildUnavailable);
            installations?.close();
            dependencies.signal?.removeEventListener("abort", onAbort);

            if (!clean) {
                log?.emit("backend.cleanup_failed");
            } else if (started) {
                log?.emit("backend.stopped");
            }

            return clean;
        })();

        return closeResult;
    };
    const onAbort = () => {
        lifecycle.abort(dependencies.signal?.reason);
        void close();
    };

    dependencies.signal?.addEventListener("abort", onAbort, { once: true });
    let phase = "Discord connection";

    try {
        if (dependencies.signal?.aborted) {
            onAbort();
        }

        lifecycle.signal.throwIfAborted();
        await bounded(
            Promise.all([client.login(config.token), ready]),
            20_000,
            phase,
            lifecycle.signal,
        );
        const pending = dependencies.settings;

        if (pending?.changes.length) {
            phase = "guild text channel verification";

            for (const guild of pending.changes) {
                await bounded(
                    verifyTextChannel(client, guild, lifecycle.signal),
                    10_000,
                    phase,
                    lifecycle.signal,
                );
            }
        }

        phase = "HTTP startup";
        await bounded(
            new Promise<void>((resolve, reject) => {
                const failed = (cause: Error) => {
                    server.off("listening", listening);
                    reject(cause);
                };
                const listening = () => {
                    server.off("error", failed);
                    resolve();
                };

                server.once("error", failed);
                server.once("listening", listening);
                server.listen({
                    host: "127.0.0.1",
                    port: config.port,
                    signal: lifecycle.signal,
                });
            }),
            10_000,
            phase,
            lifecycle.signal,
        );
        lifecycle.signal.throwIfAborted();

        if (pending?.changes.length) {
            phase = "guild settings save";
            pending.commit();
        }

        started = true;
        log?.emit("backend.ready");
        log?.gateway(gatewayReady, invalidated);
        diagnostics?.scope().emit("backend.ready");

        return {
            commands,
            isReady,
            address: server.address() as AddressInfo,
            readSnapshot: (guildId: string) => sessions.read(guildId),
            close,
        };
    } catch (cause: unknown) {
        await close();

        throw new BackendFailure(phase, { cause });
    }
}
export type MusicBackend = Awaited<ReturnType<typeof startMusicBackend>>;
