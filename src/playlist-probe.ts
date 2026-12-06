import { PlaylistProbeFailure } from "@discordmusic/adapters/catalog/probe-http.js";
import { runPlaylistProbe } from "@discordmusic/app/run-playlist-probe.js";

const controller = new AbortController();
const stop = () => controller.abort();

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
const deadline = setTimeout(stop, 60_000);

try {
    const result = await runPlaylistProbe(
        process.env,
        process.argv.slice(2),
        controller.signal,
    );

    console.info(JSON.stringify(result, null, 2));

    if (result.items.some((item) => item.status === "source_error")) {
        process.exitCode = 1;
    }
} catch (cause: unknown) {
    console.error(
        cause instanceof PlaylistProbeFailure
            ? cause.message
            : "Playlist probe failed: CANCELLED_OR_UNEXPECTED_FAILURE.",
    );
    process.exitCode = 1;
} finally {
    clearTimeout(deadline);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
}
