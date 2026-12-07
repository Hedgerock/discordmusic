import { YoutubeProbeFailure } from "@discordmusic/adapters/youtube/probe-input.js";
import { runYoutubeSourceProbe } from "@discordmusic/app/run-youtube-source-probe.js";

const controller = new AbortController();
const stop = () => controller.abort();

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
const deadline = setTimeout(stop, 120_000);

try {
    const result = await runYoutubeSourceProbe(
        process.env,
        process.argv.slice(2),
        controller.signal,
        (phase) => console.info(`YouTube source probe: ${phase}.`),
    );

    console.info(JSON.stringify(result, null, 2));
} catch (error) {
    const code =
        error instanceof YoutubeProbeFailure
            ? error.code
            : "SOURCE_PROBE_FAILED";

    console.error(`YouTube source probe failed: ${code}.`);
    process.exitCode = 1;
} finally {
    clearTimeout(deadline);
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
}
