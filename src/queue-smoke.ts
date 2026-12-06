import { BackendFailure } from "@discordmusic/app/backend-failure.js";
import { readBackendConfig, readId } from "@discordmusic/app/backend-config.js";

const cancellation = new AbortController();
const stop = () => cancellation.abort();

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
let deadline: ReturnType<typeof setTimeout> | undefined;

try {
    readBackendConfig(process.env);
    readId(process.env.DISCORD_TEST_USER_ID, "DISCORD_TEST_USER_ID");
    readId(process.env.DISCORD_VOICE_CHANNEL_ID, "DISCORD_VOICE_CHANNEL_ID");
    deadline = setTimeout(() => {
        console.error("Queue smoke exceeded the 600 second process limit.");
        process.exit(1);
    }, 600_000);
    deadline.unref();
    const { runQueueSmoke } =
        await import("@discordmusic/app/run-queue-smoke.js");

    await runQueueSmoke(process.env, cancellation.signal);
    console.info(
        "Queue smoke completed in one voice connection. Confirm full first-track audibility, second-item stop and attribution cleanup.",
    );
} catch (cause: unknown) {
    console.error(
        cause instanceof BackendFailure ? cause.message : "Queue smoke failed.",
    );
    process.exitCode = 1;
} finally {
    clearTimeout(deadline);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
}
