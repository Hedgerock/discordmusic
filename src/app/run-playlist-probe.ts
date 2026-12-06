import { searchAudiusCandidates } from "@discordmusic/adapters/catalog/audius-candidates.js";
import type { AudiusCandidate } from "@discordmusic/adapters/catalog/audius-candidates.js";
import { PlaylistProbeFailure } from "@discordmusic/adapters/catalog/probe-http.js";
import {
    playlistProbeLimit,
    readYoutubeProbe,
    youtubePlaylistId,
} from "@discordmusic/adapters/catalog/youtube-playlist.js";
import type { YoutubeProbeItem } from "@discordmusic/adapters/catalog/youtube-playlist.js";

export interface PlaylistProbeItem extends YoutubeProbeItem {
    readonly status:
        | "unavailable_video"
        | "candidates_found"
        | "no_candidates"
        | "source_error";
    readonly candidates: readonly AudiusCandidate[];
    readonly reason?: string;
}

export async function runPlaylistProbe(
    environment: NodeJS.ProcessEnv,
    arguments_: readonly string[],
    signal: AbortSignal,
    fetcher: typeof fetch = fetch,
) {
    const value = arguments_[0] ?? environment.PLAYLIST_PROBE_URL?.trim();

    if (arguments_.length > 1 || !value) {
        throw new PlaylistProbeFailure("ONE_YOUTUBE_PLAYLIST_URL_REQUIRED");
    }

    const playlistId = youtubePlaylistId(value);
    const key = environment.YOUTUBE_API_KEY?.trim();

    if (!key || /\s/.test(key)) {
        throw new PlaylistProbeFailure("YOUTUBE_API_KEY_REQUIRED");
    }

    const playlist = await readYoutubeProbe(playlistId, key, signal, fetcher);
    const results: PlaylistProbeItem[] = [];
    let cursor = 0;
    const inspect = async () => {
        while (cursor < playlist.items.length) {
            signal.throwIfAborted();
            const index = cursor++;
            const item = playlist.items[index]!;

            if (!item.available) {
                results[index] = {
                    ...item,
                    status: "unavailable_video",
                    candidates: [],
                };

                continue;
            }

            try {
                const candidates = await searchAudiusCandidates(
                    item.title,
                    environment.AUDIUS_API_KEY?.trim(),
                    signal,
                    fetcher,
                );

                results[index] = {
                    ...item,
                    status: candidates.length
                        ? "candidates_found"
                        : "no_candidates",
                    candidates,
                };
            } catch (cause: unknown) {
                signal.throwIfAborted();
                results[index] = {
                    ...item,
                    status: "source_error",
                    candidates: [],
                    reason:
                        cause instanceof PlaylistProbeFailure
                            ? cause.code
                            : "AUDIUS_REQUEST_FAILED",
                };
            }
        }
    };

    await Promise.all([inspect(), inspect()]);

    return {
        schema: 1,
        provider: "youtube",
        playlistId,
        limit: playlistProbeLimit,
        hasMore: playlist.hasMore,
        audioVerified: false,
        items: results,
    };
}
