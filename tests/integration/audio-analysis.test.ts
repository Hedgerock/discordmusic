import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import type { Readable } from "node:stream";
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
import { describe, expect, it, onTestFinished } from "vitest";

import { AudioAnalysis } from "@discordmusic/adapters/audio/audio-analysis.js";
import { featureLimits } from "@discordmusic/adapters/audio/audio-features.js";
import { transcodeMp3 } from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import {
    bounded,
    musicLimits,
} from "@discordmusic/adapters/music/pilot-control.js";

const executable = fileURLToPath(
    new URL(
        "../../tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe",
        import.meta.url,
    ),
);
const workerUrl = new URL(
    "../../dist/adapters/audio/feature-worker.js",
    import.meta.url,
);
const coverageBudget =
    featureLimits.startupMs +
    1000 +
    musicLimits.start +
    17000 +
    musicLimits.exit +
    5000;

function playback(
    observer: Parameters<typeof transcodeMp3>[3],
    input?: Readable,
) {
    const abort = new AbortController();
    const source =
        input ??
        createReadStream(
            new URL("../../fixtures/audio/music-pilot.mp3", import.meta.url),
        );
    const opus = transcodeMp3(source, executable, abort.signal, observer);
    let resource: ReturnType<typeof createAudioResource> | undefined =
        undefined;
    const player = createAudioPlayer({
        behaviors: { noSubscriber: NoSubscriberBehavior.Play },
    });
    const errors: unknown[] = [];

    player.on("error", (cause) => errors.push(cause));
    onTestFinished(async () => {
        player.stop(true);
        resource?.playStream.destroy();
        abort.abort();
        await opus.close();
        expect(source.destroyed).toBe(true);
    }, 10000);
    resource = createAudioResource(opus.stream, {
        inputType: StreamType.OggOpus,
    });

    return { opus, resource, player, errors, abort };
}

