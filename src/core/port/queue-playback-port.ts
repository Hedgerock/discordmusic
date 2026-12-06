import type { QueueSnapshot } from "@discordmusic/core/model/playback-queue.js";

export interface QueuePlaybackRequest {
    readonly guildId: string;
    readonly actorId: string;
    readonly voiceChannelId: string;
    readonly trackReferences: readonly string[];
}
export interface QueuePlaybackPort {
    requestQueue(request: QueuePlaybackRequest): Promise<QueueSnapshot>;
}
