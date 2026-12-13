import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

import { youtubeMetadataUnavailable } from "@discordmusic/adapters/youtube/metadata-failure.js";

import { YoutubeProbeFailure } from "@discordmusic/adapters/youtube/probe-input.js";

export type ProbeCommand = { executable: string; prefix?: readonly string[] };

export function youtubeProbeEnvironment(
    environment: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
    const allowed = new Set([
        "systemroot",
        "windir",
        "temp",
        "tmp",
        "path",
        "os",
    ]);

    return Object.fromEntries(
        Object.entries(environment).filter(([key]) =>
            allowed.has(key.toLowerCase()),
        ),
    );
}

export function startYoutubeProcess(
    command: ProbeCommand,
    args: readonly string[],
) {
    const child = spawn(
        command.executable,
        [...(command.prefix ?? []), ...args],
        {
            shell: false,
            windowsHide: true,
            env: youtubeProbeEnvironment(process.env),
            stdio: "pipe",
        },
    );
    const closed = new Promise<number | null>((resolve, reject) => {
        child.once("error", () =>
            reject(new YoutubeProbeFailure("SOURCE_PROCESS_FAILED")),
        );
        child.once("close", resolve);
    });

    // A source failure may precede attachment of the consumer awaiting cleanup.
    void closed.catch(() => undefined);
    child.stdin.on("error", () => undefined);
    child.stdout.on("error", () => undefined);
    child.stderr.on("error", () => undefined);
    child.stderr.resume();

    return { child, closed };
}

export async function stopYoutubeProcess(
    child: ChildProcessWithoutNullStreams,
    closed: Promise<number | null>,
) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
        if (process.platform === "win32") {
            const killer = spawn(
                join(
                    process.env.SystemRoot ?? "C:\\Windows",
                    "System32/taskkill.exe",
                ),
                ["/PID", String(child.pid), "/T", "/F"],
                { shell: false, windowsHide: true, stdio: "ignore" },
            );

            killer.once("error", () => child.kill("SIGKILL"));
            killer.once("close", () => child.kill("SIGKILL"));
        } else {
            child.kill("SIGKILL");
        }
    }

    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
        await Promise.race([
            closed.catch(() => undefined),
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () =>
                        reject(
                            new YoutubeProbeFailure("SOURCE_CLEANUP_FAILED"),
                        ),
                    6000,
                );
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

async function capture(
    command: ProbeCommand,
    args: readonly string[],
    signal: AbortSignal,
    limits: {
        bytes: number;
        timeoutMs: number;
        videoId?: string | undefined;
    } = {
        bytes: 2 * 1024 * 1024,
        timeoutMs: 45_000,
    },
    argumentCheck = false,
): Promise<Buffer> {
    if (signal.aborted) {
        throw new YoutubeProbeFailure("SOURCE_ABORTED");
    }

    const process = startYoutubeProcess(command, args);
    const chunks: Buffer[] = [];
    let bytes = 0;
    let stderr = Buffer.alloc(0);
    let stderrTruncated = false;
    let failure: YoutubeProbeFailure | undefined;
    let stopping: Promise<void> | undefined;
    let rejectFailure: (error: Error) => void = () => undefined;
    const failed = new Promise<never>((_, reject) => {
        rejectFailure = reject;
    });
    const fail = (code: string) => {
        failure ??= new YoutubeProbeFailure(code);
        rejectFailure(failure);
        stopping ??= stopYoutubeProcess(process.child, process.closed);
        void stopping.catch(() => undefined);
    };
    const abort = () => fail("SOURCE_ABORTED");
    const timer = setTimeout(() => fail("SOURCE_TIMEOUT"), limits.timeoutMs);

    signal.addEventListener("abort", abort, { once: true });

    if (argumentCheck || limits.videoId) {
        process.child.stderr.on("data", (chunk: Buffer) => {
            const remaining = 4096 - stderr.length;

            stderrTruncated ||= chunk.length > remaining;

            if (remaining > 0) {
                stderr = Buffer.concat([stderr, chunk.subarray(0, remaining)]);
            }
        });
    }

    process.child.stdin.end();
    process.child.stdout.on("data", (chunk: Buffer) => {
        bytes += chunk.length;

        if (bytes > limits.bytes) {
            fail("SOURCE_OUTPUT_LIMIT");
        } else if (!failure) {
            chunks.push(chunk);
        }
    });

    try {
        const code = await Promise.race([process.closed, failed]);

        if (failure) {
            throw failure;
        }

        if (argumentCheck) {
            if (
                code !== 2 ||
                bytes !== 0 ||
                !stderr
                    .toString("utf8")
                    .includes("You must provide at least one URL.")
            ) {
                throw new YoutubeProbeFailure("SOURCE_ARGUMENTS_FAILED");
            }
        } else if (code !== 0) {
            throw new YoutubeProbeFailure(
                code === 2
                    ? "SOURCE_ARGUMENTS_FAILED"
                    : code === 1 &&
                        !stderrTruncated &&
                        limits.videoId &&
                        youtubeMetadataUnavailable(
                            stderr.toString("utf8"),
                            limits.videoId,
                        )
                      ? "SOURCE_VIDEO_UNAVAILABLE"
                      : "SOURCE_PROCESS_FAILED",
            );
        }

        return Buffer.concat(chunks);
    } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        await (stopping ?? stopYoutubeProcess(process.child, process.closed));
    }
}

