import type { BrowserPlayback } from "@discordmusic/web/api/playback";

export const hasActiveQueue = (playback: BrowserPlayback | null): boolean =>
    Boolean(
        playback?.sessionId &&
        ["starting", "transitioning", "playing", "paused", "waiting"].includes(
            playback.state,
        ),
    );
