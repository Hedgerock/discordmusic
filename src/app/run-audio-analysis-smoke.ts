import { createReadStream } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
    AudioPlayerStatus,
    createAudioPlayer,
    createAudioResource,
    entersState,
    NoSubscriberBehavior,
    StreamType,
} from "@discordjs/voice";

import { AudioAnalysis } from "@discordmusic/adapters/audio/audio-analysis.js";
import {
    transcodeMp3,
    verifyFfmpeg,
} from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import { bounded } from "@discordmusic/adapters/music/pilot-control.js";

export class AudioAnalysisSmokeFailure extends Error {
    constructor(phase: string, options?: ErrorOptions) {
        super(`Audio analysis smoke failed during ${phase}.`, options);
        this.name = "AudioAnalysisSmokeFailure";
    }
}
export interface AudioAnalysisSmokeResult {
    readonly frames: number;
    readonly dropped: number;
    readonly positionChecks: number;
    readonly maximumFrameAgeMs: number;
    readonly peakQueuedBytes: number;
    readonly timelineBytes: number;
    readonly nodePeakRssBytes: number;
    readonly consumedMs: number;
    readonly cleanupComplete: boolean;
}
/** Offline composition probe: no Client, provider or voice connection is created. */
export async function runAudioAnalysisSmoke(
    signal: AbortSignal,
    report: (phase: string) => void = () => {},
): Promise<AudioAnalysisSmokeResult> {
    const executable = fileURLToPath(
        new URL(
            "../../tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe",
            import.meta.url,
        ),
    );

    try {
        await bounded(
            verifyFfmpeg(executable),
            20000,
            "analysis FFmpeg verification",
            signal,
        );
    } catch (cause: unknown) {
        throw new AudioAnalysisSmokeFailure("FFmpeg verification", { cause });
    }

    const pool = new AudioAnalysis();
    const handle = pool.open("offline-analysis-probe", 2000);
    let opus: ReturnType<typeof transcodeMp3> | undefined;
    let resource: ReturnType<typeof createAudioResource> | undefined;
    const player = createAudioPlayer({
        behaviors: { noSubscriber: NoSubscriberBehavior.Play },
    });
    const errors: unknown[] = [];

    player.on("error", (cause) => errors.push(cause));
    let maximumFrameAgeMs = 0;
    let positionChecks = 0;
    let nodePeakRssBytes = process.memoryUsage().rss;
    let sampler: ReturnType<typeof setInterval> | undefined;
    let sampleFailed = false;
    let cleanupComplete = false;
    let result: Omit<AudioAnalysisSmokeResult, "cleanupComplete"> | undefined;
    let phase = "worker startup";
    let failure: { phase: string; cause: unknown } | undefined;

    try {
        report("preparing");

        if (
            !(await bounded(
                handle.ready,
                6000,
                "analysis worker startup",
                signal,
            ))
        ) {
            throw new Error("Analysis startup failed.");
        }

        phase = "audio preparation";
        opus = transcodeMp3(
            createReadStream(
                new URL(
                    "../../fixtures/audio/music-pilot.mp3",
                    import.meta.url,
                ),
            ),
            executable,
            signal,
            handle,
        );
        resource = createAudioResource(opus.stream, {
            inputType: StreamType.OggOpus,
        });
        phase = "audio start";
        player.play(resource);
        await bounded(
            entersState(player, AudioPlayerStatus.Playing, signal),
            5000,
            "analysis audio start",
            signal,
        );
        report("playing");
        sampler = setInterval(() => {
            nodePeakRssBytes = Math.max(
                nodePeakRssBytes,
                process.memoryUsage().rss,
            );

            if (player.state.status !== AudioPlayerStatus.Playing) {
                return;
            }

            const positionMs = Math.min(2000, resource!.playbackDuration);

            if (positionMs < 100) {
                return;
            }

            const selected = handle.read(positionMs);

            if (!selected.frame) {
                sampleFailed = true;

                return;
            }

            maximumFrameAgeMs = Math.max(
                maximumFrameAgeMs,
                positionMs - selected.frame.positionMs,
            );
            positionChecks++;
        }, 100);
        phase = "pause";
        await delay(600, undefined, { signal });

        if (!player.pause(true)) {
            throw new Error("Probe pause failed.");
        }

        const pausedAt = resource.playbackDuration;
        const pausedFrame = handle.read(Math.min(2000, pausedAt)).frame
            ?.sequence;

        report("paused");
        phase = "paused position";
        await delay(600, undefined, { signal });

        if (
            resource.playbackDuration !== pausedAt ||
            handle.read(Math.min(2000, pausedAt)).frame?.sequence !==
                pausedFrame
        ) {
            throw new Error("Probe pause moved position.");
        }

        if (!player.unpause()) {
            throw new Error("Probe resume failed.");
        }

        report("resumed");
        phase = "audio consumption";
        await bounded(
            entersState(player, AudioPlayerStatus.Idle, signal),
            10000,
            "analysis audio end",
            signal,
        );
        phase = "FFmpeg completion";
        await bounded(opus.completed, 5000, "analysis FFmpeg end", signal);
        phase = "analysis completion";
        await bounded(handle.finished, 5000, "analysis drain", signal);
        phase = "position coverage";

        for (let positionMs = 100; positionMs <= 2000; positionMs += 20) {
            const selected = handle.read(positionMs);

            if (!selected.frame) {
                throw new Error("Feature coverage missing.");
            }

            maximumFrameAgeMs = Math.max(
                maximumFrameAgeMs,
                positionMs - selected.frame.positionMs,
            );
            positionChecks++;
        }

        if (
            errors.length ||
            sampleFailed ||
            !resource.ended ||
            resource.playbackDuration < 1900 ||
            positionChecks < 96
        ) {
            throw new Error("Offline audio analysis probe failed.");
        }

        const diagnostics = handle.diagnostics();

        if (diagnostics.frames !== 20 || diagnostics.dropped !== 0) {
            throw new Error("Unexpected feature count.");
        }

        result = {
            frames: diagnostics.frames,
            dropped: diagnostics.dropped,
            positionChecks,
            maximumFrameAgeMs,
            peakQueuedBytes: diagnostics.peakQueuedBytes,
            timelineBytes: diagnostics.timelineBytes,
            nodePeakRssBytes,
            consumedMs: resource.playbackDuration,
        };
    } catch (cause: unknown) {
        failure = { phase, cause };
    } finally {
        clearInterval(sampler);

        for (const release of [
            () => player.stop(true),
            () => resource?.playStream.destroy(),
        ]) {
            try {
                release();
            } catch (cause: unknown) {
                failure ??= { phase: "audio cleanup", cause };
            }
        }

        try {
            await opus?.close();
        } catch (cause: unknown) {
            failure ??= { phase: "FFmpeg cleanup", cause };
        }

        try {
            cleanupComplete = await pool.close();
        } catch (cause: unknown) {
            failure ??= { phase: "analysis cleanup", cause };
        }
    }

    if (failure) {
        throw new AudioAnalysisSmokeFailure(failure.phase, {
            cause: failure.cause,
        });
    }

    if (!result || !cleanupComplete) {
        throw new AudioAnalysisSmokeFailure("cleanup confirmation");
    }

    report("completed");

    return { ...result, cleanupComplete };
}
