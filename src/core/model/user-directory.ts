export interface AvailableGuild {
    readonly id: string;
    readonly name: string;
    readonly iconUrl?: string;
    readonly hasCurrentVoice?: boolean;
    readonly canManageGuild?: true;
}
export interface AvailableVoiceChannel extends Pick<
    AvailableGuild,
    "id" | "name"
> {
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
