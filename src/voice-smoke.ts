import { VoiceSmokeFailure } from "@discordmusic/adapters/discord/voice-smoke-failure.js";
import { readVoiceSmokeConfig } from "@discordmusic/app/voice-smoke-config.js";

try {
    readVoiceSmokeConfig(process.env);
    const { runVoiceSmoke } =
        await import("@discordmusic/app/run-voice-smoke.js");

    // A final guard bounds this one-shot process if an SDK handle survives teardown.
    setTimeout(() => {
        console.error("Voice smoke exceeded the 70 second process limit.");
        process.exit(1);
    }, 70_000).unref();
    await runVoiceSmoke(process.env);
    console.info(
        "Voice smoke completed. Confirm signal audibility with the listener.",
    );
} catch (cause: unknown) {
    // SDK error messages and objects can contain credentials; only our fixed phase is printed.
    console.error(
        cause instanceof VoiceSmokeFailure
            ? cause.message
            : "Voice smoke failed unexpectedly.",
    );
    process.exitCode = 1;
}
