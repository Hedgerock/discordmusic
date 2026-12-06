import type { PlaybackRequest } from "@discordmusic/core/model/playback-request.js";

export interface PlaybackPort {
    requestPlayback(request: PlaybackRequest): Promise<void>;
}
