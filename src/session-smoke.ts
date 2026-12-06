import { BackendFailure } from "@discordmusic/app/backend-failure.js";
import { readBackendConfig, readId } from "@discordmusic/app/backend-config.js";

const cancellation = new AbortController();
const stop = () => cancellation.abort();

process.once("SIGINT", stop);
process.once("SIGTERM", stop);

try {
    // Configuration fails before importing the SDK or connecting to Discord.
    readBackendConfig(process.env);
    readId(process.env.DISCORD_TEST_USER_ID, "DISCORD_TEST_USER_ID");
    readId(process.env.DISCORD_VOICE_CHANNEL_ID, "DISCORD_VOICE_CHANNEL_ID");
    setTimeout(() => {
        console.error("Session smoke exceeded the 600 second process limit.");
        process.exit(1);
    }, 600_000).unref();
    const { runSessionSmoke } =
        await import("@discordmusic/app/run-session-smoke.js");

    await runSessionSmoke(process.env, cancellation.signal);
    console.info(
        "Session smoke completed. Confirm full-track audibility, second-session stop and attribution cleanup.",
    );
} catch (cause: unknown) {
    console.error(
        cause instanceof BackendFailure
            ? cause.message
            : "Session smoke failed.",
    );
    process.exitCode = 1;
} finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
}
