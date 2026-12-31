import { useEffect, useState } from "react";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { playerMessages } from "@discordmusic/web/i18n/player-messages";
import type { PlaybackConnection } from "@discordmusic/web/features/player/hooks/use-playback-connection";
import {
    formatPlaybackTime,
    playbackError,
} from "@discordmusic/web/api/playback";
import type { BrowserPlayback } from "@discordmusic/web/api/playback";

function WaitingClock({ deadline }: { readonly deadline: number }) {
    const [seconds, setSeconds] = useState(() =>
        Math.max(0, Math.ceil((deadline - Date.now()) / 1000)),
    );

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const tick = () => {
            const left = deadline - Date.now();

            setSeconds(Math.max(0, Math.ceil(left / 1000)));

            if (left > 0) {
                timer = setTimeout(tick, left % 1000 || 1000);
            }
        };

        tick();

        return () => clearTimeout(timer);
    }, [deadline]);

    return (
        <span role="timer" aria-live="off">
            {formatPlaybackTime(seconds * 1000)}
        </span>
    );
}

export default function PlaybackStatus({
    snapshot,
    connection,
    roomHint,
}: {
    readonly snapshot: BrowserPlayback | null;
    readonly connection: PlaybackConnection;
    readonly roomHint: string;
}) {
    const { locale } = useLocale();

    const t = playerMessages[locale];
    const confirmed = connection === "live";

    return (
        <div
            className={`playback-status${confirmed && ["playing", "paused", "completed", "stopped", "idle"].includes(snapshot?.state ?? "") ? " playback-status-compact" : ""}`}
            role="status"
            aria-live="polite"
            data-playback-state={snapshot?.state ?? "unknown"}
        >
            {connection !== "denied" && (
                <p>
                    {connection === "loading"
                        ? t.loading
                        : connection === "offline"
                          ? t.offline
                          : snapshot
                            ? roomHint || t.states[snapshot.state]
                            : t.sync}
                    {confirmed && snapshot?.waitingUntil !== undefined && (
                        <>
                            {" "}
                            · <WaitingClock deadline={snapshot.waitingUntil} />
                        </>
                    )}
                </p>
            )}
            {snapshot?.error &&
                snapshot.error.code !== "CLEANUP_INCOMPLETE" && (
                    <p>{playbackError(snapshot.error.code, locale)}</p>
                )}
            {confirmed &&
                !roomHint &&
                snapshot?.cleanupComplete === true &&
                snapshot.error?.code === "CLEANUP_INCOMPLETE" && (
                    <p>{t.recovered}</p>
                )}
            {snapshot?.cleanupComplete === false && <p>{t.cleanup}</p>}
        </div>
    );
}
