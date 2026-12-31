import { createHash } from "node:crypto";

import { trackCounts } from "@discordmusic/core/model/track-catalog.js";
import type { SessionTrack } from "@discordmusic/core/model/playback-session.js";
import type { MappedPlaylistItem } from "@discordmusic/adapters/catalog/approved-youtube-mapping.js";
import type { PlaylistPreview } from "@discordmusic/adapters/catalog/playlist-preview.js";
import {
    readYoutubeWindow,
    youtubePlaylistId,
} from "@discordmusic/adapters/catalog/youtube-playlist.js";
import type { YoutubeDataUsage } from "@discordmusic/adapters/diagnostics/youtube-data-usage.js";
import {
    normalizeYoutubeProbe,
    parseYoutubeProbeLink,
    YoutubeCleanupPending,
    youtubeProbeArguments,
    YoutubeProbeFailure,
} from "@discordmusic/adapters/youtube/probe-input.js";
import { captureYoutubeProbe } from "@discordmusic/adapters/youtube/probe-process.js";
import type { ProbeCommand } from "@discordmusic/adapters/youtube/probe-process.js";

export type YoutubeMode = "track" | "playlist" | "radio";
export const youtubeReferencePattern = /^youtube:[\w-]{11}:[a-f0-9]{64}$/;
const clean = (value: unknown, maximum: number, fallback: string) =>
    (typeof value === "string"
        ? value
              .replace(/\p{Cc}/gu, " ")
              .trim()
              .slice(0, maximum)
        : "") || fallback;

export type YoutubeDetails = Pick<
    SessionTrack,
    "sourceChannelId" | "viewCount" | "likeCount"
>;

export function youtubeDetails(metadata: unknown): YoutubeDetails {
    if (!metadata || typeof metadata !== "object") {
        return {};
    }

    const fields = metadata as Record<string, unknown>;
    const id = fields.channel_id;

    return {
        ...(typeof id === "string" && /^UC[\w-]{22}$/.test(id)
            ? { sourceChannelId: id }
            : {}),
        ...trackCounts(fields.view_count, fields.like_count),
    };
}

export function youtubeTrack(
    input: {
        videoId: string;
        title: string;
        artist?: unknown;
        durationSeconds: number;
    } & YoutubeDetails,
): SessionTrack {
    if (
        !/^[\w-]{11}$/.test(input.videoId) ||
        !Number.isFinite(input.durationSeconds) ||
        input.durationSeconds < 1 ||
        input.durationSeconds > 1800
    ) {
        throw new YoutubeProbeFailure("UNAVAILABLE_VIDEO");
    }

    const title = clean(input.title, 160, "YouTube video");
    const artist = clean(input.artist, 80, "YouTube");
    const durationSeconds = Math.floor(input.durationSeconds);
    const attribution = `YouTube: ${clean(input.artist, 64, "YouTube")} — ${clean(input.title, 128, "Video")}\nhttps://www.youtube.com/watch?v=${input.videoId}`;
    const hash = createHash("sha256")
        .update(JSON.stringify([title, artist, durationSeconds, attribution]))
        .digest("hex");

    return Object.freeze({
        trackReference: `youtube:${input.videoId}:${hash}`,
        title,
        artist,
        durationSeconds,
        attribution,
        ...trackCounts(input.viewCount, input.likeCount),
        ...(input.sourceChannelId
            ? { sourceChannelId: input.sourceChannelId }
            : {}),
    });
}

export type YoutubePlan = {
    readonly preview: PlaylistPreview;
    readonly tracks: readonly SessionTrack[];
};

