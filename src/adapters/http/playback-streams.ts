import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PlaybackSession, PlaybackPosition } from '../../core/model/playback-session.js';
import type { WebSession } from '../auth/web-sessions.js';

export interface StreamContext {
  readonly session: WebSession;
  readonly signal: AbortSignal;
  readonly assertCurrent: () => void;
  readonly read: (signal: AbortSignal) => Promise<PlaybackSession>;
}
export interface PlaybackStreamOptions {
  readonly subscribe: (guildId: string, changed: () => void) => () => void;
  readonly position?: (guildId: string) => PlaybackPosition | undefined;
  readonly positionIntervalMs?: number;
  readonly maxStreams?: number;
  readonly maxPerSession?: number;
  readonly checkIntervalMs?: number;
  readonly heartbeatMs?: number;
}
interface Stream {
  readonly sessionKey: string;
  readonly close: () => void;
}
export function publicSnapshot(snapshot: PlaybackSession): PlaybackSession {
  return {
    runtimeId: snapshot.runtimeId,
    guildId: snapshot.guildId,
    revision: snapshot.revision,
    positionMs: snapshot.positionMs,
    controlVersion: snapshot.controlVersion,
    state: snapshot.state,
    sessionId: snapshot.sessionId,
    voiceChannelId: snapshot.voiceChannelId,
    track: snapshot.track
      ? {
          trackReference: snapshot.track.trackReference,
          title: snapshot.track.title,
          artist: snapshot.track.artist,
          durationSeconds: snapshot.track.durationSeconds,
          attribution: snapshot.track.attribution,
        }
      : null,
    error: snapshot.error ? { code: snapshot.error.code, message: snapshot.error.message } : null,
    cleanupComplete: snapshot.cleanupComplete,
  };
}
export class PlaybackStreams {
  private readonly streams = new Set<Stream>();
  private closed = false;
  constructor(private readonly options: PlaybackStreamOptions) {}
  hasCapacity(sessionKey: string): boolean {
    return (
      !this.closed &&
      this.streams.size < (this.options.maxStreams ?? 64) &&
      [...this.streams].filter((entry) => entry.sessionKey === sessionKey).length <
        (this.options.maxPerSession ?? 4)
    );
  }
  async open(
    request: IncomingMessage,
    response: ServerResponse,
    guildId: string,
    context: StreamContext,
  ): Promise<void> {
    const controller = new AbortController();
    const signal = AbortSignal.any([context.signal, controller.signal]);
    let ended = false;
    let opened = false;
    let running = false;
    let dirty = true;
    let revision = -1;
    let runtimeId = '';
    let unsubscribe = () => {};
    let interval: ReturnType<typeof setInterval> | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let clock: ReturnType<typeof setInterval> | undefined;
    let authorized: PlaybackSession | undefined;
    let lastPosition = -1;
    const close = () => {
      if (ended) return;
      ended = true;
      controller.abort();
      clearInterval(interval);
      clearInterval(heartbeat);
      clearInterval(clock);
      clearTimeout(expiry);
      unsubscribe();
      signal.removeEventListener('abort', close);
      request.off('aborted', close);
      response.off('close', close);
      response.off('error', close);
      this.streams.delete(entry);
      if (opened && !response.destroyed) response.end();
    };
    const entry: Stream = { sessionKey: context.session.key, close };
    this.streams.add(entry);
    const write = (value: string) => {
      if (ended || response.destroyed || !response.write(value)) {
        close();
        if (!response.destroyed) response.destroy();
      }
    };
    const sendPosition = () => {
      if (ended || running || !opened || !authorized || !this.options.position) return;
      try {
        context.assertCurrent();
        const sample = this.options.position(guildId);
        if (
          !sample ||
          sample.sessionId === null ||
          sample.guildId !== authorized.guildId ||
          sample.runtimeId !== authorized.runtimeId ||
          sample.sessionId !== authorized.sessionId ||
          sample.revision !== authorized.revision ||
          sample.positionMs === lastPosition
        )
          return;
        lastPosition = sample.positionMs;
        write('event: position\ndata: ' + JSON.stringify(sample) + '\n\n');
      } catch {
        close();
      }
    };
    const pump = async () => {
      if (running || ended) return;
      running = true;
      try {
        while (dirty && !ended) {
          dirty = false;
          const snapshot = await context.read(signal);
          if (ended || signal.aborted) return;
          context.assertCurrent();
          authorized = snapshot;
          if (!opened) {
            response.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-store, no-transform',
              'X-Accel-Buffering': 'no',
              Connection: 'keep-alive',
            });
            response.flushHeaders();
            opened = true;
          }
          if (snapshot.runtimeId !== runtimeId || snapshot.revision > revision) {
            runtimeId = snapshot.runtimeId;
            revision = snapshot.revision;
            lastPosition = snapshot.positionMs;
            write(
              `id: ${runtimeId}:${revision}\nevent: playback\ndata: ${JSON.stringify(publicSnapshot(snapshot))}\n\n`,
            );
          }
        }
      } finally {
        running = false;
      }
    };
    const changed = () => {
      dirty = true;
      void pump().then(sendPosition).catch(close);
    };
    signal.addEventListener('abort', close, { once: true });
    request.once('aborted', close);
    response.once('close', close);
    response.once('error', close);
    unsubscribe = this.options.subscribe(guildId, changed);
    try {
      context.assertCurrent();
      if (signal.aborted) {
        close();
        return;
      }
      // Subscribe before the initial authorization so intervening revisions are not lost.
      await pump();
      if (ended) return;
      sendPosition();
      clock = setInterval(sendPosition, this.options.positionIntervalMs ?? 1000);
      interval = setInterval(changed, this.options.checkIntervalMs ?? 20_000);
      heartbeat = setInterval(() => {
        try {
          context.assertCurrent();
          write(': heartbeat\n\n');
        } catch {
          close();
        }
      }, this.options.heartbeatMs ?? 15_000);
      expiry = setTimeout(close, Math.max(0, context.session.expiresAt - Date.now()));
    } catch (cause: unknown) {
      close();
      throw cause;
    }
  }
  revoke(sessionKey: string): void {
    for (const entry of this.streams) if (entry.sessionKey === sessionKey) entry.close();
  }
  close(): void {
    this.closed = true;
    for (const entry of this.streams) entry.close();
  }
}
