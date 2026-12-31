import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";
import type { GuildPlaybackConfig } from "@discordmusic/adapters/discord/session-channels.js";
import { BackendFailure } from "@discordmusic/app/backend-failure.js";
import { readWebAuthConfig } from "@discordmusic/app/web-auth-config.js";
import type { WebAuthConfig } from "@discordmusic/app/web-auth-config.js";

export interface BackendConfig {
    readonly token: string;
    readonly guilds: readonly GuildPlaybackConfig[];
    readonly discoverGuilds?: boolean;
    readonly ffmpegPath: string;
    readonly apiKey?: string;
    readonly youtubeApiKey?: string;
    readonly youtubeDataDailyLimit?: number;
    readonly youtubePlayback?: boolean;
    readonly port: number;
    readonly auth?: WebAuthConfig;
    readonly diagnostics?: boolean;
}
export function readBackendConfig(
    environment: NodeJS.ProcessEnv,
): BackendConfig {
    const options = readBackendOptions(environment);
    const guildId = readId(environment.DISCORD_GUILD_ID, "DISCORD_GUILD_ID");
    const textChannelId = readId(
        environment.DISCORD_TEXT_CHANNEL_ID,
        "DISCORD_TEXT_CHANNEL_ID",
    );

    return { ...options, guilds: [{ guildId, textChannelId }] };
}
export function readBackendOptions(
    environment: NodeJS.ProcessEnv,
): Omit<BackendConfig, "guilds"> {
    const token = environment.DISCORD_TOKEN?.trim();

    if (!token) {
        throw new BackendFailure("configuration: DISCORD_TOKEN is required");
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
        throw new BackendFailure("configuration: FFMPEG_PATH must be absolute");
    }

    const portText = environment.SERVER_PORT?.trim() || "3001";

    if (!/^\d{1,5}$/.test(portText) || Number(portText) > 65535) {
        throw new BackendFailure(
            "configuration: SERVER_PORT must be between 0 and 65535",
        );
    }

    const apiKey = environment.AUDIUS_API_KEY?.trim();
    const youtubeApiKey = environment.YOUTUBE_API_KEY?.trim();
    const daily = environment.YOUTUBE_DATA_DAILY_LIMIT?.trim();

    if (
        daily &&
        (!/^[1-9]\d*$/.test(daily) || !Number.isSafeInteger(Number(daily)))
    ) {
        throw new BackendFailure(
            "configuration: YOUTUBE_DATA_DAILY_LIMIT must be a positive integer",
        );
    }

    const youtubePlayback = environment.YOUTUBE_PLAYBACK_ENABLED?.trim();

    if (youtubePlayback && !["0", "1"].includes(youtubePlayback)) {
        throw new BackendFailure(
            "configuration: YOUTUBE_PLAYBACK_ENABLED must be 0 or 1",
        );
    }

    const auth = readWebAuthConfig(environment);
    const diagnostics = environment.MUSIC_DIAGNOSTICS?.trim();

    if (diagnostics && diagnostics !== "0" && diagnostics !== "1") {
        throw new BackendFailure(
            "configuration: MUSIC_DIAGNOSTICS must be 0 or 1",
        );
    }

    return {
        token,
        ffmpegPath,
        port: Number(portText),
        ...(apiKey ? { apiKey } : {}),
        ...(youtubeApiKey ? { youtubeApiKey } : {}),
        ...(daily ? { youtubeDataDailyLimit: Number(daily) } : {}),
        ...(youtubePlayback === "1" ? { youtubePlayback: true } : {}),
        ...(auth ? { auth } : {}),
        ...(diagnostics === "1" ? { diagnostics: true } : {}),
    };
}
export function readId(
    value: string | undefined,
    name:
        | "DISCORD_GUILD_ID"
        | "DISCORD_TEXT_CHANNEL_ID"
        | "DISCORD_VOICE_CHANNEL_ID"
        | "DISCORD_TEST_USER_ID",
): string {
    const normalized = value?.trim();

    if (!normalized || !isDiscordId(normalized)) {
        throw new BackendFailure(
            `configuration: ${name} must be a positive 64-bit decimal ID`,
        );
    }

    return normalized;
}
