import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  StartPlayback,
  StopPlayback,
  ReadPlayback,
  SetPlaybackPaused,
} from '../../core/use-case/control-playback.js';
import type { SessionRejectionCode, SessionTrack } from '../../core/model/playback-session.js';
import type { WebSession } from '../auth/web-sessions.js';
import { isDiscordId } from '../discord/discord-id.js';
import { AuthFailure } from '../auth/auth-types.js';
import { playbackBody } from './playback-json.js';
import { PlaybackStreams, publicSnapshot } from './playback-streams.js';
import type { PlaybackStreamOptions } from './playback-streams.js';

export interface WebPlaybackOptions extends PlaybackStreamOptions {
  readonly track: SessionTrack;
  readonly commands: (
    signal: AbortSignal,
    assertCurrent: () => void,
  ) => {
    readonly start: Pick<StartPlayback, 'execute'>;
    readonly stop: Pick<StopPlayback, 'execute'>;
    readonly read: Pick<ReadPlayback, 'execute'>;
    readonly pause: Pick<SetPlaybackPaused, 'execute'>;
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
  readonly invoke: <T>(job: (signal: AbortSignal) => Promise<T>, parent: AbortSignal) => Promise<T>;
}
export const playbackPath = (path: string) =>
  path === '/api/catalog' ||
  /^\/api\/guilds\/[^/]+\/playback(?:\/events|\/[^/]+\/(?:stop|pause|resume))?$/.test(path);
const uuid = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const statusFor = (code: SessionRejectionCode): number => {
  if (['INVALID_REQUEST', 'TRACK_NOT_ALLOWED', 'INVALID_CHANNEL'].includes(code)) return 400;
  if (code === 'GUILD_UNAVAILABLE') return 404;
  if (['FORBIDDEN', 'NOT_IN_VOICE_CHANNEL', 'BOT_PERMISSIONS'].includes(code)) return 403;
  if (
    [
      'PLAYBACK_BUSY',
      'STALE_SESSION',
      'REQUEST_CONFLICT',
      'CLEANUP_INCOMPLETE',
      'STALE_CONTROL',
      'PLAYBACK_NOT_READY',
    ].includes(code)
  )
    return 409;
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
  private readonly streams: PlaybackStreams | undefined;
  private readonly limits = new Map<string, { until: number; count: number }>();
  constructor(private readonly options?: WebPlaybackOptions) {
    this.streams = options ? new PlaybackStreams(options) : undefined;
  }
  revoke(sessionKey: string) {
    this.streams?.revoke(sessionKey);
  }
  close() {
    this.streams?.close();
    this.limits.clear();
  }
  private charge(actorId: string, guildId: string) {
    const now = (this.options?.now ?? Date.now)();
    for (const [key, value] of this.limits) if (value.until <= now) this.limits.delete(key);
    const pairs = [
      [`user:${actorId}`, this.options?.userLimit ?? 12],
      [`guild:${guildId}`, this.options?.guildLimit ?? 30],
    ] as const;
    if (pairs.some(([key, limit]) => (this.limits.get(key)?.count ?? 0) >= limit))
      throw new PlaybackFailure('RATE_LIMITED', 429);
    if (this.limits.size + pairs.filter(([key]) => !this.limits.has(key)).length > 2000)
      throw new PlaybackFailure('COMMAND_CAPACITY', 503);
    for (const [key] of pairs) {
      const value = this.limits.get(key) ?? { until: now + 60_000, count: 0 };
      value.count++;
      this.limits.set(key, value);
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
      if (!(cause instanceof PlaybackFailure)) throw cause;
      if (response.destroyed || response.writableEnded) return;
      if (cause.status === 429) response.setHeader('Retry-After', '60');
      response.writeHead(cause.status, { 'Content-Type': 'application/json; charset=utf-8' }).end(
        JSON.stringify({
          error: { code: cause.code, message: 'Playback request could not be completed.' },
        }),
      );
    }
  }
  private async execute(
    request: IncomingMessage,
    response: ServerResponse,
    path: string,
    context: PlaybackHttpContext,
  ) {
    if (!this.options || !this.streams) throw new PlaybackFailure('PLAYBACK_UNAVAILABLE', 503);
    const match = path.match(
      /^\/api\/guilds\/([^/]+)\/playback(?:\/(events)|\/([^/]+)\/(stop|pause|resume))?$/,
    );
    const method = match?.[3] ? 'POST' : match && !match[2] ? 'GET, POST' : 'GET';
    if (!method.split(', ').includes(request.method ?? '')) {
      response.writeHead(405, { Allow: method }).end();
      return;
    }
    const send = (status: number, body: unknown) => {
      context.assertCurrent();
      response
        .writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
        .end(JSON.stringify(body));
    };
    if (path === '/api/catalog') {
      const { trackReference, title, artist, durationSeconds, attribution } = this.options.track;
      send(200, { tracks: [{ trackReference, title, artist, durationSeconds, attribution }] });
      return;
    }
    const guildId = match?.[1];
    if (!isDiscordId(guildId ?? '')) throw new AuthFailure('INVALID_REQUEST', 400);
    const actor = { actorId: context.session.user.id, guildId: guildId! };
    const read = (signal: AbortSignal) =>
      context.invoke(async (operation) => {
        const result = await this.options!.commands(operation, context.assertCurrent).read.execute(
          actor,
        );
        context.assertCurrent();
        if (result.status === 'rejected')
          throw new PlaybackFailure(result.code, statusFor(result.code));
        return result.snapshot;
      }, signal);
    if (request.method === 'GET') {
      if (match?.[2]) {
        if (!this.streams.hasCapacity(context.session.key))
          throw new PlaybackFailure('SUBSCRIPTION_CAPACITY', 503);
        await this.streams.open(request, response, guildId!, { ...context, read });
      } else send(200, publicSnapshot(await read(context.signal)));
      return;
    }
    context.assertMutation();
    const body = await context.invoke(
      (signal) => playbackBody(request, signal, Boolean(match?.[3])),
      context.signal,
    );
    context.assertCurrent();
    if (match?.[3]) {
      if (!uuid(match[3])) throw new AuthFailure('INVALID_REQUEST', 400);
      if (
        match[4] === 'stop'
          ? Object.keys(body).length !== 0
          : Object.keys(body).length !== 1 ||
            !Object.hasOwn(body, 'expectedControlVersion') ||
            !Number.isSafeInteger(body.expectedControlVersion) ||
            (body.expectedControlVersion as number) < 0
      )
        throw new AuthFailure('INVALID_REQUEST', 400);
    } else if (
      Object.keys(body).length !== 3 ||
      !Object.keys(body).every((key) =>
        ['requestId', 'voiceChannelId', 'trackReference'].includes(key),
      ) ||
      !uuid(body.requestId) ||
      typeof body.voiceChannelId !== 'string' ||
      !isDiscordId(body.voiceChannelId) ||
      body.trackReference !== this.options.track.trackReference
    )
      throw new AuthFailure('INVALID_REQUEST', 400);
    this.charge(actor.actorId, actor.guildId);
    await context.invoke(async (signal) => {
      const commands = this.options!.commands(signal, context.assertCurrent);
      if (match?.[3] && match[4] !== 'stop') {
        const result = await commands.pause.execute({
          ...actor,
          sessionId: match[3].toLowerCase(),
          paused: match[4] === 'pause',
          expectedControlVersion: body.expectedControlVersion as number,
        });
        if (result.status === 'rejected')
          throw new PlaybackFailure(result.code, statusFor(result.code));
        send(200, { snapshot: publicSnapshot(result.snapshot) });
      } else if (match?.[3]) {
        const result = await commands.stop.execute({ ...actor, sessionId: match[3].toLowerCase() });
        if (result.status === 'rejected')
          throw new PlaybackFailure(result.code, statusFor(result.code));
        send(result.status === 'accepted' ? 202 : 200, {
          snapshot: publicSnapshot(result.snapshot),
        });
      } else {
        const result = await commands.start.execute({
          ...actor,
          requestId: (body.requestId as string).toLowerCase(),
          voiceChannelId: body.voiceChannelId as string,
          trackReference: body.trackReference as string,
        });
        if (result.status === 'rejected')
          throw new PlaybackFailure(result.code, statusFor(result.code));
        send(202, { requestId: result.requestId, sessionId: result.sessionId });
      }
    }, context.signal);
  }
}
