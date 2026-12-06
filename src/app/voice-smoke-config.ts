import { VoiceSmokeFailure } from "@discordmusic/adapters/discord/voice-smoke-failure.js";

export interface VoiceSmokeConfig {
    readonly token: string;
    readonly guildId: string;
    readonly voiceChannelId: string;
}

export function readVoiceSmokeConfig(
    environment: NodeJS.ProcessEnv,
): VoiceSmokeConfig {
    const token = environment.DISCORD_TOKEN?.trim();

    if (!token) {
        throw new VoiceSmokeFailure("configuration: DISCORD_TOKEN is required");
    }

    return {
        token,
        guildId: readSnowflake(
            environment.DISCORD_GUILD_ID,
            "DISCORD_GUILD_ID",
        ),
        voiceChannelId: readSnowflake(
            environment.DISCORD_VOICE_CHANNEL_ID,
            "DISCORD_VOICE_CHANNEL_ID",
        ),
    };
}

function readSnowflake(value: string | undefined, name: string): string {
    const normalized = value?.trim();

    if (
        !normalized ||
        !/^[1-9][0-9]{0,19}$/.test(normalized) ||
        BigInt(normalized) > 2n ** 64n - 1n
    ) {
        throw new VoiceSmokeFailure(
            `configuration: ${name} must be a positive 64-bit decimal ID`,
        );
    }

    return normalized;
}
