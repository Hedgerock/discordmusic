import { MusicPilotFailure, musicLimits } from './adapters/music/pilot-control.js';
import { VoiceSmokeFailure } from './adapters/discord/voice-smoke-failure.js';
import { readMusicSmokeConfig } from './app/music-smoke-config.js';

try {
  readMusicSmokeConfig(process.env);
  setTimeout(() => {
    console.error('Music pilot exceeded the 600 second process limit.');
    process.exit(1);
  }, musicLimits.process).unref();
  const { runMusicSmoke } = await import('./app/run-music-smoke.js');
  await runMusicSmoke(process.env);
  console.info('Music pilot completed. Confirm full-track audibility and attribution cleanup.');
} catch (cause: unknown) {
  console.error(
    cause instanceof MusicPilotFailure || cause instanceof VoiceSmokeFailure
      ? cause.message
      : 'Music pilot failed unexpectedly.',
  );
  process.exitCode = 1;
}
