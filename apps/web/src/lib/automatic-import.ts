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

export function importCapacity(
    playback: BrowserPlayback | null,
    limit: number,
) {
    return hasActiveQueue(playback)
        ? Math.max(0, limit - (playback?.upcoming.length ?? 0))
        : limit + 1;
}

export function canStartPlaylist(
    playback: BrowserPlayback | null,
    channelId: string,
) {
    return Boolean(
        playback &&
        channelId &&
        (playback.state === "idle" ||
            (["completed", "stopped", "failed"].includes(playback.state) &&
                playback.cleanupComplete === true)),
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
    const capacity = importCapacity(playback, upcomingQueueLimit);

    return {
        selected: available.slice(0, capacity).map((item) => item.position),
        excluded: available.slice(capacity),
    };
}

export function selectedPlaylistItems(
    selection: BrowserPlaylistPreview,
    positions: readonly number[],
) {
    const selected = new Set(positions);

    return selection.items.flatMap((item) =>
        selected.has(item.position) &&
        item.status === "admitted" &&
        item.videoId
            ? [
                  {
                      position: item.position,
                      videoId: item.videoId,
                      ...(selection.previewId
                          ? { trackReference: item.trackReference }
                          : {}),
                  },
              ]
            : [],
    );
}
