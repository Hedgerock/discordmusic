import type { PlaybackRequest } from '../model/playback-request.js';
import type { PlaybackRequestResult } from '../model/playback-request-result.js';
import type { PlaybackPort } from '../port/playback-port.js';

export class RequestPlayback {
  constructor(private readonly playbackPort: PlaybackPort) {}

  async execute(request: PlaybackRequest): Promise<PlaybackRequestResult> {
    try {
      await this.playbackPort.requestPlayback(request);
      return { status: 'accepted' };
    } catch (cause: unknown) {
      return { status: 'failed', cause };
    }
  }
}
