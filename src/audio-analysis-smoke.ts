import {
    AudioAnalysisSmokeFailure,
    runAudioAnalysisSmoke,
} from "@discordmusic/app/run-audio-analysis-smoke.js";

const controller = new AbortController();
const stop = () => controller.abort();

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
const deadline = setTimeout(stop, 30000);

try {
    const result = await runAudioAnalysisSmoke(controller.signal, (phase) =>
        console.info(`Audio analysis: ${phase}.`),
    );

    console.info(
        `Audio analysis smoke completed offline: ${JSON.stringify(result)}`,
    );
} catch (cause: unknown) {
    console.error(
        cause instanceof AudioAnalysisSmokeFailure
            ? cause.message
            : "Audio analysis smoke failed.",
    );
    process.exitCode = 1;
} finally {
    clearTimeout(deadline);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
}
