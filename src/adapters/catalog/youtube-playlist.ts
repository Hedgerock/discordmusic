import {
    PlaylistProbeFailure,
    probeJson,
    record,
    text,
} from "@discordmusic/adapters/catalog/probe-http.js";
import type { YoutubeDataUsage } from "@discordmusic/adapters/diagnostics/youtube-data-usage.js";

export const playlistProbeLimit = 5;
export const playlistPageSize = 50;
export const playlistPreviewLimit = 150;
export const isPlaylistWindowLimit = (value: unknown): value is number =>
    value === 50 || value === 100 || value === 150;

export interface YoutubeProbeItem {
    readonly position: number;
    readonly videoId: string | null;
    readonly title: string;
    readonly channel: string | null;
    readonly available: boolean;
    readonly durationSeconds: number | null;
}

export function youtubeDurationSeconds(value: unknown): number | null {
    if (typeof value !== "string" || value.length > 128) {
        return null;
    }

    const match = value.match(
        /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/u,
    );

    if (!match || !match.slice(1).some((part) => part !== undefined)) {
        return null;
    }

    if (
        value.includes("T") &&
        !match.slice(2).some((part) => part !== undefined)
    ) {
        return null;
    }

    const seconds =
        Number(match[1] ?? 0) * 86400 +
        Number(match[2] ?? 0) * 3600 +
        Number(match[3] ?? 0) * 60 +
        Number(match[4] ?? 0);

    return Number.isFinite(seconds) &&
        seconds > 0 &&
        seconds <= Number.MAX_SAFE_INTEGER
        ? seconds
        : null;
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

async function readYoutubePage(
    playlistId: string,
    apiKey: string,
    signal: AbortSignal,
    fetcher: typeof fetch,
    maximum: number,
    pageToken?: string,
    usage?: YoutubeDataUsage,
): Promise<{
    items: readonly YoutubeProbeItem[];
    nextPageToken: string | null;
}> {
    const url = new URL("https://www.googleapis.com/youtube/v3/playlistItems");

    url.search = new URLSearchParams({
        part: "snippet,contentDetails",
        playlistId,
        maxResults: String(maximum),
        ...(pageToken ? { pageToken } : {}),
        key: apiKey,
        fields: "nextPageToken,items(snippet(position,title),contentDetails(videoId))",
    }).toString();
    const data = record(
        await probeJson(
            url,
            "YOUTUBE",
            signal,
            fetcher,
            {},
            usage?.observe("playlistItems.list"),
        ),
    );

    if (!Array.isArray(data.items) || data.items.length > maximum) {
        throw new PlaylistProbeFailure("INVALID_RESPONSE");
    }

    if (
        data.nextPageToken !== undefined &&
        (typeof data.nextPageToken !== "string" ||
            data.nextPageToken.length > 2048)
    ) {
        throw new PlaylistProbeFailure("INVALID_RESPONSE");
    }

    const nextPageToken =
        typeof data.nextPageToken === "string" && data.nextPageToken
            ? data.nextPageToken
            : null;

    if (nextPageToken && !data.items.length) {
        throw new PlaylistProbeFailure("INVALID_RESPONSE");
    }

    const entries = data.items.map((value) => {
        const entry = record(value);
        const snippet = record(entry.snippet);
        const details =
            entry.contentDetails === undefined
                ? {}
                : record(entry.contentDetails);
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
    const videos = new Map<
        string,
        { title: string; channel: string; durationSeconds: number | null }
    >();

    if (ids.length) {
        const videoUrl = new URL(
            "https://www.googleapis.com/youtube/v3/videos",
        );

        videoUrl.search = new URLSearchParams({
            part: "snippet,status,contentDetails",
            id: ids.join(","),
            key: apiKey,
            fields: "items(id,snippet(title,channelTitle),status(privacyStatus,uploadStatus),contentDetails(duration))",
        }).toString();
        const response = record(
            await probeJson(
                videoUrl,
                "YOUTUBE",
                signal,
                fetcher,
                {},
                usage?.observe("videos.list"),
            ),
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
                    durationSeconds: youtubeDurationSeconds(
                        video.contentDetails === undefined
                            ? undefined
                            : record(video.contentDetails).duration,
                    ),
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
                durationSeconds: video?.durationSeconds ?? null,
            };
        }),
        nextPageToken,
    };
}

export async function readYoutubeProbe(
    playlistId: string,
    apiKey: string,
    signal: AbortSignal,
    fetcher: typeof fetch,
): Promise<{ items: readonly YoutubeProbeItem[]; hasMore: boolean }> {
    const page = await readYoutubePage(
        playlistId,
        apiKey,
        signal,
        fetcher,
        playlistProbeLimit,
    );

    return { items: page.items, hasMore: page.nextPageToken !== null };
}
export async function readYoutubeWindow(
    playlistId: string,
    apiKey: string,
    signal: AbortSignal,
    fetcher: typeof fetch,
    limit = playlistPageSize,
    usage?: YoutubeDataUsage,
): Promise<{ items: readonly YoutubeProbeItem[]; hasMore: boolean }> {
    if (!isPlaylistWindowLimit(limit)) {
        throw new PlaylistProbeFailure("INVALID_REQUEST");
    }

    const items: YoutubeProbeItem[] = [];
    const visited = new Set<string>();
    let token: string | undefined;

    for (let page = 0; page < limit / playlistPageSize; page++) {
        if (signal.aborted) {
            throw new PlaylistProbeFailure("CANCELLED");
        }

        if (token) {
            visited.add(token);
        }

        const next = await readYoutubePage(
            playlistId,
            apiKey,
            signal,
            fetcher,
            playlistPageSize,
            token,
            usage,
        );

        if (signal.aborted) {
            throw new PlaylistProbeFailure("CANCELLED");
        }

        if (
            next.items.some(
                (item, index) => item.position !== items.length + index,
            ) ||
            (next.nextPageToken && visited.has(next.nextPageToken))
        ) {
            throw new PlaylistProbeFailure("INVALID_RESPONSE");
        }

        items.push(...next.items);
        token = next.nextPageToken ?? undefined;

        if (!token) {
            break;
        }
    }

    return { items, hasMore: Boolean(token) };
}
