import type {
    GuildDirectoryResult,
    VoiceDirectoryResult,
    VoicePeers,
    VoiceRoom,
} from "@discordmusic/core/model/user-directory.js";

export interface UserDirectoryPort {
    voicePeers?(actorId: string, room: VoiceRoom): VoicePeers | undefined;
    listGuilds(
        actorId: string,
        guildIds: readonly string[],
    ): Promise<GuildDirectoryResult>;
    listVoiceChannels(
        actorId: string,
        guildId: string,
    ): Promise<VoiceDirectoryResult>;
}
