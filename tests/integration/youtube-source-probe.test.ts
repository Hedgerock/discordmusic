import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, onTestFinished } from "vitest";

import {
    captureYoutubeProbe,
    decodeYoutubeProbeSample,
    verifyYoutubeProbeArguments,
} from "@discordmusic/adapters/youtube/probe-process.js";
import { verifyYoutubeProbe } from "@discordmusic/app/run-youtube-source-probe.js";

const ffmpeg = fileURLToPath(
    new URL(
        "../../tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe",
        import.meta.url,
    ),
);
const fixture = fileURLToPath(
    new URL("../../fixtures/audio/music-pilot.mp3", import.meta.url),
);

async function command(code: string) {
    const directory = await mkdtemp(join(tmpdir(), "dm-youtube-probe-"));
    const script = join(directory, "extractor.mjs");

    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    await writeFile(script, code);

    return { executable: process.execPath, prefix: [script] };
}

describe("YouTube source probe child process boundaries", () => {
    it("should_accept_options_when_offline_parser_reaches_missing_url_error", async () => {
        //given
        const extractor = await command(
            'console.error("You must provide at least one URL."); process.exitCode = 2',
        );

        //when & then
        await expect(
            verifyYoutubeProbeArguments(
                extractor,
                [],
                new AbortController().signal,
            ),
        ).resolves.toBeUndefined();
    });

    it("should_reject_unknown_options_when_version_would_exit_before_parser_validation", async () => {
        //given
        const extractor = await command(`
            if (process.argv.includes("--version")) {
                console.log("2026.12.06");
            } else {
                console.error("no such option: --unsupported-option");
                process.exitCode = 2;
            }
        `);

        //when
        const version = await captureYoutubeProbe(
            extractor,
            ["--version", "--unsupported-option"],
            new AbortController().signal,
        );

        //then
        expect(version.toString().trim()).toBe("2026.12.06");
        await expect(
            verifyYoutubeProbeArguments(
                extractor,
                ["--unsupported-option"],
                new AbortController().signal,
            ),
        ).rejects.toThrow("SOURCE_ARGUMENTS_FAILED");
    });

    it("should_reject_preflight_when_early_version_exit_avoids_missing_url_validation", async () => {
        //given
        const extractor = await command('console.log("2026.12.06")');

        //when & then
        await expect(
            verifyYoutubeProbeArguments(
                extractor,
                ["--version"],
                new AbortController().signal,
            ),
        ).rejects.toThrow("SOURCE_ARGUMENTS_FAILED");
    });

    it("should_identify_argument_failure_when_metadata_child_exits_with_usage_code", async () => {
        //given
        const extractor = await command(
            'console.error("private header=secret"); process.exitCode = 2',
        );

        //when & then
        await expect(
            captureYoutubeProbe(extractor, [], new AbortController().signal),
        ).rejects.toThrow("SOURCE_ARGUMENTS_FAILED");
    });

    it("should_capture_json_without_inheriting_secrets_when_offline_extractor_finishes", async () => {
        //given
        const extractor = await command(
            "console.log(JSON.stringify({args: process.argv.slice(2), options: process.env.NODE_OPTIONS ?? null}))",
        );

        //when
        const output = await captureYoutubeProbe(
            extractor,
            ["https://www.youtube.com/watch?v=lrSV2JAAOG8&list=RDlrSV2JAAOG8"],
            new AbortController().signal,
        );

        //then
        expect(JSON.parse(output.toString())).toEqual({
            args: [
                "https://www.youtube.com/watch?v=lrSV2JAAOG8&list=RDlrSV2JAAOG8",
            ],
            options: null,
        });
    });

    it.each(["whole", "split", "truncated", "other_id", "success", "usage"])(
        "should_classify_only_complete_matching_metadata_failure_when_child_output_is_%s",
        async (mode) => {
            //given
            const message =
                "ERROR: [youtube] hIkeKUVzjdI: Video unavailable. This video is not available\n";
            const extractor = await command(`
                const message = ${JSON.stringify(message)};
                ${mode === "truncated" ? 'process.stderr.write("x".repeat(4096));' : ""}
                process.stderr.write(message.slice(0, 30));
                setTimeout(() => {
                    process.stderr.write(message.slice(30));
                    process.exitCode = ${mode === "success" ? 0 : mode === "usage" ? 2 : 1};
                }, ${mode === "split" ? 30 : 0});
            `);
            //when
            const operation = captureYoutubeProbe(
                extractor,
                [],
                new AbortController().signal,
                {
                    bytes: 4096,
                    timeoutMs: 5000,
                    videoId:
                        mode === "other_id" ? "abcdefghijk" : "hIkeKUVzjdI",
                },
            );

            //then
            if (mode === "success") {
                await expect(operation).resolves.toHaveLength(0);
            } else {
                const error = await operation.catch((cause: unknown) => cause);

                expect(String(error)).toBe(
                    "Error: " +
                        (mode === "usage"
                            ? "SOURCE_ARGUMENTS_FAILED"
                            : mode === "whole" || mode === "split"
                              ? "SOURCE_VIDEO_UNAVAILABLE"
                              : "SOURCE_PROCESS_FAILED"),
                );
                expect(JSON.stringify(error)).not.toContain(
                    "Video unavailable",
                );
            }
        },
    );
    it("should_classify_an_age_gate_without_exposing_provider_advice", async () => {
        //given
        const extractor = await command(
            'console.error("ERROR: [youtube] abcdefghijk: Sign in to confirm your age. This video may be inappropriate for some users. Use --cookies-from-browser or --cookies for the authentication. See private-advice"); process.exitCode=1',
        );

        //when
        const operation = captureYoutubeProbe(
            extractor,
            [],
            new AbortController().signal,
            {
                bytes: 4096,
                timeoutMs: 5000,
                videoId: "abcdefghijk",
            },
        );

        //then
        await expect(operation).rejects.toThrow(/^YOUTUBE_AGE_RESTRICTED$/);
    });
    it("should_hide_provider_stderr_when_extractor_exits_with_failure", async () => {
        //given
        const extractor = await command(
            'console.error("signature=secret"); process.exitCode=1',
        );

        //when & then
        await expect(
            captureYoutubeProbe(extractor, [], new AbortController().signal),
        ).rejects.toThrow("SOURCE_PROCESS_FAILED");
    });

    it("should_stop_child_when_output_exceeds_budget", async () => {
        //given
        const extractor = await command(
            'setInterval(() => process.stdout.write("x".repeat(4096)), 1)',
        );

        //when & then
        await expect(
            captureYoutubeProbe(extractor, [], new AbortController().signal, {
                bytes: 1024,
                timeoutMs: 3000,
            }),
        ).rejects.toThrow("SOURCE_OUTPUT_LIMIT");
    }, 15_000);

    it("should_stop_child_when_extractor_deadline_expires", async () => {
        //given
        const extractor = await command("setInterval(() => {}, 1000)");

        //when & then
        await expect(
            captureYoutubeProbe(extractor, [], new AbortController().signal, {
                bytes: 1024,
                timeoutMs: 300,
            }),
        ).rejects.toThrow("SOURCE_TIMEOUT");
    }, 15_000);

    it("should_stop_child_when_probe_is_cancelled", async () => {
        //given
        const extractor = await command(
            'process.stdout.write("ready"); setInterval(() => {}, 1000)',
        );
        const controller = new AbortController();
        const operation = captureYoutubeProbe(extractor, [], controller.signal);

        //when
        controller.abort();

        //then
        await expect(operation).rejects.toThrow("SOURCE_ABORTED");
    }, 15_000);

    it("should_reject_execution_when_binary_path_is_missing", async () => {
        //given & when & then
        await expect(
            captureYoutubeProbe(
                { executable: "missing-extractor-executable.exe" },
                [],
                new AbortController().signal,
            ),
        ).rejects.toThrow("SOURCE_PROCESS_FAILED");
    });

    it("should_decode_own_signal_with_auto_container_detection_when_offline_source_streams_audio", async () => {
        //given
        const extractor = await command(
            `import {createReadStream} from 'node:fs'; createReadStream(${JSON.stringify(fixture)}).pipe(process.stdout)`,
        );

        //when
        const result = await decodeYoutubeProbeSample(
            extractor,
            [],
            ffmpeg,
            new AbortController().signal,
            2,
        );

        //then
        expect(result.sampleSeconds).toBeGreaterThanOrEqual(1.85);
        expect(result.sampleSeconds).toBeLessThanOrEqual(2.15);
        expect(result.cleanupComplete).toBe(true);
    }, 30_000);

    it("should_reject_invalid_audio_when_decoder_cannot_read_container", async () => {
        //given
        const extractor = await command('process.stdout.write("not audio")');

        //when & then
        await expect(
            decodeYoutubeProbeSample(
                extractor,
                [],
                ffmpeg,
                new AbortController().signal,
                2,
            ),
        ).rejects.toThrow("SOURCE_DECODE_FAILED");
    }, 30_000);

    it("should_release_both_processes_when_audio_probe_is_aborted", async () => {
        //given
        const extractor = await command("setInterval(() => {}, 1000)");
        const controller = new AbortController();
        const operation = decodeYoutubeProbeSample(
            extractor,
            [],
            ffmpeg,
            controller.signal,
            2,
        );

        //when
        controller.abort();

        //then
        await expect(operation).rejects.toThrow("SOURCE_ABORTED");
    }, 15_000);

    it("should_reject_binary_when_file_has_unapproved_contents", async () => {
        //given
        const extractor = await command("// fixture");
        const path = extractor.prefix[0]!;

        //when & then
        expect((await readFile(path)).length).toBeGreaterThan(0);
        await expect(verifyYoutubeProbe(path)).rejects.toThrow(
            "SOURCE_BINARY_CHECKSUM",
        );
    });
});
