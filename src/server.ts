import { BackendFailure } from "@discordmusic/app/backend-failure.js";
import { readBackendConfig } from "@discordmusic/app/backend-config.js";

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
    const config = readBackendConfig(process.env);
    const { startMusicBackend } =
        await import("@discordmusic/app/start-music-backend.js");
    const backend = await startMusicBackend(config, {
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

    clearTimeout(deadline);
    console.info("Music backend stopped.");
} catch (cause: unknown) {
    armDeadline();
    console.error(
        cause instanceof BackendFailure
            ? cause.message
            : "Music backend failed.",
    );
    process.exitCode = 1;
} finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
}
