import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

import { createAudioPlayer, NoSubscriberBehavior } from "@discordjs/voice";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { YoutubeMusicSource } from "@discordmusic/adapters/youtube/music-source.js";
import {
    YoutubeExtractor,
    youtubeTrack,
} from "@discordmusic/adapters/youtube/source-metadata.js";
import { MusicPlayback } from "@discordmusic/adapters/discord/music-playback.js";
import { playbackFailureCode } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import type { MusicVoiceSession } from "@discordmusic/adapters/discord/music-voice-session.js";
import { sessionRequest } from "../support/session-fixture.js";

const ffmpeg = fileURLToPath(
    new URL(
        "../../tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe",
        import.meta.url,
    ),
);
const card = youtubeTrack({
    videoId: "abcdefghijk",
    title: "Own test signal",
    artist: "Test",
    durationSeconds: 2,
});

async function fixture(audio = "music-pilot.mp3", action = "normal") {
    const directory = await mkdtemp(join(tmpdir(), "dm-youtube-playback-"));
    const script = join(directory, "extractor.mjs");
    const signal = fileURLToPath(
        new URL(`../../fixtures/audio/${audio}`, import.meta.url),
    );

    onTestFinished(async () => {
        const target = resolve(directory);

        expect(
            target.startsWith(resolve(tmpdir()) + sep + "dm-youtube-playback-"),
        ).toBe(true);
        await rm(target, { recursive: true, force: true });
    });
    await writeFile(
        script,
        `
        import {createReadStream,writeFileSync,statSync} from "node:fs";
        writeFileSync(${JSON.stringify(join(directory, "argv.json"))}, JSON.stringify({args:process.argv.slice(2),privateEnvironment:process.env.DM_SOURCE_PRIVATE_VALUE !== undefined}));
        const action = ${JSON.stringify(action)};
        if (process.argv.includes("--skip-download")) {
            if (action === "metadata-hang") {
                setInterval(() => {}, 1000);
            } else if (process.argv.includes("--flat-playlist")) {
                const seed = {id:"abcdefghijk",title:"Own test signal",uploader:"Test",duration:2,availability:"public",is_live:false};
                console.log(JSON.stringify({entries:[seed,seed,{id:"lmnopqrstuv",title:"Unknown duration"},{id:"zyxwvutsrqp",title:"Too long",duration:1801},{id:"ABCDEFGHIJK",title:"Private",duration:2,availability:"private"}]}));
            } else {
                console.log(JSON.stringify({id:"abcdefghijk",title:"Own test signal",uploader:"Test",duration:2,availability:"public",is_live:false,privateUrl:"https://private.example/secret"}));
            }
        } else {
            if (action === "empty") {
                process.stdout.end();
            } else if (action === "hang") {
                process.stdout.write(Buffer.from("ready"));
                process.stderr.write('DM-AUDIO [5,null,"downloading"]\\n');
                setInterval(() => {}, 1000);
            } else {
                const total = statSync(${JSON.stringify(signal)}).size;
                let written = 0;
                const report = (status) => process.stderr.write("DM-AUDIO " + JSON.stringify([written,total,status]) + "\\n");
                const stream = createReadStream(${JSON.stringify(signal)}, {highWaterMark: 16384});
                stream.on("data", (chunk) => {written += chunk.length;report("downloading")});
                stream.pipe(process.stdout);
                if (action === "fail") stream.once("end", () => {process.exitCode = 2});
                else if (action.startsWith("failure:")) stream.once("end", () => {
                    const message = action === "failure:closed" ? "Remote end closed connection without response" : "HTTP Error 403: Forbidden";
                    process.stderr.write("ERROR: " + message + " https://private.example/media?token=private-credential\\n");
                    process.exitCode = 1;
                });
                else stream.once("end", () => report("finished"));
            }
        }
    `,
    );

    return Object.assign(
        new YoutubeExtractor({
            executable: process.execPath,
            prefix: [script],
        }),
        { testDirectory: directory },
    );
}

afterEach(() => vi.useRealTimers());

