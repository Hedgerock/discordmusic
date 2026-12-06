import type { PlaybackRequest } from "@discordmusic/core/model/playback-request.js";
import type { PlaybackRequestResult } from "@discordmusic/core/model/playback-request-result.js";
import type { PlaybackPort } from "@discordmusic/core/port/playback-port.js";

export class RequestPlayback {
    constructor(private readonly playbackPort: PlaybackPort) {}

    async execute(request: PlaybackRequest): Promise<PlaybackRequestResult> {
        try {
            await this.playbackPort.requestPlayback(request);

            return { status: "accepted" };
        } catch (cause: unknown) {
            return { status: "failed", cause };
        }
    }
}
