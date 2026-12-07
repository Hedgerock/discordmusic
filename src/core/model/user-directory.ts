export interface AvailableGuild {
    readonly id: string;
    readonly name: string;
    readonly iconUrl?: string;
}
export interface AvailableVoiceChannel extends AvailableGuild {
    readonly isCurrent: boolean;
}
export interface DirectoryRejection {
    readonly status: "rejected";
    readonly code:
        | "INVALID_REQUEST"
        | "FORBIDDEN"
        | "GUILD_UNAVAILABLE"
        | "DISCORD_UNAVAILABLE";
}
export type GuildDirectoryResult =
    | {
          readonly status: "available";
          readonly guilds: readonly AvailableGuild[];
      }
    | DirectoryRejection;
export type VoiceDirectoryResult =
    | {
          readonly status: "available";
          readonly channels: readonly AvailableVoiceChannel[];
      }
    | DirectoryRejection;