export async function captureYoutubeProbe(
    command: ProbeCommand,
    args: readonly string[],
    signal: AbortSignal,
    limits?: { bytes: number; timeoutMs: number; videoId?: string | undefined },
): Promise<Buffer> {
    return capture(command, args, signal, limits);
}

export async function verifyYoutubeProbeArguments(
    command: ProbeCommand,
    args: readonly string[],
    signal: AbortSignal,
): Promise<void> {
    // Missing URL is the expected terminal error after ordinary option parsing.
    // --version and --help can exit before rejecting an unsupported option.
    await capture(
        command,
        args,
        signal,
        { bytes: 4096, timeoutMs: 15_000 },
        true,
    );
}

export async function decodeYoutubeProbeSample(
    command: ProbeCommand,
    args: readonly string[],
    ffmpegPath: string,
    signal: AbortSignal,
    expectedSeconds: number,
): Promise<{
    decodedPcmBytes: number;
    sampleSeconds: number;
    cleanupComplete: true;
}> {
    if (signal.aborted) {
        throw new YoutubeProbeFailure("SOURCE_ABORTED");
    }

    const source = startYoutubeProcess(command, args);
    const decoder = startYoutubeProcess({ executable: ffmpegPath }, [
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "pipe",
        "-i",
        "pipe:0",
        "-t",
        "5",
        "-vn",
        "-sn",
        "-dn",
        "-ac",
        "1",
        "-ar",
        "48000",
        "-f",
        "s16le",
        "pipe:1",
    ]);
    let bytes = 0;
    let inputBytes = 0;
    let failure: YoutubeProbeFailure | undefined;
    let stopping: Promise<void> | undefined;
    let rejectFailure: (error: Error) => void = () => undefined;
    const failed = new Promise<never>((_, reject) => {
        rejectFailure = reject;
    });
    const cleanup = () => {
        stopping ??= Promise.all([
            stopYoutubeProcess(source.child, source.closed),
            stopYoutubeProcess(decoder.child, decoder.closed),
        ]).then(() => undefined);
        void stopping.catch(() => undefined);

        return stopping;
    };
    const fail = (code: string) => {
        failure ??= new YoutubeProbeFailure(code);
        rejectFailure(failure);
        void cleanup();
    };
    const abort = () => fail("SOURCE_ABORTED");
    const timer = setTimeout(() => fail("SOURCE_TIMEOUT"), 45_000);

    signal.addEventListener("abort", abort, { once: true });
    source.child.stdin.end();
    source.child.stdout.on("data", (chunk: Buffer) => {
        inputBytes += chunk.length;

        if (inputBytes > 8 * 1024 * 1024) {
            fail("SOURCE_INPUT_LIMIT");
        }
    });
    decoder.child.stdout.on("data", (chunk: Buffer) => {
        bytes += chunk.length;

        if (bytes > 5 * 96000 + 4096) {
            fail("SOURCE_OUTPUT_LIMIT");
        }
    });
    const piping = pipeline(source.child.stdout, decoder.child.stdin).catch(
        () => undefined,
    );

    try {
        const code = await Promise.race([decoder.closed, failed]);

        if (failure) {
            throw failure;
        }

        if (
            code !== 0 ||
            bytes === 0 ||
            bytes < (Math.min(expectedSeconds, 5) - 0.15) * 96000
        ) {
            throw new YoutubeProbeFailure("SOURCE_DECODE_FAILED");
        }

        await cleanup();
        await piping;

        return {
            decodedPcmBytes: bytes,
            sampleSeconds: bytes / 96000,
            cleanupComplete: true,
        };
    } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        await cleanup();
        await piping;
    }
}
