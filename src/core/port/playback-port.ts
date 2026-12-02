import type { PlaybackRequest } from '../model/playback-request.js';

export interface PlaybackPort {
  requestPlayback(request: PlaybackRequest): Promise<void>;
}
