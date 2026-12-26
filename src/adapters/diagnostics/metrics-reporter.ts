import type {
    BackendMetrics,
    MetricsSnapshot,
} from "@discordmusic/adapters/diagnostics/backend-metrics.js";

// A slow disk can delay a report, but cannot build up a backlog of samples.
export function startMetricsReporter(
    metrics: BackendMetrics,
    save: (snapshot: MetricsSnapshot) => Promise<void>,
) {
    let warned = false;
    let pending: Promise<void> | undefined;
    let closing: Promise<void> | undefined;

    async function report() {
        try {
            await save(metrics.snapshot());
        } catch {
            if (!warned) {
                warned = true;

                try {
                    console.warn(
                        "Backend metrics incomplete. Check local log storage.",
                    );
                } catch {
                    // The warning stream may itself be unavailable.
                }
            }
        }
    }

    function tick() {
        pending ??= report().finally(() => {
            pending = undefined;
        });
    }

    tick();
    const timer = setInterval(tick, 5000).unref();

    return function close() {
        clearInterval(timer);
        closing ??= Promise.resolve(pending).then(report);

        return closing;
    };
}
