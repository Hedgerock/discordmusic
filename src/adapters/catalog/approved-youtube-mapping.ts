import {
    normalizeRecordingText,
    recordingDurationToleranceSeconds,
    recordingTitle,
} from "@discordmusic/core/model/recording-comparison.js";
import { approvedTrack } from "@discordmusic/adapters/audius/approved-track.js";
import type { YoutubeProbeItem } from "@discordmusic/adapters/catalog/youtube-playlist.js";

// Explicit reviewed binding, not a search result or an environment override.
export const approvedYoutubeMapping = Object.freeze({
    videoId: "jE0zl_cQnQY",
    trackReference: `audius:${approvedTrack.id}`,
});

export type PlaylistMappingCode =
    | "YOUTUBE_VIDEO_UNAVAILABLE"
    | "YOUTUBE_AUTH_REQUIRED"
    | "YOUTUBE_AGE_RESTRICTED"
    | "YOUTUBE_CHECK_FAILED"
    | "UNMAPPED_VIDEO"
    | "MAPPED_TITLE_CHANGED"
    | "MAPPED_DURATION_UNKNOWN"
    | "MAPPED_DURATION_CHANGED";

export type MappedPlaylistItem = {
    readonly position: number;
    readonly videoId: string | null;
    readonly title: string;
} & (
    | { readonly status: "admitted"; readonly trackReference: string }
    | { readonly status: "pending" }
    | { readonly status: "unavailable"; readonly code: PlaylistMappingCode }
);

export function mapApprovedYoutubeItem(
    item: YoutubeProbeItem,
): MappedPlaylistItem {
    const base = {
        position: item.position,
        videoId: item.videoId,
        title: item.title,
    };
    const unavailable = (code: PlaylistMappingCode): MappedPlaylistItem => ({
        ...base,
        status: "unavailable",
        code,
    });

    if (!item.available) {
        return unavailable("YOUTUBE_VIDEO_UNAVAILABLE");
    }

    if (item.videoId !== approvedYoutubeMapping.videoId) {
        return unavailable("UNMAPPED_VIDEO");
    }

    const title = recordingTitle(item.title, approvedTrack.artist);

    if (
        normalizeRecordingText(title) !==
        normalizeRecordingText(approvedTrack.title)
    ) {
        return unavailable("MAPPED_TITLE_CHANGED");
    }

    if (
        item.durationSeconds === null ||
        !Number.isFinite(item.durationSeconds) ||
        item.durationSeconds <= 0
    ) {
        return unavailable("MAPPED_DURATION_UNKNOWN");
    }

    if (
        Math.abs(item.durationSeconds - approvedTrack.duration) >
        recordingDurationToleranceSeconds
    ) {
        return unavailable("MAPPED_DURATION_CHANGED");
    }

    return {
        ...base,
        status: "admitted",
        trackReference: approvedYoutubeMapping.trackReference,
    };
}
