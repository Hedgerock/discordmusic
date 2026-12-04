import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAudioPlayer, NoSubscriberBehavior } from '@discordjs/voice';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { AudioAnalysis } from '../../src/adapters/audio/audio-analysis.js';
import { MusicPlayback } from '../../src/adapters/discord/music-playback.js';
import type { MusicVoiceSession } from '../../src/adapters/discord/music-voice-session.js';
import { sessionRequest } from '../support/session-fixture.js';

describe('music resource with real FFmpeg and optional Worker', () => {
  it.each([false, true])(
    'should_finish_audio_and_release_analysis_when_worker_crash_is_%s',
    async (crash) => {
      //given
      const pool = new AudioAnalysis({
        workerUrl: crash
          ? new URL('../support/analysis-worker-failure.mjs', import.meta.url)
          : new URL('../../dist/adapters/audio/feature-worker.js', import.meta.url),
      });
      const abort = new AbortController();
      const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } });
      const errors: unknown[] = [];
      player.on('error', (cause) => errors.push(cause));
      const activity: { running?: Promise<void> } = {};
      onTestFinished(async () => {
        abort.abort();
        player.stop(true);
        await activity.running?.catch(() => {});
        expect(await pool.close()).toBe(true);
      }, 10000);
      const source = {
        resolve: vi.fn().mockResolvedValue({
          id: 'B0aN9',
          duration: 2,
          mediaUrl: new URL('https://unused.example/test.mp3'),
        }),
        open: vi.fn(async () =>
          createReadStream(new URL('../../fixtures/audio/music-pilot.mp3', import.meta.url)),
        ),
      };
      const voice = {
        signal: abort.signal,
        ready: async () => player,
        useResource: vi.fn(),
        releaseResource: vi.fn(),
      };
      const message = { close: vi.fn().mockResolvedValue(undefined) };
      const completed = vi.fn();
      const adapter = new MusicPlayback({
        ...sessionRequest,
        trackId: 'B0aN9',
        ffmpegPath: fileURLToPath(
          new URL('../../tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe', import.meta.url),
        ),
        adapterCreator: vi.fn(),
        source,
        signal: abort.signal,
        announce: async () => message,
        voiceSession: voice as unknown as MusicVoiceSession,
        analysis: { itemId: 'current-item', pool },
        onComplete: completed,
      });
      //when
      const running = adapter.requestPlayback(sessionRequest);
      activity.running = running;
      // Attach rejection handling before the first asynchronous assertion.
      const finished = running.then(
        () => ({ ok: true }),
        (cause: unknown) => ({ ok: false, cause }),
      );
      await vi.waitFor(
        () => {
          expect(adapter.positionMs()).toBeGreaterThanOrEqual(300);
          expect(adapter.visualization(adapter.positionMs())?.status).toBe(
            crash ? 'unavailable' : 'ready',
          );
        },
        { timeout: 10000 },
      );
      const reading = adapter.visualization(adapter.positionMs())!;
      //then
      expect(reading.itemId).toBe('current-item');
      if (crash) expect(reading).toMatchObject({ reason: 'ANALYSIS_FAILED', frame: null });
      else {
        expect(reading.frame).not.toBeNull();
        expect(reading.frame!.playbackPositionMs - reading.frame!.positionMs).toBeLessThanOrEqual(
          250,
        );
      }
      expect(await finished).toEqual({ ok: true });
      expect(adapter.positionMs()).toBeGreaterThanOrEqual(1900);
      expect(errors).toEqual([]);
      expect(source.open).toHaveBeenCalledOnce();
      expect(completed).toHaveBeenCalledOnce();
      expect(message.close).toHaveBeenCalledOnce();
      expect(voice.releaseResource).toHaveBeenCalled();
      expect(adapter.cleanupIncomplete).toBe(false);
      await vi.waitFor(() => expect(pool.activeCount).toBe(0));
    },
    20000,
  );
});
