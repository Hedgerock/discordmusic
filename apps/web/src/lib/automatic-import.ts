import type { BrowserPlaylistPreview } from "@discordmusic/web/lib/playlist-preview.js";
import type { BrowserPlayback } from "@discordmusic/web/lib/playback.js";

export const hasActiveQueue = (playback: BrowserPlayback | null): boolean =>
    Boolean(
        playback?.sessionId &&
        ["starting", "transitioning", "playing", "paused", "waiting"].includes(
            playback.state,
        ),
    );

export function sameImportContext(
    previous: BrowserPlayback | null,
    current: BrowserPlayback | null,
): boolean {
    return Boolean(
        previous &&
        current &&
        previous.runtimeId === current.runtimeId &&
        previous.sessionId === current.sessionId &&
        hasActiveQueue(previous) === hasActiveQueue(current),
    );
}

export function automaticImport(
    preview: BrowserPlaylistPreview,
    playback: BrowserPlayback,
    upcomingQueueLimit: number,
) {
    const available = preview.items.filter(
        (item) => item.status === "admitted",
    );
    const capacity = hasActiveQueue(playback)
        ? Math.max(0, upcomingQueueLimit - playback.upcoming.length)
        : upcomingQueueLimit + 1;

    return {
        selected: available.slice(0, capacity).map((item) => item.position),
        excluded: available.slice(capacity),
    };
}
