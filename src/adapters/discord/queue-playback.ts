import { randomUUID } from 'node:crypto';
import type { Client } from 'discord.js';
import { PlaybackQueue } from '../../core/model/playback-queue.js';
import type { QueueError, QueueSnapshot } from '../../core/model/playback-queue.js';
import type {
  QueuePlaybackPort,
  QueuePlaybackRequest,
} from '../../core/port/queue-playback-port.js';
import { AudiusSource } from '../audius/audius-source.js';
import { approvedTrack } from '../audius/approved-track.js';
import { verifyFfmpeg } from '../audio/ffmpeg-opus.js';
import { bounded, combineAbort, MusicPilotFailure } from '../music/pilot-control.js';
import { SessionStop } from '../session/playback-sessions.js';
import { MusicPlayback } from './music-playback.js';
import { MusicVoiceSession } from './music-voice-session.js';
import { publishAttribution } from './music-attribution.js';
import { watchMusicVoiceAccess } from './music-voice-access.js';
import { prepareSessionChannels } from './session-channels.js';
import type { GuildPlaybackConfig } from './session-channels.js';
import { publicFailure, sessionTrack } from './session-runner.js';

/** Full-lifecycle architecture probe. It does not register HTTP queue commands. */
export class DiscordQueuePlayback implements QueuePlaybackPort {
  private used = false;
  private voice: MusicVoiceSession | undefined;
  constructor(
    private readonly client: Client,
    private readonly options: {
      guilds: readonly GuildPlaybackConfig[];
      ffmpegPath: string;
      apiKey?: string;
      signal: AbortSignal;
      onSnapshot?: (snapshot: QueueSnapshot) => void;
      verify?: typeof verifyFfmpeg;
    },
  ) {}
  diagnostics() {
    return this.voice?.diagnostics() ?? { connections: 0, players: 0, subscriptions: 0 };
  }
  async requestQueue(request: QueuePlaybackRequest): Promise<QueueSnapshot> {
    if (this.used) throw new MusicPilotFailure('queue: one request per adapter');
    this.used = true;
    const guild = this.options.guilds.find((x) => x.guildId === request.guildId);
    if (
      !guild ||
      request.trackReferences.length < 1 ||
      request.trackReferences.length > 51 ||
      request.trackReferences.some((x) => x !== sessionTrack.trackReference)
    )
      throw new MusicPilotFailure('queue admission');
    this.options.signal.throwIfAborted();
    const queue = new PlaybackQueue({
      runtimeId: randomUUID(),
      sessionId: randomUUID(),
      guildId: request.guildId,
      voiceChannelId: request.voiceChannelId,
      first: { itemId: randomUUID(), trackReference: sessionTrack.trackReference },
      tracks: [sessionTrack],
    });
    for (const reference of request.trackReferences.slice(1)) {
      if (queue.add(reference, randomUUID(), queue.snapshot().queueVersion).status === 'rejected')
        throw new MusicPilotFailure('queue admission');
    }
    const { controller, unlink } = combineAbort(this.options.signal);
    let unwatch = () => {};
    let playback: MusicPlayback | undefined;
    let playingItemId = queue.snapshot().currentItemId;
    let failure: { cause: unknown } | undefined;
    let complete = true;
    const emit = () => {
      try {
        this.options.onSnapshot?.(queue.snapshot());
      } catch {
        /* An observer cannot fail audio. */
      }
    };
    const aborted = () => {
      if (playback) queue.position(playingItemId, playback.positionMs());
      queue.stopping(controller.signal.reason instanceof SessionStop);
      emit();
    };
    controller.signal.addEventListener('abort', aborted, { once: true });
    const source = new AudiusSource(this.options.apiKey);
    emit();
    try {
      while (['starting', 'transitioning'].includes(queue.snapshot().state)) {
        controller.signal.throwIfAborted();
        playback = undefined;
        playingItemId = queue.snapshot().currentItemId;
        await bounded(
          (this.options.verify ?? verifyFfmpeg)(this.options.ffmpegPath),
          20_000,
          'FFmpeg verification',
          controller.signal,
        );
        const channels = await bounded(
          prepareSessionChannels(this.client, guild, request.voiceChannelId, controller.signal),
          20_000,
          'queue preparation',
          controller.signal,
        );
        if (!this.voice) {
          unwatch = watchMusicVoiceAccess(this.client, channels.voice, channels.member, (cause) =>
            controller.abort(cause),
          );
          this.voice = new MusicVoiceSession({
            guildId: request.guildId,
            voiceChannelId: request.voiceChannelId,
            adapterCreator: channels.voice.guild.voiceAdapterCreator,
            signal: controller.signal,
          });
        }
        controller.signal.throwIfAborted();
        const itemId = playingItemId;
        playback = new MusicPlayback({
          guildId: request.guildId,
          voiceChannelId: request.voiceChannelId,
          trackId: approvedTrack.id,
          ffmpegPath: this.options.ffmpegPath,
          adapterCreator: channels.voice.guild.voiceAdapterCreator,
          source,
          signal: controller.signal,
          voiceSession: this.voice,
          announce: (signal) => publishAttribution(this.client, guild.textChannelId, signal),
          onState: (state) => {
            if (state === 'playing' && queue.playing(itemId)) emit();
          },
          onComplete: () => {
            if (!queue.complete(itemId)) throw new MusicPilotFailure('queue completion ownership');
            emit();
          },
        });
        try {
          await playback.requestPlayback({
            guildId: request.guildId,
            voiceChannelId: request.voiceChannelId,
            trackReference: sessionTrack.trackReference,
          });
        } finally {
          complete = complete && !playback.cleanupIncomplete;
        }
        controller.signal.throwIfAborted();
      }
    } catch (cause: unknown) {
      failure = { cause: controller.signal.aborted ? controller.signal.reason : cause };
      if (playback) queue.position(playingItemId, playback.positionMs());
      queue.stopping(failure.cause instanceof SessionStop);
      emit();
    } finally {
      // Do not let our own final abort replace the actual result.
      controller.signal.removeEventListener('abort', aborted);
      complete = (this.voice?.close() ?? true) && complete;
      unwatch();
      controller.abort();
      unlink();
    }
    if (failure?.cause instanceof SessionStop && complete) queue.finish('stopped', true);
    else if (failure || !complete) {
      const cause = failure?.cause;
      const onlyCleanup =
        !complete &&
        (!failure || cause instanceof SessionStop || playback?.failureBeforeCleanup === false);
      const error: QueueError = onlyCleanup
        ? { code: 'CLEANUP_INCOMPLETE', message: 'Queue cleanup could not be confirmed.' }
        : cause instanceof MusicPilotFailure && cause.phase.startsWith('text channel permissions')
          ? { code: 'TEXT_ACCESS_REVOKED', message: 'Text access was lost before the next item.' }
          : cause === undefined
            ? { code: 'CLEANUP_INCOMPLETE', message: 'Queue cleanup could not be confirmed.' }
            : publicFailure(cause);
      queue.finish('failed', complete, error);
    } else queue.finish('completed', true);
    emit();
    return queue.snapshot();
  }
}
