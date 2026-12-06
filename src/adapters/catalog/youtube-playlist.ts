import {
    PlaylistProbeFailure,
    probeJson,
    record,
    text,
} from "@discordmusic/adapters/catalog/probe-http.js";

export const playlistProbeLimit = 5;

export interface YoutubeProbeItem {
    readonly position: number;
    readonly videoId: string | null;
    readonly title: string;
    readonly channel: string | null;
    readonly available: boolean;
}

export function youtubePlaylistId(value: string): string {
    let url: URL;

    try {
        url = new URL(value);
    } catch {
        throw new PlaylistProbeFailure("INVALID_PLAYLIST_URL");
    }

    const hosts = new Set([
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
    ]);
    const id = url.searchParams.get("list");
    const allowedPath = hosts.has(url.hostname)
        ? url.pathname === "/playlist" || url.pathname === "/watch"
        : url.hostname === "youtu.be" && /^\/[\w-]{11}$/.test(url.pathname);

    if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.port ||
        !allowedPath ||
        url.searchParams.getAll("list").length !== 1 ||
        !id ||
        !/^[\w-]{10,128}$/.test(id)
    ) {
        throw new PlaylistProbeFailure("INVALID_PLAYLIST_URL");
    }

    if (id.startsWith("RD")) {
        throw new PlaylistProbeFailure("YOUTUBE_RADIO_NOT_SUPPORTED");
    }

    return id;
}

export async function readYoutubeProbe(
    playlistId: string,
    apiKey: string,
    signal: AbortSignal,
    fetcher: typeof fetch,
): Promise<{ items: readonly YoutubeProbeItem[]; hasMore: boolean }> {
    const url = new URL("https://www.googleapis.com/youtube/v3/playlistItems");

    url.search = new URLSearchParams({
        part: "snippet,contentDetails",
        playlistId,
        maxResults: String(playlistProbeLimit),
        key: apiKey,
        fields: "nextPageToken,items(snippet(position,title),contentDetails(videoId))",
    }).toString();
    const data = record(await probeJson(url, "YOUTUBE", signal, fetcher));

    if (!Array.isArray(data.items) || data.items.length > playlistProbeLimit) {
        throw new PlaylistProbeFailure("INVALID_RESPONSE");
    }

    const entries = data.items.map((value) => {
        const entry = record(value);
        const snippet = record(entry.snippet);
        const details = record(entry.contentDetails);
        const videoId = details.videoId;

        if (
            !Number.isSafeInteger(snippet.position) ||
            (snippet.position as number) < 0 ||
            (videoId !== undefined &&
                (typeof videoId !== "string" || !/^[\w-]{11}$/.test(videoId)))
        ) {
            throw new PlaylistProbeFailure("INVALID_RESPONSE");
        }

        return {
            position: snippet.position as number,
            videoId: typeof videoId === "string" ? videoId : null,
            title: text(snippet.title),
        };
    });
    const ids = [...new Set(entries.flatMap((item) => item.videoId ?? []))];
    const videos = new Map<string, { title: string; channel: string }>();

    if (ids.length) {
        const videoUrl = new URL(
            "https://www.googleapis.com/youtube/v3/videos",
        );

        videoUrl.search = new URLSearchParams({
            part: "snippet,status",
            id: ids.join(","),
            key: apiKey,
            fields: "items(id,snippet(title,channelTitle),status(privacyStatus,uploadStatus))",
        }).toString();
        const response = record(
            await probeJson(videoUrl, "YOUTUBE", signal, fetcher),
        );

        if (
            !Array.isArray(response.items) ||
            response.items.length > ids.length
        ) {
            throw new PlaylistProbeFailure("INVALID_RESPONSE");
        }

        for (const value of response.items) {
            const video = record(value);
            const id = text(video.id, 11);
            const status = record(video.status);
            const snippet = record(video.snippet);

            if (!ids.includes(id) || videos.has(id)) {
                throw new PlaylistProbeFailure("INVALID_RESPONSE");
            }

            if (
                ["public", "unlisted"].includes(String(status.privacyStatus)) &&
                status.uploadStatus === "processed"
            ) {
                videos.set(id, {
                    title: text(snippet.title),
                    channel: text(snippet.channelTitle),
                });
            }
        }
    }

    return {
        items: entries.map((item) => {
            const video = item.videoId ? videos.get(item.videoId) : undefined;

            return {
                ...item,
                title: video?.title ?? item.title,
                channel: video?.channel ?? null,
                available: Boolean(video),
            };
        }),
        hasMore:
            typeof data.nextPageToken === "string" &&
            Boolean(data.nextPageToken),
    };
}