export class YoutubeExtractor {
    private active = 0;
    readonly args: readonly string[];
    constructor(
        readonly command: ProbeCommand,
        args: readonly string[] = youtubeProbeArguments(process.execPath),
    ) {
        this.args = Object.freeze([...args]);
    }
    claim(reserved: 0 | 2 = 0): () => void {
        if (this.active >= 8 - reserved) {
            throw new YoutubeProbeFailure("SOURCE_BUSY");
        }

        this.active++;
        let released = false;

        return () => {
            if (!released) {
                released = true;
                this.active--;
            }
        };
    }
    async metadata(
        url: string,
        signal: AbortSignal,
        radio = false,
        reserved: 0 | 2 = 0,
    ): Promise<unknown> {
        const release = this.claim(reserved);
        let incomplete = false;

        try {
            const bytes = await captureYoutubeProbe(
                this.command,
                [
                    ...this.args,
                    ...(radio
                        ? [
                              "--yes-playlist",
                              "--flat-playlist",
                              "--playlist-end",
                              "25",
                          ]
                        : ["--no-playlist"]),
                    "--skip-download",
                    "--dump-single-json",
                    "--",
                    url,
                ],
                signal,
                {
                    bytes: 2 * 1024 * 1024,
                    timeoutMs: 15_000,
                    ...(!radio
                        ? {
                              videoId:
                                  new URL(url).searchParams.get("v") ??
                                  undefined,
                          }
                        : {}),
                },
            );

            try {
                return JSON.parse(bytes.toString("utf8")) as unknown;
            } catch {
                throw new YoutubeProbeFailure("INVALID_SOURCE_METADATA");
            }
        } catch (cause: unknown) {
            incomplete =
                cause instanceof YoutubeProbeFailure &&
                cause.code === "SOURCE_CLEANUP_FAILED";

            if (cause instanceof YoutubeCleanupPending) {
                void cause.closed.then(release, () => {});
            }

            throw cause;
        } finally {
            if (!incomplete) {
                release();
            }
        }
    }
    async preview(
        url: string,
        mode: YoutubeMode,
        signal: AbortSignal,
        limit: number,
        apiKey?: string,
        usage?: YoutubeDataUsage,
    ): Promise<YoutubePlan> {
        const tracks = new Map<string, SessionTrack>();
        let playlistId: string;
        let hasMore = false;
        let maximum: number;
        let entries: {
            position: number;
            videoId: string | null;
            title: string;
            available: boolean;
            durationSeconds: number | null;
            artist?: unknown;
            details?: YoutubeDetails;
        }[];

        if (mode === "playlist") {
            if (!apiKey) {
                throw new YoutubeProbeFailure("PLAYLIST_PREVIEW_UNAVAILABLE");
            }

            playlistId = youtubePlaylistId(url);
            const result = await readYoutubeWindow(
                playlistId,
                apiKey,
                signal,
                fetch,
                limit,
                usage,
            );

            entries = result.items.map((item) => ({
                ...item,
                artist: item.channel,
            }));
            hasMore = result.hasMore;
            maximum = limit;
        } else {
            const link = parseYoutubeProbeLink(url, mode);
            const raw = await this.metadata(link.url, signal, mode === "radio");
            const items = normalizeYoutubeProbe(raw, link);
            const original = raw as {
                entries?: readonly Record<string, unknown>[];
                artist?: unknown;
                uploader?: unknown;
                channel?: unknown;
            };

            entries = items.map((item, index) => {
                const fields =
                    mode === "track" ? original : original.entries?.[index];

                return {
                    ...item,
                    details: youtubeDetails(fields),
                    artist:
                        fields?.artist ?? fields?.uploader ?? fields?.channel,
                };
            });
            playlistId = mode === "radio" ? `RD${link.videoId}` : link.videoId;
            maximum = mode === "radio" ? 25 : 1;
        }

        const items: MappedPlaylistItem[] = entries.map((item) => {
            const base = {
                position: item.position,
                videoId: item.videoId,
                title: clean(item.title, 160, "Unavailable video"),
            };

            if (
                !item.available ||
                !item.videoId ||
                item.durationSeconds === null ||
                item.durationSeconds < 1 ||
                item.durationSeconds > 1800
            ) {
                return {
                    ...base,
                    status: "unavailable",
                    code: "YOUTUBE_VIDEO_UNAVAILABLE",
                };
            }

            const track = youtubeTrack({
                videoId: item.videoId,
                title: item.title,
                artist: item.artist,
                ...item.details,
                durationSeconds: item.durationSeconds,
            });

            tracks.set(track.trackReference, track);

            return {
                ...base,
                status: "admitted",
                trackReference: track.trackReference,
            };
        });

        signal.throwIfAborted();

        return {
            preview: {
                schema: 2,
                provider: "youtube",
                playlistId,
                kind: mode,
                limit: maximum,
                hasMore,
                items: Object.freeze(items.map((item) => Object.freeze(item))),
            },
            tracks: Object.freeze([...tracks.values()]),
        };
    }
}
