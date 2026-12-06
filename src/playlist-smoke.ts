import { PlaylistProbeFailure } from "@discordmusic/adapters/catalog/probe-http.js";
import { BackendFailure } from "@discordmusic/app/backend-failure.js";
import { readBackendConfig, readId } from "@discordmusic/app/backend-config.js";
import { readPlaylistSourceConfig } from "@discordmusic/app/playlist-source-config.js";

const cancellation = new AbortController();
const stop = () => cancellation.abort();

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
let deadline: ReturnType<typeof setTimeout> | undefined;
let forcedExit: ReturnType<typeof setTimeout> | undefined;

try {
    readBackendConfig(process.env);
    readId(process.env.DISCORD_TEST_USER_ID, "DISCORD_TEST_USER_ID");
    readId(process.env.DISCORD_VOICE_CHANNEL_ID, "DISCORD_VOICE_CHANNEL_ID");
    readPlaylistSourceConfig(process.env, process.argv.slice(2));
    deadline = setTimeout(() => {
        console.error("Playlist smoke exceeded the 600 second process limit.");
        process.exitCode = 1;
        cancellation.abort();
        forcedExit = setTimeout(() => process.exit(1), 15_000);
        forcedExit.unref();
    }, 600_000);
    deadline.unref();
    const { runPlaylistSmoke } =
        await import("@discordmusic/app/run-playlist-smoke.js");

    await runPlaylistSmoke(
        process.env,
        process.argv.slice(2),
        cancellation.signal,
    );
    console.info(
        "Playlist smoke completed in one voice connection. Confirm full admitted-track audibility and attribution cleanup.",
    );
} catch (cause: unknown) {
    console.error(
        cause instanceof BackendFailure || cause instanceof PlaylistProbeFailure
            ? cause.message
            : "Playlist audio smoke failed.",
    );
    process.exitCode = 1;
} finally {
    clearTimeout(deadline);
    clearTimeout(forcedExit);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
}
