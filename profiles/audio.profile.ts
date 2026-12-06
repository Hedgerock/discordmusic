import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { mkdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import { it } from "vitest";

import {
    ffmpegSha256,
    verifyFfmpeg,
} from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import { generateSignal, measureAudio } from "./support/audio-run.js";
import {
    distribution,
    metadata,
    results,
    root,
    saveReport,
    setting,
} from "./support/report.js";

async function removeInput(temporary: string) {
    if (
        dirname(resolve(temporary)) !== resolve(results) ||
        !basename(temporary).startsWith("audio-input-")
    ) {
        throw new Error(
            "Refusing to remove a path outside the profile input directory.",
        );
    }

    await rm(temporary, { recursive: true, force: true });
}

it("records_serial_offline_audio_profiles_after_warmup", async () => {
    const repeats = setting("PROFILE_REPEATS", 3, 2, 5);
    const seconds = setting("PROFILE_AUDIO_SECONDS", 10, 6, 20);
    const executable = join(
        root,
        "tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe",
    );

    await verifyFfmpeg(executable);
    const environment = await metadata();

    await mkdir(results, { recursive: true });
    const temporary = await mkdtemp(join(results, "audio-input-"));
    const input = join(temporary, "own-signal.mp3");
    const runs: Awaited<ReturnType<typeof measureAudio>>[] = [];
    let report: Record<string, unknown> | undefined;

    try {
        await generateSignal(executable, input, seconds);
        const signalSha256 = createHash("sha256")
            .update(await readFile(input))
            .digest("hex");

        // Both paths receive an unrecorded full warmup; paired order alternates to expose drift.
        for (const analysis of [false, true]) {
            await measureAudio(executable, input, seconds * 1000, analysis);
        }

        for (let repeat = 0; repeat < repeats; repeat++) {
            for (const analysis of repeat % 2 ? [true, false] : [false, true]) {
                console.log(
                    `Audio profile ${repeat + 1}/${repeats}, analysis=${analysis}.`,
                );
                runs.push(
                    await measureAudio(
                        executable,
                        input,
                        seconds * 1000,
                        analysis,
                    ),
                );
            }
        }

        report = {
            schema: 1,
            kind: "audio",
            environment,
            parameters: { repeats, seconds, ffmpegSha256, signalSha256 },
            scope: {
                source: "own deterministic synthetic MP3; no Discord, provider, UDP or network",
                nodeCpu:
                    "instrumented Vitest process; includes worker threads, excludes FFmpeg and PowerShell",
                worker: "worker lifetime CPU and final heap before termination; overlaps Node CPU window and process RSS",
                ffmpeg: "own child lifetime CPU; memory sampled every ~100 ms after handle acquisition",
                timing: "input-to-Playing excludes worker preparation, synchronous spawn and OS observer setup",
                memory: "sampled peaks; RSS after cleanup is allocator retention, not a leak verdict",
            },
            summary: [false, true].map((analysis) => {
                const selected = runs.filter(
                    (run) => run.analysis === analysis,
                );

                return {
                    analysis,
                    inputToPlayingMs: distribution(
                        selected.map((run) => run.inputToPlayingMs),
                    ),
                    nodeCpuMs: distribution(
                        selected.map((run) => run.node.processCpu.usedMs),
                    ),
                    ffmpegCpuMs: distribution(
                        selected.map((run) => run.ffmpeg.totalCpuMs),
                    ),
                    nodePeakRssBytes: distribution(
                        selected.map((run) => run.node.sampledPeakRssBytes),
                    ),
                };
            }),
            runs,
        };
    } finally {
        await removeInput(temporary);
    }

    if (!report) {
        throw new Error("Audio profile incomplete.");
    }

    await saveReport("audio", report);
});
