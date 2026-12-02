import type { PlaybackPort } from '../core/port/playback-port.js';
import { RequestPlayback } from '../core/use-case/request-playback.js';

export function createRequestPlayback(playbackPort: PlaybackPort): RequestPlayback {
  return new RequestPlayback(playbackPort);
}
