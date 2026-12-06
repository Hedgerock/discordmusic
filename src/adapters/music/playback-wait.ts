import { AudioPlayerStatus } from "@discordjs/voice";
import type { AudioPlayer, AudioPlayerState } from "@discordjs/voice";

import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";

export const maximumPauseMs = 10 * 60_000;

export function waitForPlaybackEnd(
    player: AudioPlayer,
    signal: AbortSignal,
    activeBudgetMs: number,
    pauseBudgetMs: number | null = maximumPauseMs,
): Promise<void> {
    return new Promise((resolve, reject) => {
        let remaining = activeBudgetMs;
        let previous = performance.now();
        let paused = player.state.status === AudioPlayerStatus.Paused;
        let finished = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const clean = () => {
            clearTimeout(timer);
            player.off("stateChange", changed);
            signal.removeEventListener("abort", aborted);
        };
        const finish = (cause?: unknown) => {
            if (finished) {
                return;
            }

            finished = true;
            clean();

            if (cause === undefined) {
                resolve();
            } else {
                reject(cause);
            }
        };
        const schedule = () => {
            clearTimeout(timer);

            if (paused && pauseBudgetMs === null) {
                return;
            }

            timer = setTimeout(
                () =>
                    finish(
                        new MusicPilotFailure(
                            paused
                                ? "pause (timeout)"
                                : "audio finish (timeout)",
                        ),
                    ),
                paused ? pauseBudgetMs! : Math.max(0, remaining),
            );
        };
        const changed = (
            _previous: AudioPlayerState,
            next: AudioPlayerState,
        ) => {
            const now = performance.now();

            if (!paused) {
                remaining -= Math.max(0, now - previous);
            }

            previous = now;

            if (next.status === AudioPlayerStatus.Idle) {
                finish();

                return;
            }

            const nextPaused = next.status === AudioPlayerStatus.Paused;

            // Buffering and automatic pauses still consume the active failure budget.
            if (nextPaused !== paused) {
                paused = nextPaused;
                schedule();
            }
        };
        const aborted = () =>
            finish(
                signal.reason ?? new MusicPilotFailure("playback cancelled"),
            );

        if (signal.aborted) {
            aborted();

            return;
        }

        if (player.state.status === AudioPlayerStatus.Idle) {
            finish();

            return;
        }

        player.on("stateChange", changed);
        signal.addEventListener("abort", aborted, { once: true });
        schedule();
    });
}
