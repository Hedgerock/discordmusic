import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { bounded, musicLimits, MusicPilotFailure } from '../music/pilot-control.js';

export const ffmpegSha256 = 'ed8f66cb877087a96f5bbb40a2944f0e764f2ad8870d5cb647360d912e62bc07';

export async function verifyFfmpeg(path: string): Promise<void> {
  const hash = createHash('sha256');
  try {
    for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 }))
      hash.update(chunk as Buffer);
  } catch (cause: unknown) {
    throw new MusicPilotFailure('FFmpeg installation (run setup:ffmpeg)', { cause });
  }
  if (hash.digest('hex') !== ffmpegSha256) throw new MusicPilotFailure('FFmpeg binary checksum');
}

export interface OpusProcess {
  readonly stream: Readable;
  readonly completed: Promise<void>;
  close(): Promise<void>;
}

export function transcodeMp3(
  source: Readable,
  executable: string,
  signal: AbortSignal,
): OpusProcess {
  signal.throwIfAborted();
  const child = spawn(
    executable,
    [
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      '-protocol_whitelist',
      'pipe',
      '-f',
      'mp3',
      '-i',
      'pipe:0',
      '-map',
      '0:a:0',
      '-vn',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-c:a',
      'libopus',
      '-b:a',
      '96000',
      '-vbr',
      'off',
      '-frame_duration',
      '20',
      '-application',
      'audio',
      '-flush_packets',
      '1',
      '-f',
      'ogg',
      'pipe:1',
    ],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false },
  );
  let closed = false;
  let release: Promise<void> | undefined;
  const ended = new Promise<void>((resolve) => {
    child.once('close', () => {
      closed = true;
      resolve();
    });
  });
  const exit = new Promise<void>((resolve, reject) => {
    child.once('error', (cause) => reject(new MusicPilotFailure('FFmpeg spawn', { cause })));
    child.once('close', (code) =>
      code === 0 ? resolve() : reject(new MusicPilotFailure('FFmpeg exit')),
    );
  });
  // Draining stderr prevents a blocked child; provider-controlled bytes are never logged.
  child.stderr.resume();
  const input = pipeline(source, child.stdin, { signal });
  const completed = Promise.all([input, exit]).then(() => {});
  void completed.catch(() => {});
  const cancel = () => {
    source.destroy();
    child.stdin.destroy();
    child.stdout.destroy();
    if (!closed) child.kill('SIGKILL');
  };
  signal.addEventListener('abort', cancel, { once: true });
  child.stdout.on('error', () => {});
  child.stdin.on('error', () => {});
  return {
    stream: child.stdout,
    completed,
    close() {
      release ??= (async () => {
        signal.removeEventListener('abort', cancel);
        cancel();
        await bounded(ended, musicLimits.exit, 'FFmpeg cleanup');
        await bounded(
          completed.catch(() => {}),
          musicLimits.exit,
          'FFmpeg input cleanup',
        );
      })();
      return release;
    },
  };
}
