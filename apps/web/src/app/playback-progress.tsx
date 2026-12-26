import { useSyncExternalStore } from "react";

import type { PlaybackClock } from "@discordmusic/web/lib/playback-clock";
import { formatPlaybackTime } from "@discordmusic/web/lib/playback";
import type { BrowserTrack } from "@discordmusic/web/lib/playback";

export default function PlaybackProgress({
    clock,
    selected,
    confirmed,
    playing,
}: {
    readonly clock: PlaybackClock;
    readonly selected: BrowserTrack | null;
    readonly confirmed: boolean;
    readonly playing: boolean;
}) {
    const position = useSyncExternalStore(
        clock.subscribe,
        clock.read,
        clock.read,
    );

    const duration = (selected?.durationSeconds ?? 0) * 1000;
    const elapsed = formatPlaybackTime(position);
    const total = formatPlaybackTime(duration);

    return (
        <div className="playback-progress-slot">
            {selected && (
                <div
                    className="playback-progress"
                    data-moving={confirmed && playing}
                >
                    <progress
                        aria-label="Позиция воспроизведения"
                        aria-valuetext={elapsed + " из " + total}
                        value={position}
                        max={duration}
                    />
                    <p className="playback-time">
                        <span data-testid="playback-position">{elapsed}</span>
                        <span>{total}</span>
                    </p>
                    {!confirmed && (
                        <p className="clock-note">Позиция не подтверждена</p>
                    )}
                </div>
            )}
        </div>
    );
}
