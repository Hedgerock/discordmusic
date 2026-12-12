import { youtubeTrack } from "@discordmusic/adapters/youtube/source-metadata.js";
import type {
    YoutubeMode,
    YoutubePlan,
} from "@discordmusic/adapters/youtube/source-metadata.js";

export const sourceUrl =
    "https://www.youtube.com/watch?v=abcdefghijk&list=RDabcdefghijk";
export function youtubePlan(
    mode: YoutubeMode = "radio",
    ids: readonly string[] = ["abcdefghijk", "lmnopqrstuv"],
): YoutubePlan {
    const tracks = ids.map((videoId, index) =>
        youtubeTrack({
            videoId,
            title: `YouTube track ${index + 1}`,
            artist: "Test channel",
            durationSeconds: 2,
        }),
    );

    return {
        preview: {
            schema: 2,
            provider: "youtube",
            kind: mode,
            playlistId:
                mode === "track"
                    ? ids[0]!
                    : mode === "radio"
                      ? `RD${ids[0]}`
                      : "PL1234567890",
            limit: mode === "track" ? 1 : mode === "radio" ? 25 : 50,
            hasMore: false,
            items: tracks.map((track, position) => ({
                position,
                videoId: ids[position]!,
                title: track.title,
                status: "admitted",
                trackReference: track.trackReference,
            })),
        },
        tracks,
    };
}
export function youtubeSelection(plan: YoutubePlan) {
    return plan.preview.items.flatMap((item) =>
        item.status === "admitted" && item.videoId
            ? [
                  {
                      position: item.position,
                      videoId: item.videoId,
                      trackReference: item.trackReference,
                  },
              ]
            : [],
    );
}
