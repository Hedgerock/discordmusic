import { createHash, randomUUID } from "node:crypto";

import { YoutubePreviewReview } from "@discordmusic/adapters/youtube/preview-review.js";
import type { CheckYoutubePreviewTrack } from "@discordmusic/adapters/youtube/preview-review.js";

import type { PlaylistPreview } from "@discordmusic/adapters/catalog/playlist-preview.js";
import type { SessionTrack } from "@discordmusic/core/model/playback-session.js";
import { YoutubeProbeFailure } from "@discordmusic/adapters/youtube/probe-input.js";
import { youtubeReferencePattern } from "@discordmusic/adapters/youtube/source-metadata.js";
import type {
    YoutubeMode,
    YoutubePlan,
} from "@discordmusic/adapters/youtube/source-metadata.js";

export interface YoutubeSelection {
    readonly position: number;
    readonly videoId: string;
    readonly trackReference: string;
}
export function parseYoutubeSelection(
    value: unknown,
): readonly YoutubeSelection[] {
    if (
        !Array.isArray(value) ||
        !value.length ||
        value.length > 150 ||
        value.some(
            (item: unknown) =>
                !item ||
                typeof item !== "object" ||
                Array.isArray(item) ||
                Object.keys(item).length !== 3 ||
                !("position" in item) ||
                !Number.isSafeInteger(item.position) ||
                (item.position as number) < 0 ||
                (item.position as number) >= 150 ||
                !("videoId" in item) ||
                typeof item.videoId !== "string" ||
                !/^[\w-]{11}$/.test(item.videoId) ||
                !("trackReference" in item) ||
                typeof item.trackReference !== "string" ||
                !youtubeReferencePattern.test(item.trackReference) ||
                item.trackReference.split(":")[1] !== item.videoId,
        ) ||
        new Set(value.map((item: YoutubeSelection) => item.position)).size !==
            value.length
    ) {
        throw new YoutubeProbeFailure("INVALID_REQUEST");
    }

    return Object.freeze(
        value
            .map((item: YoutubeSelection) =>
                Object.freeze({
                    position: item.position,
                    videoId: item.videoId,
                    trackReference: item.trackReference,
                }),
            )
            .sort((a, b) => a.position - b.position),
    );
}

