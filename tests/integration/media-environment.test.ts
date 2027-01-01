import { spawn } from "node:child_process";
import { basename } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { AudioAnalysis } from "@discordmusic/adapters/audio/audio-analysis.js";
import { transcodeMp3 } from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import { mediaProcessEnvironment } from "@discordmusic/adapters/music/process-environment.js";
import { decodeYoutubeProbeSample } from "@discordmusic/adapters/youtube/probe-process.js";

vi.mock("node:child_process", { spy: true });

const ffmpeg = fileURLToPath(
    new URL(
        "../../tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe",
        import.meta.url,
    ),
);

describe("media process environment", () => {
    it("should_forward_only_the_system_paths_for_native_tools", () => {
        //given
        const paths = { SystemRoot: "windows", WINDIR: "windows" };
        const source = {
            ...paths,
            Path: "tools",
            tEmP: "temp",
            Tmp: "tmp",
            OS: "Windows_NT",
            DISCORD_CLIENT_SECRET: "private",
            YOUTUBE_QUOTA_ADMIN_IDS: "private",
            FFREPORT: "private",
            FUTURE_SETTING: "private",
        };

        //when & then
        expect(mediaProcessEnvironment("ffmpeg", source)).toEqual(paths);
        expect(mediaProcessEnvironment("taskkill", source)).toEqual(paths);
        expect(mediaProcessEnvironment("yt-dlp", source)).toEqual({
            ...paths,
            Path: "tools",
            tEmP: "temp",
            Tmp: "tmp",
            OS: "Windows_NT",
        });
    });

    it("should_restrict_each_launch_during_playback_and_probe_cancellation", async () => {
        //given
        const calls = vi.mocked(spawn).mockClear().mock.calls;
        const abort = new AbortController();
        const extractor = {
            executable: process.execPath,
            prefix: ["-e", "setTimeout(() => {}, 10000)"],
        };

        vi.stubEnv("DM_PRIVATE_MARKER", "fixture");
        onTestFinished(() => {
            vi.unstubAllEnvs();
        });
        const audio = transcodeMp3(new PassThrough(), ffmpeg, abort.signal);

        onTestFinished(() => audio.close());

        //when
        const probe = decodeYoutubeProbeSample(
            extractor,
            [],
            ffmpeg,
            abort.signal,
            2,
        );

        abort.abort();
        await expect(probe).rejects.toThrow("SOURCE_ABORTED");
        await audio.close();

        //then
        const launched = calls.map(([file]) => basename(file));

        expect(launched.filter((file) => file === "ffmpeg.exe")).toHaveLength(
            2,
        );
        expect(launched).toContain(basename(process.execPath));

        if (process.platform === "win32") {
            expect(launched).toContain("taskkill.exe");
        }

        for (const [file, , options] of calls) {
            const tool =
                file === process.execPath
                    ? "yt-dlp"
                    : file === ffmpeg
                      ? "ffmpeg"
                      : "taskkill";

            // Keep parent environment names and values out of failure output.
            const names = Object.keys(options.env ?? {}).sort();
            const expected = Object.keys(mediaProcessEnvironment(tool)).sort();

            expect(options.env !== undefined).toBe(true);
            expect(names.length).toBe(expected.length);
            expect(names.every((name, i) => name === expected[i])).toBe(true);
        }

        expect(process.env.DM_PRIVATE_MARKER).toBe("fixture");
    }, 15_000);

    it("should_start_the_analysis_worker_without_parent_environment_or_node_flags", async () => {
        //given
        const script = `
            import { parentPort } from "node:worker_threads";
            const clean = !Object.keys(process.env).length && !process.execArgv.length;
            parentPort.postMessage({ kind: clean ? "ready" : "unexpected" });
            parentPort.on("message", () => {});
        `;
        const pool = new AudioAnalysis({
            workerUrl: new URL(
                "data:text/javascript," + encodeURIComponent(script),
            ),
        });

        onTestFinished(async () => {
            expect(await pool.close()).toBe(true);
        });

        //when
        const lease = pool.open("fixture", 2_000);

        //then
        expect(await lease.ready).toBe(true);
    });
});
