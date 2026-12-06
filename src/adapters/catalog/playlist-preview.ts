import { mapApprovedYoutubeItem } from "@discordmusic/adapters/catalog/approved-youtube-mapping.js";
import type { MappedPlaylistItem } from "@discordmusic/adapters/catalog/approved-youtube-mapping.js";
import {
    playlistProbeLimit,
    readYoutubeProbe,
    youtubePlaylistId,
} from "@discordmusic/adapters/catalog/youtube-playlist.js";

export interface PlaylistPreview {
    readonly schema: 1;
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
): Promise<PlaylistPreview> {
    const playlistId = youtubePlaylistId(url);
    const result = await readYoutubeProbe(playlistId, apiKey, signal, fetcher);

    signal.throwIfAborted();

    return {
        schema: 1,
        provider: "youtube",
        playlistId,
        limit: playlistProbeLimit,
        hasMore: result.hasMore,
        items: result.items.map(mapApprovedYoutubeItem),
    };
}