describe("YouTube stream lifecycle with offline extractor", () => {
    it("should_keep_source_alive_beyond_idle_budget_when_downstream_pauses_below_buffer_limit", async () => {
        //given
        const source = new YoutubeMusicSource(
            await fixture("music-pilot.mp3", "hang"),
            card,
        );
        const signal = new AbortController().signal;
        let release: (() => void) | undefined;
        const sink = new Writable({
            highWaterMark: 1,
            write: (_chunk, _encoding, callback) => {
                release = callback;
            },
        });

        vi.useFakeTimers();
        onTestFinished(async () => {
            vi.useRealTimers();
            sink.destroy();
            await source.close();
        }, 10000);
        const stream = await source.open(
            await source.resolve("abcdefghijk", signal),
            signal,
        );
        const errors: Error[] = [];

        stream.on("error", (cause) => errors.push(cause));
        const failed = source.finished().catch(() => {});

        stream.pipe(sink);
        await vi.waitFor(() => expect(release).toBeTypeOf("function"));
        expect(stream.isPaused()).toBe(true);
        expect(stream.readableLength).toBeLessThan(
            stream.readableHighWaterMark,
        );

        //when
        await vi.advanceTimersByTimeAsync(60_001);

        //then
        expect(errors).toEqual([]);
        expect(stream.destroyed).toBe(false);
        // A resumed consumer receives a fresh network idle interval.
        release!();
        await vi.waitFor(() => expect(stream.isPaused()).toBe(false));
        await vi.advanceTimersByTimeAsync(29_999);
        expect(errors).toEqual([]);
        await vi.advanceTimersByTimeAsync(2);
        vi.useRealTimers();
        await vi.waitFor(() => expect(errors).toHaveLength(1));
        expect(errors[0]).toMatchObject({ phase: "audio open YouTube idle" });
        await source.close();
        await failed;
    });
    it.each([
        [
            "track",
            "https://www.youtube.com/watch?v=abcdefghijk&list=RDabcdefghijk&start_radio=1",
        ],
        [
            "radio",
            "https://www.youtube.com/watch?v=lmnopqrstuv&list=RDabcdefghijk&index=3",
        ],
        [
            "radio",
            "https://youtube.com/playlist?list=RDabcdefghijk&playnext=1&si=share",
        ],
    ] as const)(
        "should_build_versioned_%s_preview_from_real_offline_metadata_process_for_%s",
        async (mode, url) => {
            //given
            const extractor = await fixture();
            const signal = new AbortController().signal;

            //when
            const plan = await extractor.preview(
                url,
                mode,
                signal,
                mode === "track" ? 1 : 25,
            );
            const observed = JSON.parse(
                await readFile(
                    join(extractor.testDirectory, "argv.json"),
                    "utf8",
                ),
            ) as { args: string[] };

            //then
            expect(plan.tracks).toEqual([card]);
            expect(plan.preview.kind).toBe(mode);
            expect(plan.preview.items[0]).toMatchObject({
                position: 0,
                videoId: "abcdefghijk",
                status: "admitted",
                trackReference: card.trackReference,
            });

            if (mode === "radio") {
                expect(plan.preview.items.map((item) => item.position)).toEqual(
                    [0, 1, 2, 3, 4],
                );
                expect(plan.preview.items.map((item) => item.videoId)).toEqual([
                    "abcdefghijk",
                    "abcdefghijk",
                    "lmnopqrstuv",
                    "zyxwvutsrqp",
                    "ABCDEFGHIJK",
                ]);
                expect(plan.preview.items.map((item) => item.status)).toEqual([
                    "admitted",
                    "admitted",
                    "unavailable",
                    "unavailable",
                    "unavailable",
                ]);
                expect(plan.preview.items[1]).toMatchObject({
                    trackReference: card.trackReference,
                });
                expect(
                    observed.args[observed.args.indexOf("--playlist-end") + 1],
                ).toBe("25");
                expect(observed.args).toContain("--yes-playlist");
                expect(observed.args.at(-1)).toBe(
                    "https://www.youtube.com/watch?v=abcdefghijk&list=RDabcdefghijk",
                );
            } else {
                expect(plan.preview.items).toHaveLength(1);
                expect(observed.args).toContain("--no-playlist");
                expect(observed.args.at(-1)).toBe(
                    "https://www.youtube.com/watch?v=abcdefghijk",
                );
            }
        },
    );
    it("should_wait_for_metadata_child_cleanup_when_source_is_closed_during_resolution", async () => {
        //given
        const extractor = await fixture("music-pilot.mp3", "metadata-hang");
        const source = new YoutubeMusicSource(extractor, card);
        const resolving = source.resolve(
            "abcdefghijk",
            new AbortController().signal,
        );
        const rejected = expect(resolving).rejects.toThrow();

        onTestFinished(() => source.close(), 10000);
        await vi.waitFor(async () =>
            expect(
                (
                    JSON.parse(
                        await readFile(
                            join(extractor.testDirectory, "argv.json"),
                            "utf8",
                        ),
                    ) as { args: string[] }
                ).args,
            ).toContain("--skip-download"),
        );
        //when
        await source.close();

        //then
        await rejected;
        const leases = Array.from({ length: 8 }, () => extractor.claim());

        expect(() => extractor.claim()).toThrow("SOURCE_BUSY");
        leases.forEach((release) => release());
    });
    it("should_use_pinned_supported_flags_and_canonical_url_without_private_environment_when_streaming", async () => {
        //given
        vi.stubEnv("DM_SOURCE_PRIVATE_VALUE", "private-test-marker");
        const extractor = await fixture();
        const source = new YoutubeMusicSource(extractor, card);
        const signal = new AbortController().signal;

        onTestFinished(async () => {
            await source.close();
            vi.unstubAllEnvs();
        }, 10000);
        const track = await source.resolve("abcdefghijk", signal);
        const contract = JSON.parse(
            await readFile(
                new URL(
                    "../../fixtures/tools/yt-dlp-2026.12.06-options.json",
                    import.meta.url,
                ),
                "utf8",
            ),
        ) as { options: string[] };

        //when
        const stream = await source.open(
            { ...track, mediaUrl: new URL("https://other.example/private") },
            signal,
        );

        stream.resume();
        await source.finished();
        const observed = JSON.parse(
            await readFile(join(extractor.testDirectory, "argv.json"), "utf8"),
        ) as { args: string[]; privateEnvironment: boolean };

        //then
        expect(observed.args.at(-1)).toBe(
            "https://www.youtube.com/watch?v=abcdefghijk",
        );
        expect(observed.args).toContain("--no-playlist");
        expect(observed.args).toContain("--no-remote-components");
        expect(observed.args).toContain("--no-plugin-dirs");
        expect(
            observed.args.filter(
                (argument) =>
                    argument.startsWith("--") &&
                    argument !== "--" &&
                    !contract.options.includes(argument),
            ),
        ).toEqual([]);
        expect(observed.privateEnvironment).toBe(false);
    });
    it.each(["music-pilot.mp3", "voice-smoke.ogg"])(
        "should_finish_real_offline_player_when_extractor_streams_%s",
        async (audio) => {
            //given
            const extractor = await fixture(audio);
            const source = new YoutubeMusicSource(extractor, card);
            const abort = new AbortController();
            const player = createAudioPlayer({
                behaviors: { noSubscriber: NoSubscriberBehavior.Play },
            });
            const errors: unknown[] = [];

            player.on("error", (cause) => errors.push(cause));
            const message = { close: vi.fn().mockResolvedValue(undefined) };
            const completed = vi.fn();
            const adapter = new MusicPlayback({
                ...sessionRequest,
                trackId: "abcdefghijk",
                trackReference: card.trackReference,
                ffmpegPath: ffmpeg,
                adapterCreator: vi.fn(),
                source,
                signal: abort.signal,
                voiceSession: {
                    signal: abort.signal,
                    ready: async () => player,
                    useResource: vi.fn(),
                    releaseResource: vi.fn(),
                } as unknown as MusicVoiceSession,
                announce: async () => message,
                onComplete: completed,
            });

            onTestFinished(async () => {
                abort.abort();
                player.stop(true);
                await source.close();
            }, 10000);
            //when
            await adapter.requestPlayback({
                ...sessionRequest,
                trackReference: card.trackReference,
            });

            //then
            expect(errors).toEqual([]);
            expect(completed).toHaveBeenCalledOnce();
            expect(adapter.positionMs()).toBeGreaterThanOrEqual(1900);
            expect(adapter.cleanupIncomplete).toBe(false);
            expect(message.close).toHaveBeenCalledOnce();
        },
        45000,
    );

    it("should_reject_empty_output_when_extractor_exits_without_audio", async () => {
        //given
        const source = new YoutubeMusicSource(
            await fixture("music-pilot.mp3", "empty"),
            card,
        );
        const signal = new AbortController().signal;

        onTestFinished(() => source.close(), 10000);
        const resolved = await source.resolve("abcdefghijk", signal);

        //when & then
        await expect(source.open(resolved, signal)).rejects.toThrow(/empty/);
    }, 10000);

    it("should_reject_completion_when_extractor_fails_after_outputting_valid_audio", async () => {
        //given
        const source = new YoutubeMusicSource(
            await fixture("music-pilot.mp3", "fail"),
            card,
        );
        const signal = new AbortController().signal;

        onTestFinished(() => source.close(), 10000);

        //when & then
        await expect(
            (async () => {
                const stream = await source.open(
                    await source.resolve("abcdefghijk", signal),
                    signal,
                );

                stream.resume();
                await source.finished();
            })(),
        ).rejects.toThrow(/track/);
    });

    it.each([
        ["closed", "YOUTUBE_CONNECTION_CLOSED"],
        ["forbidden", "YOUTUBE_HTTP_FORBIDDEN"],
    ])(
        "should_classify_real_child_exit_without_retaining_private_stderr_when_reason_is_%s",
        async (reason, code) => {
            //given
            const extractor = await fixture(
                "music-pilot.mp3",
                `failure:${reason}`,
            );
            const source = new YoutubeMusicSource(extractor, card);
            const signal = new AbortController().signal;

            onTestFinished(() => source.close(), 10000);
            let failure: unknown;

            //when
            try {
                const stream = await source.open(
                    await source.resolve("abcdefghijk", signal),
                    signal,
                );

                stream.resume();
                await source.finished();
            } catch (cause) {
                failure = cause;
            }

            await source.close();

            //then
            expect(playbackFailureCode(failure)).toBe(code);
            expect(String(failure)).not.toContain("private");
            const leases = Array.from({ length: 8 }, () => extractor.claim());

            expect(() => extractor.claim()).toThrow("SOURCE_BUSY");
            leases.forEach((release) => release());
        },
    );
    it("should_close_extractor_and_release_capacity_when_source_is_aborted", async () => {
        //given
        const extractor = await fixture("music-pilot.mp3", "hang");
        const source = new YoutubeMusicSource(extractor, card);
        const abort = new AbortController();

        onTestFinished(() => source.close(), 10000);
        const stream = await source.open(
            await source.resolve("abcdefghijk", abort.signal),
            abort.signal,
        );

        //when
        abort.abort();
        await source.close();

        //then
        expect(stream.destroyed).toBe(true);
        const leases = Array.from({ length: 8 }, () => extractor.claim());

        expect(() => extractor.claim()).toThrow("SOURCE_BUSY");
        leases.forEach((release) => release());
    });

    it("should_stop_source_when_idle_bytes_are_missing_without_backpressure", async () => {
        //given
        const source = new YoutubeMusicSource(
            await fixture("music-pilot.mp3", "hang"),
            card,
        );
        const signal = new AbortController().signal;

        vi.useFakeTimers();
        onTestFinished(async () => {
            await source.close();
            vi.useRealTimers();
        }, 10000);
        await source.open(await source.resolve("abcdefghijk", signal), signal);
        const failed = expect(source.finished()).rejects.toThrow("idle");

        //when
        await vi.advanceTimersByTimeAsync(30_001);

        //then
        await failed;
        await source.close();
    });
});
