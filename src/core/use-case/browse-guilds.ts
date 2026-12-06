import type { UserDirectoryPort } from "@discordmusic/core/port/user-directory-port.js";
import type {
    GuildDirectoryResult,
    VoiceDirectoryResult,
} from "@discordmusic/core/model/user-directory.js";

const valid = (value: string) =>
    typeof value === "string" && value.length > 0 && value.length <= 128;

export class BrowseGuilds {
    constructor(
        private readonly configured: readonly string[],
        private readonly directory: UserDirectoryPort,
    ) {}
    async execute(
        actorId: string,
        oauthGuildIds: readonly string[],
    ): Promise<GuildDirectoryResult> {
        if (!valid(actorId)) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        const allowed = this.configured.filter((id) =>
            oauthGuildIds.includes(id),
        );

        if (allowed.length === 0) {
            return { status: "available", guilds: [] };
        }

        try {
            return await this.directory.listGuilds(actorId, allowed);
        } catch {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }
    }
}
export class BrowseVoiceChannels {
    constructor(
        private readonly configured: readonly string[],
        private readonly directory: UserDirectoryPort,
    ) {}
    async execute(
        actorId: string,
        guildId: string,
        oauthGuildIds: readonly string[],
    ): Promise<VoiceDirectoryResult> {
        if (!valid(actorId) || !valid(guildId)) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        if (
            !this.configured.includes(guildId) ||
            !oauthGuildIds.includes(guildId)
        ) {
            return { status: "rejected", code: "GUILD_UNAVAILABLE" };
        }

        try {
            return await this.directory.listVoiceChannels(actorId, guildId);
        } catch {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }
    }
}
