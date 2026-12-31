import { applyPosition, newerPlayback } from "@discordmusic/web/api/playback";
import type { BrowserPlayback } from "@discordmusic/web/api/playback";

/** One clock per mounted player. Only the time display subscribes to ticks. */
function createPlaybackClock() {
    let positionMs = 0;
    const listeners = new Set<() => void>();

    return {
        read: () => positionMs,
        subscribe(listener: () => void) {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        publish(value: number) {
            if (value === positionMs) {
                return;
            }

            positionMs = value;

            for (const notify of listeners) {
                notify();
            }
        },
    };
}

export type PlaybackClock = ReturnType<typeof createPlaybackTimeline>["clock"];

/** Commands see the latest valid frame. React receives only structural changes. */
export function createPlaybackTimeline(
    onSnapshot: (next: BrowserPlayback) => void,
) {
    const clock = createPlaybackClock();
    let current: BrowserPlayback | null = null;

    function reset(next: BrowserPlayback) {
        current = next;
        clock.publish(next.positionMs);
        onSnapshot(next);
    }

    function acceptSnapshot(incoming: BrowserPlayback) {
        const next = newerPlayback(current, incoming) ?? incoming;

        if (current !== next) {
            reset(next);
        }

        return next;
    }

    function acceptPosition(value: unknown) {
        const next = applyPosition(current, value);

        if (next && next !== current) {
            current = next;
            clock.publish(next.positionMs);
        }
    }

    return {
        get current() {
            return current;
        },
        clear() {
            current = null;
            clock.publish(0);
        },
        resume(incoming: BrowserPlayback) {
            if (!current || current.runtimeId !== incoming.runtimeId) {
                reset(incoming);

                return incoming;
            }

            // The same revision can have advanced while the tab was offline.
            if (
                incoming.state === "playing" &&
                incoming.revision === current.revision
            ) {
                acceptPosition(incoming);
            }

            return acceptSnapshot(incoming);
        },
        clock: { read: clock.read, subscribe: clock.subscribe },
        reset,
        acceptSnapshot,
        acceptPosition,
    };
}
