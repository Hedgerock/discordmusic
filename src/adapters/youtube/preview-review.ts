import type { PlaylistMappingCode } from "@discordmusic/adapters/catalog/approved-youtube-mapping.js";
import type { SessionTrack } from "@discordmusic/core/model/playback-session.js";
import type { YoutubePlan } from "@discordmusic/adapters/youtube/source-metadata.js";
import { YoutubeProbeFailure } from "@discordmusic/adapters/youtube/probe-input.js";

export type CheckYoutubePreviewTrack = (
    track: SessionTrack,
    signal: AbortSignal,
) => Promise<PlaylistMappingCode | undefined>;

/** Pending candidates cannot be imported. Each step commits at most three results. */
export class YoutubePreviewReview {
    private cursor = 0;
    private busy = false;
    private readonly rejected = new Map<string, PlaylistMappingCode>();
    constructor(
        private readonly original: YoutubePlan,
        private readonly check: CheckYoutubePreviewTrack,
    ) {}
    progress() {
        return {
            checked: this.cursor,
            total: this.original.tracks.length,
            complete: this.cursor === this.original.tracks.length,
        };
    }
    async step(signal: AbortSignal, assertCurrent: () => void): Promise<void> {
        if (this.busy) {
            throw new YoutubeProbeFailure("SOURCE_BUSY");
        }

        this.busy = true;
        const batch = this.original.tracks.slice(this.cursor, this.cursor + 3);

        try {
            const results = await Promise.allSettled(
                batch.map((track) => this.check(track, signal)),
            );

            signal.throwIfAborted();
            assertCurrent();

            for (const result of results) {
                if (result.status === "rejected") {
                    throw result.reason;
                }
            }

            results.forEach((result, index) => {
                if (result.status === "fulfilled" && result.value) {
                    this.rejected.set(
                        batch[index]!.trackReference,
                        result.value,
                    );
                }
            });
            this.cursor += batch.length;
        } finally {
            this.busy = false;
        }
    }
    snapshot(): YoutubePlan {
        const checked = new Set(
            this.original.tracks
                .slice(0, this.cursor)
                .map((track) => track.trackReference),
        );
        const items = this.original.preview.items.map((item) => {
            if (
                item.status === "admitted" &&
                !checked.has(item.trackReference)
            ) {
                return Object.freeze({
                    position: item.position,
                    videoId: item.videoId,
                    title: item.title,
                    status: "pending" as const,
                });
            }

            const code =
                item.status === "admitted"
                    ? this.rejected.get(item.trackReference)
                    : undefined;

            return item.status === "admitted" && code
                ? Object.freeze({
                      position: item.position,
                      videoId: item.videoId,
                      title: item.title,
                      status: "unavailable" as const,
                      code,
                  })
                : item;
        });

        return {
            preview: {
                ...this.original.preview,
                items: Object.freeze(items),
                verification: this.progress(),
            },
            tracks: Object.freeze(
                this.original.tracks.filter(
                    (track) =>
                        checked.has(track.trackReference) &&
                        !this.rejected.has(track.trackReference),
                ),
            ),
        };
    }
    result(): YoutubePlan {
        if (!this.progress().complete) {
            throw new YoutubeProbeFailure("SOURCE_PREVIEW_PENDING");
        }

        return this.snapshot();
    }
}
