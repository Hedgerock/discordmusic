import { BackendMetrics } from "@discordmusic/adapters/diagnostics/backend-metrics.js";
import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";

const levels = Object.freeze({
    "backend.starting": "info",
    "backend.ready": "info",
    "backend.stopping": "info",
    "backend.stopped": "info",
    "backend.cleanup_failed": "error",
    "settings.cleanup_failed": "error",
    "startup.configuration_failed": "error",
    "startup.settings_failed": "error",
    "startup.ffmpeg_failed": "error",
    "startup.youtube_failed": "error",
    "startup.youtube_timeout": "error",
    "startup.discord_failed": "error",
    "startup.http_failed": "error",
    "startup.failed": "error",
    "discord.disconnected": "warn",
    "discord.recovered": "info",
    "discord.invalidated": "error",
    "source.skipped": "warn",
    "source.failed": "error",
    "playback.failed": "error",
    "cleanup.player_failed": "error",
    "cleanup.source_failed": "error",
    "cleanup.decoder_failed": "error",
    "cleanup.voice_failed": "error",
    "cleanup.publication_failed": "error",
    "cleanup.attribution_failed": "error",
    "cleanup.attribution_denied": "error",
    "cleanup.attribution_timeout": "error",
    "session.cleaned": "info",
    "session.cleanup_failed": "error",
    "session.cleanup_recovered": "info",
} as const);

export type BackendEvent = keyof typeof levels;

export interface LogStorage {
    append(timestamp: string, line: string): Promise<void>;
    prune(timestamp: string): Promise<void>;
}

export function startupFailure(phase?: string, cause?: unknown): BackendEvent {
    if (phase?.startsWith("configuration:")) {
        return "startup.configuration_failed";
    }

    switch (phase) {
        case "guild settings read":
        case "guild settings save":
        case "guild text channel verification":
            return "startup.settings_failed";
        case "FFmpeg verification":
            return "startup.ffmpeg_failed";
        case "YouTube verification":
            return cause instanceof MusicPilotFailure &&
                cause.phase === "YouTube verification (timeout)"
                ? "startup.youtube_timeout"
                : "startup.youtube_failed";
        case "Discord connection":
            return "startup.discord_failed";
        case "HTTP startup":
            return "startup.http_failed";
        default:
            return "startup.failed";
    }
}

// This stream accepts only fixed event names. Diagnostic traces have a
// different audience and must never be copied to this file.
export class BackendLog {
    readonly metrics = new BackendMetrics();
    private tail = Promise.resolve();
    private readonly timer: NodeJS.Timeout;
    private pending = 0;
    private closed = false;
    private connection: "ready" | "lost" | "invalid" = "ready";
    private warned = false;

    constructor(
        private readonly storage: LogStorage,
        private readonly warn: () => void = () =>
            console.warn(
                "Backend log incomplete. Check local log storage and load.",
            ),
    ) {
        const prune = () =>
            this.enqueue(() => storage.prune(new Date().toISOString()));

        prune();
        this.timer = setInterval(prune, 60 * 60 * 1000).unref();
    }

    emit(event: BackendEvent) {
        if (
            this.closed ||
            typeof event !== "string" ||
            !Object.hasOwn(levels, event)
        ) {
            return;
        }

        this.metrics.observe(event);
        const timestamp = new Date().toISOString();

        this.enqueue(() => {
            const line = JSON.stringify({
                schema: 1,
                timestamp,
                level: levels[event],
                event,
            });

            return this.storage.append(timestamp, line + "\n");
        });
    }

    gateway(ready: boolean, invalidated: boolean) {
        const next = invalidated ? "invalid" : ready ? "ready" : "lost";

        if (next === this.connection || this.connection === "invalid") {
            return;
        }

        this.connection = next;
        this.emit(
            next === "invalid"
                ? "discord.invalidated"
                : next === "ready"
                  ? "discord.recovered"
                  : "discord.disconnected",
        );
    }

    sessionEnded(cleanupComplete: boolean | null, code?: string) {
        if (
            code === "SOURCE_UNAVAILABLE" ||
            code === "SOURCE_AUTH_REQUIRED" ||
            code === "NO_PLAYABLE_TRACKS"
        ) {
            this.emit("source.failed");
        } else if (code && code !== "CLEANUP_INCOMPLETE") {
            this.emit("playback.failed");
        }

        this.emit(
            cleanupComplete ? "session.cleaned" : "session.cleanup_failed",
        );
    }

    private warnOnce() {
        if (this.warned) {
            return;
        }

        this.warned = true;

        try {
            this.warn();
        } catch {
            // A failed output stream cannot interrupt playback.
        }
    }

    private enqueue(job: () => Promise<void>) {
        if (this.closed) {
            return;
        }

        if (this.pending >= 256) {
            this.warnOnce();

            return;
        }

        this.pending++;
        this.tail = this.tail
            .then(job)
            .catch(() => this.warnOnce())
            .finally(() => {
                this.pending--;
            });
    }

    close() {
        this.closed = true;
        clearInterval(this.timer);

        return this.tail;
    }
}
