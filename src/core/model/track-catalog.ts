import type { SessionTrack } from "@discordmusic/core/model/playback-session.js";

export function trackCounts(viewCount: unknown, likeCount: unknown) {
    const valid = (value: unknown): value is number =>
        typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

    return {
        ...(valid(viewCount) ? { viewCount } : {}),
        ...(valid(likeCount) ? { likeCount } : {}),
    };
}

// Keep the first snapshot so a later import cannot change the playing track.
export function registerCatalogTrack(
    catalog: Map<string, SessionTrack>,
    track: SessionTrack,
): boolean {
    const previous = catalog.get(track.trackReference);

    if (!previous) {
        catalog.set(track.trackReference, track);

        return true;
    }

    return (
        previous.title === track.title &&
        previous.artist === track.artist &&
        previous.durationSeconds === track.durationSeconds &&
        previous.attribution === track.attribution &&
        previous.sourceChannelId === track.sourceChannelId
    );
}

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
                ...(track.trackReference.startsWith("youtube:")
                    ? trackCounts(track.viewCount, track.likeCount)
                    : {}),
                ...(typeof track.sourceChannelId === "string" &&
                /^[a-zA-Z0-9_-]{1,64}$/.test(track.sourceChannelId)
                    ? { sourceChannelId: track.sourceChannelId }
                    : {}),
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
