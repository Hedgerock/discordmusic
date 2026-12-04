import { Events } from 'discord.js';
import type { Client, Guild } from 'discord.js';
import type { AddressInfo } from 'node:net';
import { verifyFfmpeg } from '../adapters/audio/ffmpeg-opus.js';
import { AudioAnalysis } from '../adapters/audio/audio-analysis.js';
import type { AnalysisPool } from '../adapters/audio/audio-analysis.js';
import { DiscordPlaybackAccess } from '../adapters/discord/playback-access.js';
import { sessionTrack } from '../adapters/discord/session-runner.js';
import { bounded } from '../adapters/music/pilot-control.js';
import { SessionUnavailable } from '../adapters/session/playback-sessions.js';
import { QueueSessions } from '../adapters/session/queue-sessions.js';
import type { QueueRuntimeFactory } from '../adapters/session/queue-sessions.js';
import { DiscordQueuePlayback } from '../adapters/discord/queue-playback.js';
import { ChangeQueue } from '../core/use-case/change-queue.js';
import type { QueueCommandsPort } from '../core/port/queue-commands-port.js';
import type { PlaybackAccessPort } from '../core/port/playback-access-port.js';
import type { PlaybackSessionsPort } from '../core/port/playback-sessions-port.js';
import { DiscordOAuth } from '../adapters/auth/discord-oauth.js';
import { DiscordWebDirectory } from '../adapters/discord/web-directory.js';
import { WebAuthRoutes } from '../adapters/http/web-auth-handler.js';
import type { WebAuthOptions } from '../adapters/http/web-auth-handler.js';
import {
  ReadPlayback,
  StartPlayback,
  StopPlayback,
  SetPlaybackPaused,
} from '../core/use-case/control-playback.js';
import { BackendFailure } from './backend-failure.js';
import type { BackendConfig } from './backend-config.js';
import { createHttpServer } from './create-http-server.js';
import { createVoiceSmokeClient } from './run-voice-smoke.js';

