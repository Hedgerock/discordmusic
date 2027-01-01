import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import {
    bounded,
    musicLimits,
    MusicPilotFailure,
} from "@discordmusic/adapters/music/pilot-control.js";
import type { PcmObserver } from "@discordmusic/adapters/audio/audio-analysis.js";
import { PendingCleanup } from "@discordmusic/adapters/music/cleanup-confirmation.js";
import { mediaProcessEnvironment } from "@discordmusic/adapters/music/process-environment.js";

export const ffmpegSha256 =
    "ed8f66cb877087a96f5bbb40a2944f0e764f2ad8870d5cb647360d912e62bc07";

export async function verifyFfmpeg(path: string): Promise<void> {
    const hash = createHash("sha256");

    try {
        for await (const chunk of createReadStream(path, {
            highWaterMark: 1024 * 1024,
        })) {
            hash.update(chunk as Buffer);
        }
    } catch (cause: unknown) {
        throw new MusicPilotFailure("FFmpeg installation (run setup:ffmpeg)", {
            cause,
        });
    }

    if (hash.digest("hex") !== ffmpegSha256) {
        throw new MusicPilotFailure("FFmpeg binary checksum");
    }
}

export interface OpusProcess {
    /** Optional observation only; the returned close() remains responsible for cleanup. */
    readonly pid?: number | undefined;
    readonly stream: Readable;
    readonly completed: Promise<void>;
    close(): Promise<void>;
}

export function transcodeMp3(
    source: Readable,
    executable: string,
    signal: AbortSignal,
    observer?: PcmObserver,
): OpusProcess {
    return transcodeAudio(source, executable, signal, observer, "mp3");
}

export function transcodeAudio(
    source: Readable,
    executable: string,
    signal: AbortSignal,
    observer?: PcmObserver,
    format: "mp3" | "auto" = "auto",
): OpusProcess {
    signal.throwIfAborted();
    const child = spawn(
        executable,
        [
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-protocol_whitelist",
            "pipe",
            ...(format === "mp3" ? ["-f", "mp3"] : []),
            "-i",
            "pipe:0",
            ...(observer
                ? [
                      "-filter_complex",
                      "[0:a:0]aresample=48000,aformat=channel_layouts=stereo,asplit=2[opus][analysis];[analysis]pan=mono|c0=0.5*c0+0.5*c1[mono]",
                  ]
                : []),
            "-map",
            observer ? "[opus]" : "0:a:0",
            "-vn",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-c:a",
            "libopus",
            "-b:a",
            "96000",
            "-vbr",
            "off",
            "-frame_duration",
            "20",
            "-application",
            "audio",
            "-flush_packets",
            "1",
            "-f",
            "ogg",
            "pipe:1",
            ...(observer
                ? [
                      "-map",
                      "[mono]",
                      "-vn",
                      "-ar",
                      "48000",
                      "-ac",
                      "1",
                      "-c:a",
                      "pcm_f32le",
                      "-flush_packets",
                      "1",
                      "-f",
                      "f32le",
                      "pipe:3",
                  ]
                : []),
        ],
        {
            env: mediaProcessEnvironment("ffmpeg"),
            stdio: [
                "pipe",
                "pipe",
                "pipe",
                ...(observer ? ["pipe" as const] : []),
            ],
            windowsHide: true,
            shell: false,
        },
    );
    const pcm = observer ? (child.stdio[3] as Readable) : undefined;
    let activeObserver = observer;
    const analysisFailed = () => {
        const current = activeObserver;

        activeObserver = undefined;

        try {
            current?.fail();
        } catch {
            /* Analysis does not own audio. */
        }
    };

    // Always drain the pipe, including after an observer failure or capacity denial.
    pcm?.on("data", (chunk: Buffer) => {
        try {
            activeObserver?.push(chunk);
        } catch {
            analysisFailed();
        }
    });
    pcm?.once("end", () => {
        try {
            activeObserver?.end();
        } catch {
            analysisFailed();
        }
    });
    pcm?.on("error", analysisFailed);
    let closed = false;
    let release: Promise<void> | undefined;
    const ended = new Promise<void>((resolve) => {
        child.once("close", () => {
            closed = true;
            resolve();
        });
    });
    const exit = new Promise<void>((resolve, reject) => {
        child.once("error", (cause) =>
            reject(new MusicPilotFailure("FFmpeg spawn", { cause })),
        );
        child.once("close", (code) =>
            code === 0
                ? resolve()
                : reject(new MusicPilotFailure("FFmpeg exit")),
        );
    });

    // Draining stderr prevents a blocked child; provider-controlled bytes are never logged.
    child.stderr.resume();
    const input = pipeline(source, child.stdin, { signal });
    const completed = Promise.all([input, exit]).then(() => {});

    void completed.catch(() => {});
    const cancel = () => {
        source.destroy();
        child.stdin.destroy();
        child.stdout.destroy();
        pcm?.destroy();

        if (!closed) {
            child.kill("SIGKILL");
        }
    };

    signal.addEventListener("abort", cancel, { once: true });
    child.stdout.on("error", () => {});
    child.stdin.on("error", () => {});

    return {
        pid: child.pid,
        stream: child.stdout,
        completed,
        close() {
            release ??= (async () => {
                signal.removeEventListener("abort", cancel);
                cancel();
                const drained = input.catch(() => {});

                try {
                    await bounded(ended, musicLimits.exit, "FFmpeg cleanup");
                    await bounded(
                        drained,
                        musicLimits.exit,
                        "FFmpeg input cleanup",
                    );
                } catch (cause: unknown) {
                    if (cause instanceof MusicPilotFailure) {
                        throw new PendingCleanup(
                            cause.phase,
                            Promise.all([ended, drained]),
                        );
                    }

                    throw cause;
                }
            })();

            return release;
        },
    };
}
