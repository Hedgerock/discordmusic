import type { PlaybackPort } from "@discordmusic/core/port/playback-port.js";
import { RequestPlayback } from "@discordmusic/core/use-case/request-playback.js";

export function createRequestPlayback(
    playbackPort: PlaybackPort,
): RequestPlayback {
    return new RequestPlayback(playbackPort);
}
