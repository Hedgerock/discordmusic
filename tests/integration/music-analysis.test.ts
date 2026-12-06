import { createReadStream } from "node:fs";
import { fileURLToPath } from "node:url";

import { createAudioPlayer, NoSubscriberBehavior } from "@discordjs/voice";
import type { AudioResource } from "@discordjs/voice";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { DiagnosticLog } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import { AudioAnalysis } from "@discordmusic/adapters/audio/audio-analysis.js";
import { featureLimits } from "@discordmusic/adapters/audio/audio-features.js";
import type { FeatureReading } from "@discordmusic/adapters/audio/audio-features.js";
import {
    bounded,
    musicLimits,
} from "@discordmusic/adapters/music/pilot-control.js";
import { MusicPlayback } from "@discordmusic/adapters/discord/music-playback.js";
import type { MusicVoiceSession } from "@discordmusic/adapters/discord/music-voice-session.js";
import { sessionRequest } from "../support/session-fixture.js";

const durationMs = 2000;
const activeAudioBudget = durationMs + 15000;
const testBudget =
    featureLimits.startupMs +
    musicLimits.start +
    activeAudioBudget +
    musicLimits.cleanup +
    featureLimits.closeMs;

describe("music resource with real FFmpeg and optional Worker", () => {
    it.each([false, true])(
        "should_finish_audio_and_release_analysis_when_worker_crash_is_%s",
        async (crash) => {
            //given
            const pool = new AudioAnalysis({
                workerUrl: crash
                    ? new URL(
                          "../support/analysis-worker-failure.mjs",
                          import.meta.url,
                      )
                    : new URL(
                          "../../dist/adapters/audio/feature-worker.js",
                          import.meta.url,
                      ),
            });
            const abort = new AbortController();
            const player = createAudioPlayer({
                behaviors: { noSubscriber: NoSubscriberBehavior.Play },
            });
            const errors: unknown[] = [];

            player.on("error", (cause) => errors.push(cause));
            const activity: { running?: Promise<void> } = {};
            let restoreConsumption = () => {};

            onTestFinished(
                async () => {
                    abort.abort();
                    restoreConsumption();
                    player.stop(true);

                    try {
                        await bounded(
                            activity.running?.catch(() => {}) ??
                                Promise.resolve(),
                            musicLimits.cleanup,
                            "test music resource cleanup",
                        );
                    } finally {
                        expect(await pool.close()).toBe(true);
                    }
                },
                musicLimits.cleanup + featureLimits.closeMs + 1000,
            );
            const lease = pool.open("current-item", durationMs);

            expect(
                await bounded(
                    lease.ready,
                    featureLimits.startupMs + 1000,
                    "test analysis startup",
                ),
            ).toBe(true);
            const analysis = { open: vi.fn(() => lease) };
            let capture!: (value: {
                positionMs: number;
                reading: FeatureReading;
            }) => void;
            const sample = new Promise<{
                positionMs: number;
                reading: FeatureReading;
            }>((resolve) => {
                capture = resolve;
            });
            const source = {
                resolve: vi.fn().mockResolvedValue({
                    id: "B0aN9",
                    duration: 2,
                    mediaUrl: new URL("https://unused.example/test.mp3"),
                }),
                open: vi.fn(async () =>
                    createReadStream(
                        new URL(
                            "../../fixtures/audio/music-pilot.mp3",
                            import.meta.url,
                        ),
                    ),
                ),
            };
            const voice = {
                signal: abort.signal,
                ready: async () => player,
                useResource: vi.fn((resource: AudioResource) => {
                    const read = resource.read.bind(resource);
                    const probe = vi
                        .spyOn(resource, "read")
                        .mockImplementation(() => {
                            const packet = read();
                            const positionMs = adapter.positionMs();
                            const reading = adapter.visualization(positionMs);

                            if (
                                positionMs >= 300 &&
                                reading?.status ===
                                    (crash ? "unavailable" : "ready")
                            ) {
                                capture({ positionMs, reading });
                            }

                            return packet;
                        });

                    restoreConsumption = () => probe.mockRestore();
                }),
                releaseResource: vi.fn(),
            };
            const message = { close: vi.fn().mockResolvedValue(undefined) };
            const completed = vi.fn();
            const diagnostics: Record<string, unknown>[] = [];
            const adapter = new MusicPlayback({
                ...sessionRequest,
                trackId: "B0aN9",
                ffmpegPath: fileURLToPath(
                    new URL(
                        "../../tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe",
                        import.meta.url,
                    ),
                ),
                adapterCreator: vi.fn(),
                source,
                signal: abort.signal,
                announce: async () => message,
                voiceSession: voice as unknown as MusicVoiceSession,
                analysis: { itemId: "current-item", pool: analysis },
                onComplete: completed,
                trace: new DiagnosticLog((line) =>
                    diagnostics.push(JSON.parse(line)),
                ).scope(),
            });
            //when
            const running = adapter.requestPlayback(sessionRequest);

            activity.running = running;
            // Attach rejection handling before the first asynchronous assertion.
            const finished = running.then(
                () => ({ ok: true as const }),
                (cause: unknown) => ({ ok: false as const, cause }),
            );
            // Observe consumption directly: a polling timer can miss this short live resource.
            const endedBeforeSample = finished.then((result) => {
                if (!result.ok) {
                    throw result.cause;
                }

                throw new Error(
                    "Audio finished before a live analysis sample was observed.",
                );
            });
            const { positionMs, reading } = await bounded(
                Promise.race([sample, endedBeforeSample]),
                musicLimits.start + activeAudioBudget,
                "test live music analysis sample",
                abort.signal,
            );

            //then
            expect(positionMs).toBeGreaterThanOrEqual(300);
            expect(reading.itemId).toBe("current-item");

            if (crash) {
                expect(reading).toMatchObject({
                    reason: "ANALYSIS_FAILED",
                    frame: null,
                });
            } else {
                expect(reading.frame).not.toBeNull();
                expect(
                    reading.frame!.playbackPositionMs -
                        reading.frame!.positionMs,
                ).toBeLessThanOrEqual(250);
            }

            expect(
                await bounded(
                    finished,
                    activeAudioBudget + musicLimits.cleanup,
                    "test music completion",
                    abort.signal,
                ),
            ).toEqual({ ok: true });
            expect(adapter.positionMs()).toBeGreaterThanOrEqual(1900);
            expect(errors).toEqual([]);
            expect(source.open).toHaveBeenCalledOnce();
            expect(completed).toHaveBeenCalledOnce();
            const packet = diagnostics.findIndex(
                (record) =>
                    record.event === "phase.end" &&
                    record.phase === "opus_first_packet" &&
                    record.outcome === "ok",
            );
            const playing = diagnostics.findIndex(
                (record) =>
                    record.event === "phase.end" &&
                    record.phase === "audio_start" &&
                    record.outcome === "ok",
            );

            expect(packet).toBeGreaterThanOrEqual(0);
            expect(packet).toBeLessThan(playing);
            expect(diagnostics.at(-1)).toMatchObject({
                event: "phase.end",
                phase: "cleanup",
                outcome: "ok",
            });
            expect(message.close).toHaveBeenCalledOnce();
            expect(voice.releaseResource).toHaveBeenCalled();
            expect(adapter.cleanupIncomplete).toBe(false);
            expect(analysis.open).toHaveBeenCalledExactlyOnceWith(
                "current-item",
                durationMs,
            );
            await vi.waitFor(() => expect(pool.activeCount).toBe(0));
        },
        testBudget,
    );
});
