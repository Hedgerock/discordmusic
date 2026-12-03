import { vi } from 'vitest';
import { PlaybackSessions } from '../../src/adapters/session/playback-sessions.js';
import {
  ReadPlayback,
  StartPlayback,
  StopPlayback,
} from '../../src/core/use-case/control-playback.js';
import type { PlaybackAccessPort } from '../../src/core/port/playback-access-port.js';
import type { PlaybackSessionsPort } from '../../src/core/port/playback-sessions-port.js';
import type { WebPlaybackOptions } from '../../src/adapters/http/web-playback-handler.js';
import { controlledRunner, sessionRequest, sessionTrack } from './session-fixture.js';

export function createWebPlayback() {
  const runner = controlledRunner();
  const controls = {
    read: true,
    control: true,
    ready: true,
    autoPlaying: false,
    sourceFailure: false,
    cleanupComplete: true,
    starts: 0,
    stops: 0,
  };
  const sessions = new PlaybackSessions({
    guildIds: [sessionRequest.guildId],
    tracks: [sessionTrack],
    isReady: () => controls.ready,
    run: (request, signal, state) => {
      controls.starts++;
      const promise = runner.run(request, signal, state);
      const current = runner.runs.at(-1)!;
      const stop = () => {
        controls.stops++;
        current.result.resolve({ outcome: 'stopped', cleanupComplete: controls.cleanupComplete });
      };
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
      if (controls.autoPlaying) state('playing');
      if (controls.sourceFailure)
        current.result.resolve({
          outcome: 'failed',
          cleanupComplete: true,
          error: { code: 'SOURCE_UNAVAILABLE', message: 'Source unavailable.' },
        });
      return promise.finally(() => signal.removeEventListener('abort', stop));
    },
  });
  const check = vi
    .fn<PlaybackAccessPort['check']>()
    .mockImplementation(async (_guild, _actor, channel, action) => {
      if (!controls.read) return { status: 'rejected', code: 'FORBIDDEN' };
      return {
        status: 'available',
        actorVoiceChannelId: controls.control ? channel : null,
        canView: true,
        canConnect: action === 'read' || controls.control,
        botCanPlay: true,
      };
    });
  const options: WebPlaybackOptions = {
    track: sessionTrack,
    subscribe: (guildId, changed) => sessions.subscribe(guildId, changed),
    commands: (signal, assertCurrent) => {
      const guard = () => {
        assertCurrent();
        signal.throwIfAborted();
      };
      const port: PlaybackSessionsPort = {
        read: (guildId) => sessions.read(guildId),
        start: (input) => {
          guard();
          return sessions.start(input);
        },
        stop: (guildId, sessionId) => {
          guard();
          return sessions.stop(guildId, sessionId);
        },
      };
      return {
        start: new StartPlayback({ check }, port),
        stop: new StopPlayback({ check }, port),
        read: new ReadPlayback({ check }, port),
      };
    },
  };
  return { options, controls, sessions, check, runs: runner.runs };
}
