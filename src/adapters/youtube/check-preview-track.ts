import { YoutubeProbeFailure } from "@discordmusic/adapters/youtube/probe-input.js";
import type { CheckYoutubePreviewTrack } from "@discordmusic/adapters/youtube/preview-review.js";
import type { YoutubeExtractor } from "@discordmusic/adapters/youtube/source-metadata.js";
import { YoutubeMusicSource } from "@discordmusic/adapters/youtube/music-source.js";
import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";

export function checkYoutubePreviewTrack(
    extractor: YoutubeExtractor,
): CheckYoutubePreviewTrack {
    return async (track, signal) => {
        const source = new YoutubeMusicSource(
            extractor,
            track,
            undefined,
            true,
        );

        try {
            const { details } = await source.resolve(
                track.trackReference.split(":")[1]!,
                signal,
            );

            return Object.keys(details).length ? details : undefined;
        } catch (cause: unknown) {
            signal.throwIfAborted();

            if (
                cause instanceof MusicPilotFailure &&
                cause.cause instanceof YoutubeProbeFailure &&
                cause.cause.code === "SOURCE_BUSY"
            ) {
                throw cause.cause;
            }

            if (cause instanceof MusicPilotFailure) {
                if (cause.phase === "track YouTube authentication required") {
                    if (
                        cause.cause instanceof YoutubeProbeFailure &&
                        cause.cause.code === "YOUTUBE_AGE_RESTRICTED"
                    ) {
                        return "YOUTUBE_AGE_RESTRICTED";
                    }

                    return "YOUTUBE_AUTH_REQUIRED";
                }

                if (cause.phase === "track YouTube unavailable") {
                    return "YOUTUBE_VIDEO_UNAVAILABLE";
                }
            }

            return "YOUTUBE_CHECK_FAILED";
        } finally {
            // An uncertain cleanup aborts the batch; it cannot admit other candidates.
            await source.close();
        }
    };
}
