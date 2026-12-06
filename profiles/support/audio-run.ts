import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Worker } from "node:worker_threads";

import {
    AudioPlayerStatus,
    createAudioPlayer,
    createAudioResource,
    entersState,
    NoSubscriberBehavior,
    StreamType,
} from "@discordjs/voice";

import { AudioAnalysis } from "@discordmusic/adapters/audio/audio-analysis.js";
import type { AnalysisWorker } from "@discordmusic/adapters/audio/audio-analysis.js";
import { transcodeMp3 } from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import { bounded } from "@discordmusic/adapters/music/pilot-control.js";
import { counterDelta, root } from "./report.js";
import { sampleProcess } from "./process-sampler.js";

export async function generateSignal(
    executable: string,
    target: string,
    seconds: number,
) {
    const child = spawn(
        executable,
        [
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "aevalsrc=0.18*sin(2*PI*220*t)+0.12*sin(2*PI*880*t):s=48000",
            "-t",
            String(seconds),
            "-ac",
            "2",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "192k",
            "-y",
            target,
        ],
        { windowsHide: true, shell: false, stdio: "ignore" },
    );
    const completed = new Promise<void>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (code) =>
            code === 0
                ? resolve()
                : reject(new Error("Profile signal generation failed.")),
        );
    });

    try {
        await bounded(completed, 20_000, "profile signal generation");
    } finally {
        if (child.exitCode === null) {
            child.kill();
        }

        await completed.catch(() => {});
    }
}

