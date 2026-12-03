import type { QueueSnapshot } from '../model/playback-queue.js';
export interface QueuePlaybackRequest {
  readonly guildId: string;
  readonly actorId: string;
  readonly voiceChannelId: string;
  readonly trackReferences: readonly string[];
}
export interface QueuePlaybackPort {
  requestQueue(request: QueuePlaybackRequest): Promise<QueueSnapshot>;
}
