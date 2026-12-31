import { mapApprovedYoutubeItem } from "@discordmusic/adapters/catalog/approved-youtube-mapping.js";
import type { MappedPlaylistItem } from "@discordmusic/adapters/catalog/approved-youtube-mapping.js";
import {
    playlistPageSize,
    readYoutubeWindow,
    youtubePlaylistId,
} from "@discordmusic/adapters/catalog/youtube-playlist.js";
import type { YoutubeDataUsage } from "@discordmusic/adapters/diagnostics/youtube-data-usage.js";

export const playlistPreviewLimitBytes = 512 * 1024;
export const playlistRequestLimitBytes = 16 * 1024;

export interface PlaylistPreview {
    readonly verification?: {
        readonly checked: number;
        readonly total: number;
        readonly complete: boolean;
    };
    readonly kind?: "track" | "playlist" | "radio";
    readonly previewId?: string;
    readonly schema: 2;
    readonly provider: "youtube";
    readonly playlistId: string;
    readonly limit: number;
    readonly hasMore: boolean;
    readonly items: readonly MappedPlaylistItem[];
}

export async function readPlaylistPreview(
    url: string,
    apiKey: string,
    signal: AbortSignal,
    fetcher: typeof fetch = fetch,
    limit = playlistPageSize,
    usage?: YoutubeDataUsage,
): Promise<PlaylistPreview> {
    const playlistId = youtubePlaylistId(url);
    const result = await readYoutubeWindow(
        playlistId,
        apiKey,
        signal,
        fetcher,
        limit,
        usage,
    );

    signal.throwIfAborted();

    return {
        schema: 2,
        provider: "youtube",
        playlistId,
        limit,
        hasMore: result.hasMore,
        items: result.items.map(mapApprovedYoutubeItem),
    };
}
