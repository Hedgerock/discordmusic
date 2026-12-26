import { useEffect, useState } from "react";

import type { PlaybackConnection } from "@discordmusic/web/hooks/use-playback-connection";
import {
    formatPlaybackTime,
    playbackError,
} from "@discordmusic/web/lib/playback";
import type {
    BrowserPlayback,
    PlaybackState,
} from "@discordmusic/web/lib/playback";

const labels: Record<PlaybackState, string> = {
    idle: "Музыка пока не играет",
    starting: "Готовим трек к воспроизведению…",
    playing: "Трек воспроизводится",
    paused: "Воспроизведение на паузе",
    transitioning: "Готовим следующий трек…",
    waiting: "Ожидание следующего трека",
    stopping: "Останавливаем и освобождаем ресурсы…",
    completed: "Трек завершён",
    stopped: "Воспроизведение остановлено",
    failed: "Сеанс завершился с ошибкой",
};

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
    const confirmed = connection === "live";

    return (
        <div
            className={`playback-status${confirmed && ["playing", "paused", "completed", "stopped", "idle"].includes(snapshot?.state ?? "") ? " playback-status-compact" : ""}`}
            role="status"
            aria-live="polite"
            data-playback-state={snapshot?.state ?? "unknown"}
        >
            <p>
                {connection === "loading"
                    ? "Проверяем состояние воспроизведения…"
                    : connection === "offline"
                      ? "Связь потеряна. Состояние не подтверждено; музыка на сервере может продолжаться."
                      : snapshot
                        ? roomHint || labels[snapshot.state]
                        : "Получаем состояние…"}
                {confirmed && snapshot?.waitingUntil !== undefined && (
                    <>
                        {" "}
                        · <WaitingClock deadline={snapshot.waitingUntil} />
                    </>
                )}
            </p>
            {snapshot?.error && <p>{playbackError(snapshot.error.code)}</p>}
            {snapshot?.cleanupComplete === false && (
                <p>
                    Предыдущий сеанс не удалось завершить. Новый запуск временно
                    недоступен.
                </p>
            )}
        </div>
    );
}
