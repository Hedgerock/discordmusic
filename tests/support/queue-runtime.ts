import { SessionStop } from "@discordmusic/adapters/session/playback-sessions.js";
import type {
    SessionPlayerControl,
    SessionRunner,
} from "@discordmusic/adapters/session/playback-sessions.js";
import type { QueueRuntime } from "@discordmusic/adapters/session/queue-sessions.js";
import type { PlaybackQueue } from "@discordmusic/core/model/playback-queue.js";
import type { QueueSnapshot } from "@discordmusic/core/model/playback-queue.js";

class Skip extends Error {}
export function queueRuntimeFromRunner(
    queue: PlaybackQueue,
    signal: AbortSignal,
    changed: () => void,
    run: SessionRunner,
    resetPosition: () => void = () => {},
    waitForUpcoming?: (signal: AbortSignal) => Promise<void>,
): QueueRuntime {
    let child: AbortController | undefined;
    let itemId: string | undefined;
    let control: SessionPlayerControl | undefined;
    const runtime: QueueRuntime = {
        position: () => ({ itemId, positionMs: control?.positionMs() ?? 0 }),
        setPaused: (request) => {
            const id = request.currentItemId ?? queue.snapshot().currentItemId;
            const denied = queue.pauseCheck(
                id,
                request.expectedControlVersion,
                request.paused,
            );

            if (denied) {
                return denied;
            }

            queue.position(id, control?.positionMs() ?? 0);

            if (!(request.paused ? control?.pause() : control?.resume())) {
                return { status: "rejected", code: "PLAYBACK_NOT_READY" };
            }

            return queue.setPaused(
                id,
                request.expectedControlVersion,
                request.paused,
            );
        },
        transition: (action, request, first, returned, selected) => {
            if (itemId) {
                queue.position(itemId, control?.positionMs() ?? 0);
            }

            const result =
                action === "next"
                    ? queue.next(request)
                    : action === "activate"
                      ? queue.activate(
                            { ...request, itemId: selected ?? "" },
                            first,
                        )
                      : queue.previous(request, first, returned);

            if (result.status === "applied") {
                child?.abort(new Skip());
            }

            return result;
        },
        requestQueue: async (input) => {
            let first = true;

            while (
                ["starting", "transitioning"].includes(queue.snapshot().state)
            ) {
                if (signal.aborted) {
                    break;
                }

                if (!first) {
                    resetPosition();
                }

                first = false;
                itemId = queue.snapshot().currentItemId;
                const current = itemId;

                child = new AbortController();
                const cancel = () => child?.abort(signal.reason);

                signal.addEventListener("abort", cancel, { once: true });
                const outcome = await run(
                    {
                        ...input,
                        trackReference: queue.snapshot().track.trackReference,
                        requestId:
                            "requestId" in input
                                ? String(input.requestId)
                                : current,
                    },
                    child.signal,
                    (state) => {
                        if (state === "playing") {
                            if (queue.snapshot().pauseRequested) {
                                queue.prepared(current);
                            } else {
                                queue.playing(current);
                            }
                        } else if (queue.snapshot().currentItemId === current) {
                            queue.stopping(false);
                        }

                        changed();
                    },
                    (value) => {
                        control = value;
                    },
                );

                signal.removeEventListener("abort", cancel);

                if (
                    child.signal.reason instanceof Skip &&
                    outcome.cleanupComplete
                ) {
                    continue;
                }

                if (outcome.outcome === "completed") {
                    if (
                        queue.snapshot().state === "starting" ||
                        queue.snapshot().state === "transitioning"
                    ) {
                        queue.playing(current);
                    }

                    if (
                        outcome.cleanupComplete &&
                        !queue.snapshot().upcoming.length &&
                        waitForUpcoming
                    ) {
                        try {
                            await waitForUpcoming(signal);
                        } catch (cause: unknown) {
                            if (signal.aborted) {
                                break;
                            }

                            throw cause;
                        }
                    }

                    queue.complete(current);
                    changed();

                    if (outcome.cleanupComplete) {
                        continue;
                    }
                }

                queue.stopping(outcome.outcome === "stopped");
                queue.finish(
                    outcome.outcome === "failed" ? "failed" : "stopped",
                    outcome.cleanupComplete,
                    outcome.error ?? null,
                );
                changed();

                return queue.snapshot();
            }

            if (signal.aborted) {
                queue.stopping(signal.reason instanceof SessionStop);
                queue.finish(
                    signal.reason instanceof SessionStop ? "stopped" : "failed",
                    true,
                    signal.reason instanceof SessionStop
                        ? null
                        : {
                              code: "DISCORD_UNAVAILABLE",
                              message: "Discord unavailable.",
                          },
                );
            } else {
                queue.finish("completed", true);
            }

            changed();

            return queue.snapshot() as QueueSnapshot;
        },
    };

    return runtime;
}