export class YoutubeLibrary {
    private closed = false;
    private verifying = 0;
    private readonly pending = new Set<{ owner: string }>();
    private readonly plans = new Map<
        string,
        {
            owner: string;
            url: string;
            expires: number;
            plan: YoutubePlan;
            review?: YoutubePreviewReview;
        }
    >();
    constructor(
        private readonly read: (
            url: string,
            mode: YoutubeMode,
            signal: AbortSignal,
            limit: number,
        ) => Promise<YoutubePlan>,
        private readonly now: () => number = Date.now,
        private readonly check?: CheckYoutubePreviewTrack,
    ) {}
    private expire() {
        for (const [key, entry] of this.plans) {
            if (entry.expires <= this.now()) {
                this.plans.delete(key);
            }
        }
    }
    revokeGuild(guildId: string) {
        this.discard((owner) => owner.endsWith(`:${guildId}`));
    }
    revoke(sessionKey: string) {
        this.discard((owner) => owner.startsWith(`${sessionKey}:`));
    }
    private discard(matches: (owner: string) => boolean) {
        for (const request of this.pending) {
            if (matches(request.owner)) {
                this.pending.delete(request);
            }
        }

        for (const [key, entry] of this.plans) {
            if (matches(entry.owner)) {
                this.plans.delete(key);
            }
        }
    }
    close() {
        this.closed = true;
        this.pending.clear();
        this.plans.clear();
    }
    async preview(
        owner: string,
        url: string,
        mode: YoutubeMode,
        signal: AbortSignal,
        limit: number,
        assertCurrent: () => void = () => {},
    ): Promise<PlaylistPreview> {
        if (this.closed) {
            throw new YoutubeProbeFailure("SOURCE_UNAVAILABLE");
        }

        assertCurrent();
        this.expire();
        const owned = [...this.plans].filter(
            ([, entry]) => entry.owner === owner,
        );

        if (this.plans.size >= 64 && owned.length < 4) {
            throw new YoutubeProbeFailure("SOURCE_BUSY");
        }

        const request = { owner };

        this.pending.add(request);
        let plan: YoutubePlan;
        let currentRequest: boolean;

        try {
            plan = await this.read(url, mode, signal, limit);
        } finally {
            currentRequest = this.pending.delete(request);
        }

        signal.throwIfAborted();
        assertCurrent();

        if (this.closed || !currentRequest) {
            throw new YoutubeProbeFailure("SOURCE_UNAVAILABLE");
        }

        this.expire();
        const current = [...this.plans].filter(
            ([, entry]) => entry.owner === owner,
        );

        if (this.plans.size >= 64 && current.length < 4) {
            throw new YoutubeProbeFailure("SOURCE_BUSY");
        }

        for (const [key] of current.slice(0, Math.max(0, current.length - 3))) {
            this.plans.delete(key);
        }

        const previewId = randomUUID();
        const review =
            this.check && mode !== "track"
                ? new YoutubePreviewReview(plan, this.check)
                : undefined;
        const visible = review?.snapshot() ?? plan;
        const preview = Object.freeze({
            ...visible.preview,
            previewId,
            ...(review ? { verification: review.progress() } : {}),
        });

        this.plans.set(previewId, {
            owner,
            url,
            expires: this.now() + 600_000,
            plan: { preview, tracks: visible.tracks },
            ...(review ? { review } : {}),
        });

        return preview;
    }
    async verify(
        owner: string,
        url: string,
        previewId: string,
        signal: AbortSignal,
        assertCurrent: () => void,
    ): Promise<PlaylistPreview> {
        this.expire();
        const entry = this.plans.get(previewId);

        if (!entry) {
            throw new YoutubeProbeFailure("SOURCE_PREVIEW_EXPIRED");
        }

        if (entry.owner !== owner || entry.url !== url) {
            throw new YoutubeProbeFailure("SOURCE_PREVIEW_MISMATCH");
        }

        if (!entry.review || entry.plan.preview.verification?.complete) {
            return entry.plan.preview;
        }

        if (this.verifying >= 2) {
            throw new YoutubeProbeFailure("SOURCE_BUSY");
        }

        this.verifying++;

        try {
            await entry.review.step(signal, assertCurrent);
            signal.throwIfAborted();
            assertCurrent();

            if (this.closed || this.plans.get(previewId) !== entry) {
                throw new YoutubeProbeFailure("SOURCE_PREVIEW_EXPIRED");
            }

            entry.expires = this.now() + 600_000;

            const result = entry.review.snapshot();

            entry.plan = {
                tracks: result.tracks,
                preview: Object.freeze({ ...result.preview, previewId }),
            };

            return {
                ...entry.plan.preview,
                verification: entry.review.progress(),
            };
        } finally {
            this.verifying--;
        }
    }
    select(
        owner: string,
        url: string,
        previewId: string,
        items: readonly YoutubeSelection[],
    ) {
        this.expire();
        const entry = this.plans.get(previewId);

        if (entry && (entry.owner !== owner || entry.url !== url)) {
            throw new YoutubeProbeFailure("SOURCE_PREVIEW_MISMATCH");
        }

        const selection = parseYoutubeSelection(items);

        if (
            entry &&
            selection.some((selected) =>
                entry.plan.preview.items.some(
                    (item) =>
                        item.position === selected.position &&
                        item.status === "pending",
                ),
            )
        ) {
            throw new YoutubeProbeFailure("SOURCE_PREVIEW_PENDING");
        }

        if (
            entry &&
            selection.some(
                (selected) =>
                    !entry.plan.preview.items.some(
                        (item) =>
                            item.status === "admitted" &&
                            item.position === selected.position &&
                            item.videoId === selected.videoId &&
                            item.trackReference === selected.trackReference,
                    ),
            )
        ) {
            throw new YoutubeProbeFailure("PLAYLIST_CHANGED");
        }

        const references = Object.freeze(
            selection.map((item) => item.trackReference),
        );
        const admittedTracks: readonly SessionTrack[] = Object.freeze(
            entry?.plan.tracks.filter((track) =>
                references.includes(track.trackReference),
            ) ?? [],
        );

        return {
            expired: !entry,
            batchKey: createHash("sha256")
                .update(JSON.stringify([previewId, selection]))
                .digest("hex"),
            trackReferences: references,
            admittedTracks,
        };
    }
}
