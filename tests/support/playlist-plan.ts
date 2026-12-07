import type { PlaylistPreview } from "@discordmusic/adapters/catalog/playlist-preview.js";

export const playlistUrl =
    "https://www.youtube.com/playlist?list=PLKoUDBO0HxQM";
export const playlistSelection = [
    { position: 0, videoId: "jE0zl_cQnQY" },
    { position: 2, videoId: "jE0zl_cQnQY" },
];
export const playlistPlan: PlaylistPreview = {
    schema: 2,
    provider: "youtube",
    playlistId: "PLKoUDBO0HxQM",
    limit: 50,
    hasMore: false,
    items: [
        {
            position: 0,
            videoId: "jE0zl_cQnQY",
            title: "Secret of the Forest",
            status: "admitted",
            trackReference: "audius:B0aN9",
        },
        {
            position: 1,
            videoId: "unknown0001",
            title: "Unavailable song",
            status: "unavailable",
            code: "UNMAPPED_VIDEO",
        },
        {
            position: 2,
            videoId: "jE0zl_cQnQY",
            title: "Secret of the Forest",
            status: "admitted",
            trackReference: "audius:B0aN9",
        },
    ],
};

export function playlistWindowPlan(
    count: number,
    limit = Math.max(50, Math.ceil(count / 50) * 50),
    hasMore = false,
): PlaylistPreview {
    return {
        ...playlistPlan,
        limit,
        hasMore,
        items: Array.from({ length: count }, (_, position) => ({
            position,
            videoId: "jE0zl_cQnQY",
            title: "Secret of the Forest",
            status: "admitted" as const,
            trackReference: "audius:B0aN9",
        })),
    };
}
