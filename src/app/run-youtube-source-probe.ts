import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

import { verifyFfmpeg } from "@discordmusic/adapters/audio/ffmpeg-opus.js";
import {
    normalizeYoutubeProbe,
    parseYoutubeProbeLink,
    youtubeProbeArguments,
    YoutubeProbeFailure,
    youtubeProbeSha256,
    youtubeProbeVersion,
    youtubeRadioLimit,
} from "@discordmusic/adapters/youtube/probe-input.js";
import {
    captureYoutubeProbe,
    decodeYoutubeProbeSample,
    verifyYoutubeProbeArguments,
} from "@discordmusic/adapters/youtube/probe-process.js";

const executable = fileURLToPath(
    new URL("../../tools/yt-dlp/yt-dlp.exe", import.meta.url),
);
const ffmpeg = fileURLToPath(
    new URL(
        "../../tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe",
        import.meta.url,
    ),
);

export async function verifyYoutubeProbe(path: string): Promise<void> {
    try {
        const info = await stat(path);

        if (!info.isFile() || info.size !== 23634477) {
            throw new YoutubeProbeFailure("SOURCE_BINARY_CHECKSUM");
        }

        const hash = createHash("sha256");

        await pipeline(createReadStream(path), hash);

        if (hash.digest("hex") !== youtubeProbeSha256) {
            throw new YoutubeProbeFailure("SOURCE_BINARY_CHECKSUM");
        }
    } catch (error) {
        if (error instanceof YoutubeProbeFailure) {
            throw error;
        }

        throw new YoutubeProbeFailure("SOURCE_BINARY_MISSING");
    }
}

function json(buffer: Buffer): unknown {
    try {
        return JSON.parse(buffer.toString("utf8"));
    } catch {
        throw new YoutubeProbeFailure("INVALID_SOURCE_METADATA");
    }
}

export async function runYoutubeSourceProbe(
    environment: NodeJS.ProcessEnv,
    args: string[],
    signal: AbortSignal,
    phase: (name: string) => void = () => undefined,
) {
    if (
        args.some(
            (arg) => !["--track", "--radio", "--metadata-only"].includes(arg),
        ) ||
        new Set(args).size !== args.length ||
        (args.includes("--track") && args.includes("--radio"))
    ) {
        throw new YoutubeProbeFailure("INVALID_PROBE_ARGUMENTS");
    }

    const link = parseYoutubeProbeLink(
        environment.YOUTUBE_PROBE_URL ?? "",
        args.includes("--track")
            ? "track"
            : args.includes("--radio")
              ? "radio"
              : undefined,
    );
    const command = { executable };
    const common = youtubeProbeArguments(process.execPath);
    const track = parseYoutubeProbeLink(link.url, "track");
    const metadataOnly = args.includes("--metadata-only");

    phase("binary verification");
    await verifyYoutubeProbe(executable);

    if (!metadataOnly) {
        await verifyFfmpeg(ffmpeg);
    }

    phase("argument verification");
    await verifyYoutubeProbeArguments(command, common, signal);
    phase("seed metadata");
    const seed = normalizeYoutubeProbe(
        json(
            await captureYoutubeProbe(
                command,
                [
                    ...common,
                    "--no-playlist",
                    "--skip-download",
                    "--dump-single-json",
                    "--",
                    track.url,
                ],
                signal,
            ),
        ),
        track,
    )[0]!;
    let items = [seed];

    if (link.kind === "radio") {
        phase("radio queue");
        items = normalizeYoutubeProbe(
            json(
                await captureYoutubeProbe(
                    command,
                    [
                        ...common,
                        "--yes-playlist",
                        "--flat-playlist",
                        "--skip-download",
                        "--dump-single-json",
                        "--playlist-end",
                        String(youtubeRadioLimit),
                        "--",
                        link.url,
                    ],
                    signal,
                ),
            ),
            link,
        );
        items[0] = seed;
    }

    let sample: Awaited<ReturnType<typeof decodeYoutubeProbeSample>> | null =
        null;

    if (!metadataOnly) {
        phase("seed audio sample");
        sample = await decodeYoutubeProbeSample(
            command,
            [
                ...common,
                "--no-playlist",
                "--no-part",
                "--downloader",
                "native",
                "--format",
                "bestaudio[protocol=https]/best[protocol=https]",
                "--output",
                "-",
                "--",
                track.url,
            ],
            ffmpeg,
            signal,
            seed.durationSeconds!,
        );
    }

    return {
        schema: 1,
        extractorVersion: youtubeProbeVersion,
        kind: link.kind,
        seedVideoId: link.videoId,
        limit: link.kind === "radio" ? youtubeRadioLimit : 1,
        itemCount: items.length,
        queueScope:
            link.kind === "radio"
                ? "bounded_public_radio_sample"
                : "single_video",
        fullTrackVerified: false,
        discordPlaybackVerified: false,
        items,
        sample,
    };
}
