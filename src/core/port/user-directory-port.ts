import type {
    GuildDirectoryResult,
    VoiceDirectoryResult,
} from "@discordmusic/core/model/user-directory.js";

export interface UserDirectoryPort {
    listGuilds(
        actorId: string,
        guildIds: readonly string[],
    ): Promise<GuildDirectoryResult>;
    listVoiceChannels(
        actorId: string,
        guildId: string,
    ): Promise<VoiceDirectoryResult>;
}