export async function measureAudio(
    executable: string,
    input: string,
    durationMs: number,
    analysis: boolean,
) {
    const signal = AbortSignal.timeout(durationMs + 30_000);
    let workerMetrics: { cpuMs: number; heapUsedBytes: number } | null = null;
    let workerMetricFailure = false;
    const pool = new AudioAnalysis({
        createWorker: () => {
            const native = new Worker(
                join(root, "dist/adapters/audio/feature-worker.js"),
                {
                    resourceLimits: {
                        maxOldGenerationSizeMb: 32,
                        maxYoungGenerationSizeMb: 8,
                        stackSizeMb: 2,
                    },
                },
            );
            // Sampling precedes termination only in this offline harness. Production cleanup is unchanged.
            const wrapper: AnalysisWorker = {
                on: (event, listener) => native.on(event, listener),
                postMessage: (value, transferList) =>
                    native.postMessage(value, transferList),
                unref: () => native.unref(),
                terminate: async () => {
                    try {
                        const [cpu, heap] = await Promise.all([
                            native.cpuUsage(),
                            native.getHeapStatistics(),
                        ]);

                        workerMetrics = {
                            cpuMs: (cpu.user + cpu.system) / 1000,
                            heapUsedBytes: heap.used_heap_size,
                        };
                    } catch {
                        workerMetricFailure = true;
                    }

                    return native.terminate();
                },
            };

            return wrapper;
        },
    });
    const workerStarted = performance.now();
    const handle = analysis
        ? pool.open("profile-own-signal", durationMs)
        : undefined;
    let workerReadyMs: number | null = null;
    const player = createAudioPlayer({
        behaviors: { noSubscriber: NoSubscriberBehavior.Play },
    });
    const playerErrors: unknown[] = [];

    player.on("error", (error) => playerErrors.push(error));
    const source = new PassThrough({ highWaterMark: 64 * 1024 });
    let pump: Promise<void> | undefined;
    let opus: ReturnType<typeof transcodeMp3> | undefined;
    let sampler: ReturnType<typeof sampleProcess> | undefined;
    let resource: ReturnType<typeof createAudioResource> | undefined;
    let interval: ReturnType<typeof setInterval> | undefined;
    const loop = monitorEventLoopDelay({ resolution: 20 });
    let nodePeakRssBytes = process.memoryUsage().rss;
    let nodePeakHeapUsedBytes = process.memoryUsage().heapUsed;
    let maximumFrameAgeMs = 0;
    let missingReadings = 0;
    let positionChecks = 0;
    let result;
    let cleanupComplete: boolean | undefined;

    try {
        if (handle) {
            if (
                !(await bounded(
                    handle.ready,
                    6000,
                    "profile worker ready",
                    signal,
                ))
            ) {
                throw new Error("Profile worker failed.");
            }

            workerReadyMs = performance.now() - workerStarted;
        }

        const spawnStarted = performance.now();

        opus = transcodeMp3(source, executable, signal, handle);
        const ffmpegSpawnMs = performance.now() - spawnStarted;

        if (!opus.pid) {
            throw new Error("Profile child PID missing.");
        }

        const observationStarted = performance.now();

        sampler = sampleProcess(opus.pid);
        await bounded(
            sampler.ready,
            8000,
            "profile process observation",
            signal,
        );
        const observationSetupMs = performance.now() - observationStarted;
        // No bytes enter FFmpeg until its OS handle is retained. This setup is reported separately.
        const started = performance.now();
        const cpu = process.cpuUsage();
        const thread = process.threadCpuUsage();
        const utilization = performance.eventLoopUtilization();

        loop.enable();
        pump = pipeline(createReadStream(input), source, { signal });
        void pump.catch(() => {});
        resource = createAudioResource(opus.stream, {
            inputType: StreamType.OggOpus,
        });
        player.play(resource);
        await bounded(
            entersState(player, AudioPlayerStatus.Playing, signal),
            5000,
            "profile playing",
            signal,
        );
        const inputToPlayingMs = performance.now() - started;

        interval = setInterval(() => {
            const memory = process.memoryUsage();

            nodePeakRssBytes = Math.max(nodePeakRssBytes, memory.rss);
            nodePeakHeapUsedBytes = Math.max(
                nodePeakHeapUsedBytes,
                memory.heapUsed,
            );
            const position = Math.min(durationMs, resource!.playbackDuration);

            if (
                handle &&
                position >= 100 &&
                player.state.status === AudioPlayerStatus.Playing
            ) {
                positionChecks++;
                const frame = handle.read(position).frame;

                if (!frame) {
                    missingReadings++;
                } else {
                    maximumFrameAgeMs = Math.max(
                        maximumFrameAgeMs,
                        position - frame.positionMs,
                    );
                }
            }
        }, 100);
        await bounded(
            entersState(player, AudioPlayerStatus.Idle, signal),
            durationMs + 5000,
            "profile consumption",
            signal,
        );
        await bounded(
            Promise.all([
                pump,
                opus.completed,
                sampler.completed,
                handle?.finished,
            ]),
            6000,
            "profile drain",
            signal,
        );
        const elapsedMs = performance.now() - started;
        const processCpu = process.cpuUsage(cpu);
        const threadCpu = process.threadCpuUsage(thread);
        const diagnostics = handle?.diagnostics() ?? null;

        if (
            !resource.ended ||
            resource.playbackDuration < durationMs - 100 ||
            playerErrors.length ||
            missingReadings ||
            (analysis &&
                (!diagnostics ||
                    diagnostics.frames < durationMs / 100 ||
                    diagnostics.dropped ||
                    diagnostics.reason ||
                    workerMetricFailure ||
                    !workerMetrics))
        ) {
            throw new Error(
                "Audio profile did not complete with valid audio and analysis.",
            );
        }

        result = {
            analysis,
            elapsedMs,
            inputToPlayingMs,
            ffmpegSpawnMs,
            workerReadyMs,
            observationSetupMs,
            consumedMs: resource.playbackDuration,
            node: {
                processCpu: counterDelta(
                    0,
                    (processCpu.user + processCpu.system) / 1000,
                    elapsedMs,
                ),
                mainThreadCpu: counterDelta(
                    0,
                    (threadCpu.user + threadCpu.system) / 1000,
                    elapsedMs,
                ),
                sampledPeakRssBytes: nodePeakRssBytes,
                sampledPeakHeapUsedBytes: nodePeakHeapUsedBytes,
                eventLoopUtilization:
                    performance.eventLoopUtilization(utilization).utilization,
                eventLoopDelayMs: {
                    p95: loop.percentile(95) / 1e6,
                    maximum: loop.max / 1e6,
                },
            },
            ffmpeg: {
                totalCpuMs: sampler.samples.at(-1)!.cpuMs,
                sampledPeakWorkingSetBytes:
                    Math.max(
                        ...sampler.samples.map(
                            (sample) => sample.workingSetBytes ?? 0,
                        ),
                    ) || null,
                sampledPeakPrivateBytes:
                    Math.max(
                        ...sampler.samples.map(
                            (sample) => sample.privateBytes ?? 0,
                        ),
                    ) || null,
                samples: sampler.samples.length,
                finalCpuCaptured: sampler.samples.at(-1)!.ended,
            },
            worker: workerMetrics,
            features: diagnostics
                ? {
                      frames: diagnostics.frames,
                      dropped: diagnostics.dropped,
                      peakQueuedBytes: diagnostics.peakQueuedBytes,
                      timelineBytes: diagnostics.timelineBytes,
                      positionChecks,
                      maximumFrameAgeMs,
                  }
                : null,
        };
    } finally {
        clearInterval(interval);
        loop.disable();
        player.stop(true);
        resource?.playStream.destroy();
        source.destroy();

        try {
            await opus?.close();
        } finally {
            try {
                await sampler?.close();
            } finally {
                cleanupComplete = await pool.close();
                await pump?.catch(() => {});
            }
        }
    }

    if (!result || !cleanupComplete || pool.activeCount !== 0) {
        throw new Error("Audio profile cleanup incomplete.");
    }

    return {
        ...result,
        cleanupComplete,
        nodeRssAfterCleanupBytes: process.memoryUsage().rss,
    };
}
