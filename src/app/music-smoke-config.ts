import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

import { approvedTrack } from "@discordmusic/adapters/audius/approved-track.js";
import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";
import { readVoiceSmokeConfig } from "@discordmusic/app/voice-smoke-config.js";

export function readMusicSmokeConfig(environment: NodeJS.ProcessEnv) {
    const discord = readVoiceSmokeConfig(environment);
    const textChannelId = environment.DISCORD_TEXT_CHANNEL_ID?.trim();

    if (
        !textChannelId ||
        !/^[1-9][0-9]{0,19}$/.test(textChannelId) ||
        BigInt(textChannelId) > 2n ** 64n - 1n
    ) {
        throw new MusicPilotFailure("configuration: DISCORD_TEXT_CHANNEL_ID");
    }

    const trackId = environment.AUDIUS_TRACK_ID?.trim();

    if (trackId !== approvedTrack.id) {
        throw new MusicPilotFailure(
            "configuration: AUDIUS_TRACK_ID must be B0aN9 for this pilot",
        );
    }

    const ffmpegPath =
        environment.FFMPEG_PATH?.trim() ||
        fileURLToPath(
            new URL(
                "../../tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe",
                import.meta.url,
            ),
        );

    if (!isAbsolute(ffmpegPath)) {
        throw new MusicPilotFailure(
            "configuration: FFMPEG_PATH must be absolute",
        );
    }

    const apiKey = environment.AUDIUS_API_KEY?.trim();

    return {
        ...discord,
        textChannelId,
        trackId,
        ffmpegPath,
        ...(apiKey ? { apiKey } : {}),
    };
}
