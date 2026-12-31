import type { BackendEvent } from "@discordmusic/adapters/diagnostics/backend-log.js";
import { YoutubeDataUsage } from "@discordmusic/adapters/diagnostics/youtube-data-usage.js";

type BackendState =
    | "starting"
    | "running"
    | "stopping"
    | "stopped"
    | "startup_failed"
    | "cleanup_failed";

type GatewayState = "connected" | "disconnected" | "invalidated";

// Only the current second and the preceding 59 buckets are retained.
class FailureWindow {
    private readonly buckets = new Map<number, number>();

    private expire(now: number) {
        for (const second of this.buckets.keys()) {
            if (second > now - 60) {
                break;
            }

            this.buckets.delete(second);
        }
    }

    record(second: number) {
        this.expire(second);
        this.buckets.set(second, (this.buckets.get(second) ?? 0) + 1);
    }

    count(second: number) {
        this.expire(second);

        return [...this.buckets.values()].reduce((sum, n) => sum + n, 0);
    }
}

export class BackendMetrics {
    private dataUsage?: YoutubeDataUsage;
    private backend: BackendState = "starting";
    private gateway: GatewayState = "connected";
    private disconnects = 0;
    private activeSessions = 0;
    private sessionCleanupFailures = 0;
    private skipped = 0;
    private sourceFailures = 0;
    private playbackFailures = 0;
    private readonly recent = new FailureWindow();
    private starts = 0;
    private totalMs = 0;
    private lastMs: number | null = null;
    private maxMs: number | null = null;

    constructor(private readonly now: () => number = () => performance.now()) {}

    enableYoutubeUsage(limit?: number) {
        this.dataUsage ??= new YoutubeDataUsage(limit);

        return this.dataUsage;
    }

    sessionStarted() {
        this.activeSessions++;
    }

    measureStart() {
        const started = this.now();
        let recorded = false;

        return () => {
            if (recorded) {
                return;
            }

            recorded = true;
            const elapsed = Math.round(this.now() - started);

            this.starts++;
            this.lastMs = elapsed;
            this.totalMs += elapsed;
            this.maxMs = Math.max(this.maxMs ?? 0, elapsed);
        };
    }

    observe(event: BackendEvent) {
        if (event.startsWith("startup.")) {
            this.backend = "startup_failed";

            return;
        }

        switch (event) {
            case "backend.ready":
                this.backend = "running";
                break;
            case "backend.stopping":
                this.backend = "stopping";
                break;
            case "backend.stopped":
                this.backend = "stopped";
                break;
            case "backend.cleanup_failed":
                this.backend = "cleanup_failed";
                break;
            case "discord.disconnected":
                this.gateway = "disconnected";
                this.disconnects++;
                break;
            case "discord.invalidated":
                this.gateway = "invalidated";
                break;
            case "discord.recovered":
                this.gateway = "connected";
                break;
            case "session.cleanup_failed":
            case "session.cleaned":
                this.activeSessions = Math.max(0, this.activeSessions - 1);

                if (event === "session.cleanup_failed") {
                    this.sessionCleanupFailures++;
                }

                break;
            case "source.skipped":
            case "source.failed":
            case "playback.failed":
                this.recordFailure(event);
                break;
        }
    }

    snapshot() {
        return {
            schema: 1,
            timestamp: new Date().toISOString(),
            ...(this.dataUsage
                ? { youtubeDataApi: this.dataUsage.snapshot() }
                : {}),
            backend: this.backend,
            discord: this.backend === "running" ? this.gateway : null,
            disconnects: this.disconnects,
            activeSessions: this.activeSessions,
            sessionCleanupFailures: this.sessionCleanupFailures,
            failures: {
                skipped: this.skipped,
                source: this.sourceFailures,
                playback: this.playbackFailures,
                last60s: this.recent.count(Math.floor(this.now() / 1000)),
            },
            startup: {
                count: this.starts,
                lastMs: this.lastMs,
                meanMs: this.starts
                    ? Math.round(this.totalMs / this.starts)
                    : null,
                maxMs: this.maxMs,
            },
        };
    }

    private recordFailure(
        event: "source.skipped" | "source.failed" | "playback.failed",
    ) {
        this.recent.record(Math.floor(this.now() / 1000));

        if (event === "source.skipped") {
            this.skipped++;
        } else if (event === "source.failed") {
            this.sourceFailures++;
        } else {
            this.playbackFailures++;
        }
    }
}

export type MetricsSnapshot = ReturnType<BackendMetrics["snapshot"]>;