describe("real FFmpeg and Worker analysis boundary", () => {
    it(
        "should_cover_every_consumed_position_when_decode_runs_ahead_of_real_player",
        async () => {
            //given
            const pool = new AudioAnalysis({ workerUrl });
            const item = pool.open("first", 2000);

            onTestFinished(async () => {
                expect(await pool.close()).toBe(true);
            });
            expect(
                await bounded(
                    item.ready,
                    featureLimits.startupMs + 1000,
                    "test coverage analysis startup",
                ),
            ).toBe(true);
            const app = playback(item);

            //when
            app.player.play(app.resource);
            await entersState(
                app.player,
                AudioPlayerStatus.Playing,
                musicLimits.start,
            );
            await entersState(app.player, AudioPlayerStatus.Idle, 17000);
            await bounded(app.opus.completed, 5000, "test audio completion");
            await bounded(item.finished, 5000, "test analysis completion");
            //then
            expect(app.errors).toEqual([]);
            expect(await item.ready).toBe(true);
            expect(app.resource.ended).toBe(true);
            expect(item.diagnostics()).toMatchObject({
                frames: 20,
                dropped: 0,
                queuedBytes: 0,
            });

            for (let positionMs = 100; positionMs <= 2000; positionMs += 20) {
                const frame = item.read(positionMs).frame;

                expect(frame, `coverage at ${positionMs} ms`).not.toBeNull();
                expect(frame!.positionMs).toBeLessThanOrEqual(positionMs);
                expect(positionMs - frame!.positionMs).toBeLessThanOrEqual(250);
            }

            const frame = item.read(1000).frame!;

            expect(frame.bands.indexOf(Math.max(...frame.bands))).toBe(6);
            expect(frame.peak).toBeGreaterThan(frame.rms);
        },
        coverageBudget,
    );

    it("should_finish_audio_when_analysis_observer_throws", async () => {
        //given
        let notified = false;
        const app = playback({
            push: () => {
                throw new Error("analysis observer failed");
            },
            end: () => {},
            fail: () => {
                notified = true;

                throw new Error("analysis failure observer failed");
            },
        });

        //when
        app.player.play(app.resource);
        await entersState(app.player, AudioPlayerStatus.Playing, 5000);
        await entersState(app.player, AudioPlayerStatus.Idle, 5000);
        await bounded(app.opus.completed, 5000, "test audio completion");
        //then
        expect(notified).toBe(true);
        expect(app.errors).toEqual([]);
        expect(app.resource.ended).toBe(true);
        expect(app.resource.playbackDuration).toBeGreaterThanOrEqual(1900);
    }, 15000);

    it("should_finish_audio_when_a_real_worker_crashes_after_receiving_pcm", async () => {
        //given
        const pool = new AudioAnalysis({
            workerUrl: new URL(
                "../support/analysis-worker-failure.mjs",
                import.meta.url,
            ),
        });
        const item = pool.open("crash", 2000);

        onTestFinished(async () => {
            expect(await pool.close()).toBe(true);
        });
        expect(await item.ready).toBe(true);
        const app = playback(item);

        //when
        app.player.play(app.resource);
        await entersState(app.player, AudioPlayerStatus.Playing, 5000);
        await entersState(app.player, AudioPlayerStatus.Idle, 5000);
        await bounded(app.opus.completed, 5000, "test audio completion");
        //then
        expect(item.read(1000).reason).toBe("ANALYSIS_FAILED");
        expect(item.diagnostics().rawBytes).toBeGreaterThanOrEqual(384000);
        expect(app.errors).toEqual([]);
        expect(app.resource.ended).toBe(true);
    }, 15000);

    it("should_cover_live_positions_and_hold_pause_when_long_decode_runs_ahead", async () => {
        //given
        const generator = spawn(
            executable,
            [
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=468.75:sample_rate=48000:duration=30",
                "-ac",
                "2",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "64000",
                "-f",
                "mp3",
                "pipe:1",
            ],
            {
                stdio: ["ignore", "pipe", "pipe"],
                windowsHide: true,
                shell: false,
            },
        );

        generator.stderr.resume();
        const exited = new Promise<void>((resolve) =>
            generator.once("close", () => resolve()),
        );

        generator.on("error", () => {});
        onTestFinished(async () => {
            generator.kill("SIGKILL");
            await bounded(exited, 5000, "test signal generator cleanup");
        });
        const pool = new AudioAnalysis({ workerUrl });
        const item = pool.open("long", 30000);

        onTestFinished(async () => {
            expect(await pool.close()).toBe(true);
        });
        expect(await item.ready).toBe(true);
        const app = playback(item, generator.stdout);

        //when
        app.player.play(app.resource);
        await entersState(app.player, AudioPlayerStatus.Playing, 5000);
        await delay(600);
        expect(app.player.pause(true)).toBe(true);
        const pausedAt = app.resource.playbackDuration;
        const pausedFrame = item.read(pausedAt).frame;

        await delay(2000);
        expect(app.resource.playbackDuration).toBe(pausedAt);
        expect(item.read(pausedAt).frame).toEqual(pausedFrame);
        expect(app.player.unpause()).toBe(true);
        const samples: { positionMs: number; ageMs: number }[] = [];

        for (let i = 0; i < 12; i++) {
            await delay(100);
            const positionMs = app.resource.playbackDuration;
            const frame = item.read(positionMs).frame;

            expect(frame, `live coverage at ${positionMs}`).not.toBeNull();
            samples.push({ positionMs, ageMs: positionMs - frame!.positionMs });
        }

        //then
        expect(
            samples.every((sample) => sample.ageMs >= 0 && sample.ageMs <= 250),
        ).toBe(true);
        expect(item.diagnostics().blocks).toBeGreaterThan(100);
        expect(item.diagnostics().dropped).toBe(0);
        expect(item.diagnostics().peakQueuedBytes).toBeLessThanOrEqual(2457600);
        expect(app.errors).toEqual([]);
    }, 20000);

    it("should_drain_pcm_and_finish_audio_when_worker_cannot_start", async () => {
        //given
        const pool = new AudioAnalysis({
            createWorker: () => {
                throw new Error("worker unavailable");
            },
        });
        const item = pool.open("failed", 2000);

        onTestFinished(async () => {
            expect(await pool.close()).toBe(true);
        });
        const app = playback(item);

        //when
        app.player.play(app.resource);
        await entersState(app.player, AudioPlayerStatus.Playing, 5000);
        await entersState(app.player, AudioPlayerStatus.Idle, 5000);
        await bounded(app.opus.completed, 5000, "test audio completion");
        //then
        expect(item.read(1000).reason).toBe("ANALYSIS_FAILED");
        expect(item.diagnostics().rawBytes).toBeGreaterThanOrEqual(384000);
        expect(app.errors).toEqual([]);
        expect(app.resource.ended).toBe(true);
    }, 15000);

    it("should_release_pcm_and_worker_when_audio_is_cancelled", async () => {
        //given
        const pool = new AudioAnalysis({ workerUrl });
        const item = pool.open("cancelled", 2000);

        onTestFinished(async () => {
            expect(await pool.close()).toBe(true);
        });
        expect(await item.ready).toBe(true);
        const app = playback(item);

        app.player.play(app.resource);
        await entersState(app.player, AudioPlayerStatus.Playing, 5000);
        //when
        app.abort.abort(new Error("test stop"));
        app.player.stop(true);
        await app.opus.close();
        const complete = await item.close();

        //then
        expect(complete).toBe(true);
        expect(item.read(1000).frame).toBeNull();
        expect(item.diagnostics()).toMatchObject({
            queuedBytes: 0,
            timelineBytes: 0,
            exited: true,
        });
        expect(pool.activeCount).toBe(0);
    }, 15000);

    it("should_assemble_pause_and_resume_probe_from_compiled_application", async () => {
        //given
        const url = new URL(
            "../../dist/app/run-audio-analysis-smoke.js",
            import.meta.url,
        ).href;
        const module = (await import(
            url
        )) as typeof import("../../src/app/run-audio-analysis-smoke.js");
        //when
        const result = await module.runAudioAnalysisSmoke(
            new AbortController().signal,
        );

        //then
        expect(result).toMatchObject({
            frames: 20,
            dropped: 0,
            cleanupComplete: true,
        });
        expect(result.positionChecks).toBeGreaterThanOrEqual(96);
        expect(result.maximumFrameAgeMs).toBeLessThanOrEqual(250);
        expect(result.peakQueuedBytes).toBeLessThanOrEqual(2457600);
        expect(result.timelineBytes).toBe(192000);
    }, 30000);
});
