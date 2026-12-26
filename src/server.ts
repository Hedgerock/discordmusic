import {
    BackendLog,
    startupFailure,
} from "@discordmusic/adapters/diagnostics/backend-log.js";
import { BackendLogFiles } from "@discordmusic/adapters/diagnostics/backend-log-files.js";
import { startMetricsReporter } from "@discordmusic/adapters/diagnostics/metrics-reporter.js";
import { BackendFailure } from "@discordmusic/app/backend-failure.js";
import { readPersistentConfig } from "@discordmusic/app/persistent-config.js";

const files = new BackendLogFiles("logs/backend");
const log = new BackendLog(files);
const closeMetrics = startMetricsReporter(log.metrics, (snapshot) =>
    files.writeMetrics(snapshot),
);
const shutdown = new AbortController();
let deadline: NodeJS.Timeout | undefined;
const armDeadline = () => {
    deadline ??= setTimeout(() => {
        console.error("Music backend exceeded the shutdown limit.");
        process.exit(1);
    }, 55_000).unref();
};
const stop = () => {
    armDeadline();
    shutdown.abort();
};

process.once("SIGINT", stop);
process.once("SIGTERM", stop);

try {
    log.emit("backend.starting");
    const { config, settings } = readPersistentConfig(process.env);
    const { startMusicBackend } =
        await import("@discordmusic/app/start-music-backend.js");
    const backend = await startMusicBackend(config, {
        settings,
        log,
        signal: shutdown.signal,
    });

    console.info(
        `Music backend listening on http://127.0.0.1:${backend.address.port}.`,
    );

    if (!shutdown.signal.aborted) {
        await new Promise<void>((resolve) =>
            shutdown.signal.addEventListener("abort", () => resolve(), {
                once: true,
            }),
        );
    }

    if (!(await backend.close())) {
        throw new BackendFailure("shutdown");
    }

    console.info("Music backend stopped.");
} catch (cause: unknown) {
    armDeadline();
    const failure = cause instanceof BackendFailure ? cause : undefined;

    if (failure?.phase !== "shutdown") {
        log.emit(startupFailure(failure?.phase, failure?.cause));
    }

    console.error(failure?.message ?? "Music backend failed.");
    process.exitCode = 1;
} finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await Promise.all([log.close(), closeMetrics()]);

    if (!process.exitCode) {
        clearTimeout(deadline);
    }
}
