import type { SessionTrack } from "@discordmusic/core/model/playback-session.js";

export function copyTrackCatalog(
    value: unknown,
): readonly SessionTrack[] | undefined {
    if (!Array.isArray(value) || value.length > 171) {
        return;
    }

    const tracks: SessionTrack[] = [];

    for (const track of value) {
        if (
            !track ||
            typeof track !== "object" ||
            typeof track.trackReference !== "string" ||
            !track.trackReference.trim() ||
            track.trackReference.length > 128 ||
            !Number.isFinite(track.durationSeconds) ||
            track.durationSeconds <= 0 ||
            track.durationSeconds > 86_400 ||
            ![track.title, track.artist].every(
                (field) =>
                    typeof field === "string" &&
                    field.trim().length > 0 &&
                    field.length <= 256,
            ) ||
            typeof track.attribution !== "string" ||
            !track.attribution.length ||
            track.attribution.length > 4096
        ) {
            return;
        }

        tracks.push(
            Object.freeze({
                trackReference: track.trackReference,
                title: track.title,
                artist: track.artist,
                durationSeconds: track.durationSeconds,
                attribution: track.attribution,
            }),
        );
    }

    if (
        new Set(tracks.map((track) => track.trackReference)).size !==
        tracks.length
    ) {
        return;
    }

    return Object.freeze(tracks);
}
