import { searchAudiusCandidates } from "@discordmusic/adapters/catalog/audius-candidates.js";
import type { AudiusCandidate } from "@discordmusic/adapters/catalog/audius-candidates.js";
import { PlaylistProbeFailure } from "@discordmusic/adapters/catalog/probe-http.js";
import {
    assessAndRankCandidates,
    probeSearchPlan,
} from "@discordmusic/adapters/catalog/probe-search.js";
import type { AssessedAudiusCandidate } from "@discordmusic/adapters/catalog/probe-search.js";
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
    readonly artistHint: string | null;
    readonly searches: readonly {
        query: string;
        status: "ok" | "error";
        candidateCount?: number;
        reason?: string;
    }[];
    readonly candidateCount: number;
    readonly candidatesTruncated: boolean;
    readonly candidates: readonly AssessedAudiusCandidate[];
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
            const plan = probeSearchPlan(item.title, item.channel);
            const searches: {
                query: string;
                status: "ok" | "error";
                candidateCount?: number;
                reason?: string;
            }[] = [];
            const candidates = new Map<string, AudiusCandidate>();

            if (!item.available) {
                results[index] = {
                    ...item,
                    status: "unavailable_video",
                    artistHint: plan.artistHint,
                    searches: [],
                    candidateCount: 0,
                    candidatesTruncated: false,
                    candidates: [],
                };

                continue;
            }

            const expected = {
                title: item.title,
                artist: plan.artistHint,
                durationSeconds: item.durationSeconds,
            };
            let ranked: readonly AssessedAudiusCandidate[] = [];
            let reason: string | undefined;

            for (const query of plan.queries) {
                try {
                    const found = await searchAudiusCandidates(
                        query,
                        environment.AUDIUS_API_KEY?.trim(),
                        signal,
                        fetcher,
                    );

                    searches.push({
                        query,
                        status: "ok",
                        candidateCount: found.length,
                    });

                    for (const candidate of found) {
                        if (!candidates.has(candidate.id)) {
                            candidates.set(candidate.id, candidate);
                        }
                    }

                    ranked = assessAndRankCandidates(expected, [
                        ...candidates.values(),
                    ]);

                    if (
                        ranked.some(
                            (candidate) =>
                                candidate.assessment.status ===
                                    "metadata_aligned" &&
                                candidate.apiStreamable,
                        )
                    ) {
                        break;
                    }
                } catch (cause: unknown) {
                    signal.throwIfAborted();
                    reason =
                        cause instanceof PlaylistProbeFailure
                            ? cause.code
                            : "AUDIUS_REQUEST_FAILED";
                    searches.push({ query, status: "error", reason });

                    break;
                }
            }

            results[index] = {
                ...item,
                artistHint: plan.artistHint,
                searches,
                status: reason
                    ? "source_error"
                    : candidates.size
                      ? "candidates_found"
                      : "no_candidates",
                candidateCount: candidates.size,
                candidatesTruncated: candidates.size > 5,
                candidates: ranked.slice(0, 5),
                ...(reason ? { reason } : {}),
            };
        }
    };

    await Promise.all([inspect(), inspect()]);

    return {
        schema: 2,
        provider: "youtube",
        playlistId,
        limit: playlistProbeLimit,
        hasMore: playlist.hasMore,
        audioVerified: false,
        items: results,
    };
}