export interface BackendDependencies {
  readonly signal?: AbortSignal;
  readonly createClient?: () => Client;
  readonly verify?: typeof verifyFfmpeg;
  readonly webAuth?: Pick<WebAuthOptions, 'provider' | 'directory' | 'store'>;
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
  // Validate the local audio executable before creating a Discord client.
  try {
    await bounded(
      (dependencies.verify ?? verifyFfmpeg)(config.ffmpegPath),
      20_000,
      'FFmpeg verification',
      dependencies.signal,
    );
  } catch (cause: unknown) {
    throw new BackendFailure('FFmpeg verification', { cause });
  }
  dependencies.signal?.throwIfAborted();
  const client = (dependencies.createClient ?? createVoiceSmokeClient)();
  const lifecycle = new AbortController();
  let closing = false;
  let started = false;
  let gatewayReady = false;
  let invalidated = false;
  const isReady = () =>
    !closing && !invalidated && !lifecycle.signal.aborted && gatewayReady && client.isReady();
  const analysis = dependencies.analysis ?? new AudioAnalysis();
  const sessions = new QueueSessions({
    guildIds: config.guilds.map((guild) => guild.guildId),
    tracks: [sessionTrack],
    isReady,
    createRuntime:
      dependencies.createRunner?.(client) ??
      ((queue, signal, changed) =>
        new DiscordQueuePlayback(client, {
          ...config,
          queue,
          signal,
          analysis,
          onSnapshot: () => changed(),
        })),
  });
  const createCommands = (signal: AbortSignal, assertCurrent?: () => void) => {
    const combined = AbortSignal.any([lifecycle.signal, signal]);
    const access =
      dependencies.createAccess?.(client, isReady, combined) ??
      new DiscordPlaybackAccess(client, config.guilds, isReady, combined);
    const assertMutation = () => {
      assertCurrent?.();
      combined.throwIfAborted();
    };
    const guarded: PlaybackSessionsPort & QueueCommandsPort = {
      mutateQueue: (request) => {
        assertMutation();
        return sessions.mutateQueue(request);
      },
      read: (guildId) => sessions.read(guildId),
      start: (request) => {
        assertMutation();
        return sessions.start(request);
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
      queue: new ChangeQueue(access, assertCurrent ? guarded : sessions),
      start: new StartPlayback(access, assertCurrent ? guarded : sessions),
      stop: new StopPlayback(access, assertCurrent ? guarded : sessions),
      read: new ReadPlayback(access, sessions),
      pause: new SetPlaybackPaused(access, assertCurrent ? guarded : sessions),
    };
  };
  const commands = createCommands(lifecycle.signal);
  const webAuth = new WebAuthRoutes(
    config.auth
      ? {
          config: config.auth,
          provider: dependencies.webAuth?.provider ?? new DiscordOAuth(config.auth),
          configuredGuildIds: config.guilds.map((guild) => guild.guildId),
          directory:
            dependencies.webAuth?.directory ??
            ((signal) => new DiscordWebDirectory(client, isReady, signal)),
          ...(dependencies.webAuth?.store ? { store: dependencies.webAuth.store } : {}),
          playback: {
            track: sessionTrack,
            position: (guildId) => sessions.position(guildId),
            visualization: (guildId) => sessions.visualization(guildId),
            commands: createCommands,
            subscribe: (guildId, changed) => sessions.subscribe(guildId, changed),
          },
        }
      : undefined,
  );
  const server = createHttpServer({ isReady }, webAuth);
  let closeResult: Promise<boolean> | undefined;
  let markReady = () => {};
  const ready = new Promise<void>((resolve) => {
    markReady = resolve;
  });
  const onReady = () => {
    if (closing || invalidated) return;
    gatewayReady = true;
    markReady();
  };
  const onUnavailable = (cause?: unknown) => {
    gatewayReady = false;
    const failure = new SessionUnavailable({ cause });
    sessions.cancelAll(failure);
    if (!started) lifecycle.abort(failure);
  };
  const onInvalidated = () => {
    invalidated = true;
    onUnavailable();
  };
  const onGuildUnavailable = (guild: Guild) => sessions.cancel(guild.id, new SessionUnavailable());
  client.on(Events.ClientReady, onReady);
  client.on(Events.ShardResume, onReady);
  client.on(Events.Error, onUnavailable);
  client.on(Events.ShardError, onUnavailable);
  client.on(Events.ShardDisconnect, onUnavailable);
  client.on(Events.ShardReconnecting, onUnavailable);
  client.on(Events.Invalidated, onInvalidated);
  client.on(Events.GuildUnavailable, onGuildUnavailable);
  client.on(Events.GuildDelete, onGuildUnavailable);

  const close = (): Promise<boolean> => {
    closeResult ??= (async () => {
      closing = true;
      gatewayReady = false;
      const webClosed = webAuth.close();
      lifecycle.abort();
      let clean = await sessions.close();
      const release = async (operation: () => Promise<unknown>, phase: string, timeout: number) => {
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
              error && !('code' in error && error.code === 'ERR_SERVER_NOT_RUNNING')
                ? reject(error)
                : resolve(),
            );
            server.closeAllConnections();
          }),
        'HTTP cleanup',
        2_000,
      );
      await release(() => client.destroy(), 'Discord cleanup', 5_000);
      await release(
        async () => {
          if (!(await analysis.close())) throw new Error('Analysis cleanup was not confirmed.');
        },
        'analysis cleanup',
        2_000,
      );
      if (!(await webClosed)) clean = false;
      client.off(Events.ClientReady, onReady);
      client.off(Events.ShardResume, onReady);
      client.off(Events.Error, onUnavailable);
      client.off(Events.ShardError, onUnavailable);
      client.off(Events.ShardDisconnect, onUnavailable);
      client.off(Events.ShardReconnecting, onUnavailable);
      client.off(Events.Invalidated, onInvalidated);
      client.off(Events.GuildUnavailable, onGuildUnavailable);
      client.off(Events.GuildDelete, onGuildUnavailable);
      dependencies.signal?.removeEventListener('abort', onAbort);
      return clean;
    })();
    return closeResult;
  };
  const onAbort = () => {
    lifecycle.abort(dependencies.signal?.reason);
    void close();
  };
  dependencies.signal?.addEventListener('abort', onAbort, { once: true });
  let phase = 'Discord connection';
  try {
    if (dependencies.signal?.aborted) onAbort();
    lifecycle.signal.throwIfAborted();
    await bounded(
      Promise.all([client.login(config.token), ready]),
      20_000,
      phase,
      lifecycle.signal,
    );
    phase = 'HTTP startup';
    await bounded(
      new Promise<void>((resolve, reject) => {
        const failed = (cause: Error) => {
          server.off('listening', listening);
          reject(cause);
        };
        const listening = () => {
          server.off('error', failed);
          resolve();
        };
        server.once('error', failed);
        server.once('listening', listening);
        server.listen({ host: '127.0.0.1', port: config.port, signal: lifecycle.signal });
      }),
      10_000,
      phase,
      lifecycle.signal,
    );
    lifecycle.signal.throwIfAborted();
    started = true;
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
