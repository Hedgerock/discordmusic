import { useSyncExternalStore } from "react";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { playerMessages } from "@discordmusic/web/i18n/player-messages";
import type { PlaybackClock } from "@discordmusic/web/features/player/playback-clock";
import { formatPlaybackTime } from "@discordmusic/web/api/playback";
import type { BrowserTrack } from "@discordmusic/web/api/playback";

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
    const { locale } = useLocale();

    const position = useSyncExternalStore(
        clock.subscribe,
        clock.read,
        clock.read,
    );

    const t = playerMessages[locale];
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
                        aria-label={t.position}
                        aria-valuetext={elapsed + t.of + total}
                        value={position}
                        max={duration}
                    />
                    <p className="playback-time">
                        <span data-testid="playback-position">{elapsed}</span>
                        <span>{total}</span>
                    </p>
                    {!confirmed && (
                        <p className="clock-note">{t.unconfirmed}</p>
                    )}
                </div>
            )}
        </div>
    );
}
