import { ChannelType, PermissionFlagsBits } from "discord.js";
import type { Client } from "discord.js";

import type {
    AvailableGuild,
    GuildDirectoryResult,
    VoiceDirectoryResult,
} from "@discordmusic/core/model/user-directory.js";
import type { UserDirectoryPort } from "@discordmusic/core/port/user-directory-port.js";
import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";

const unknownMember = (cause: unknown) =>
    cause !== null &&
    typeof cause === "object" &&
    "code" in cause &&
    cause.code === 10007;

export class DiscordWebDirectory implements UserDirectoryPort {
    constructor(
        private readonly client: Client,
        private readonly isReady: () => boolean,
        private readonly signal: AbortSignal,
    ) {}
    private ready() {
        return !this.signal.aborted && this.isReady();
    }
    async listGuilds(
        actorId: string,
        guildIds: readonly string[],
    ): Promise<GuildDirectoryResult> {
        if (!isDiscordId(actorId)) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        if (!this.ready()) {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        const available: AvailableGuild[] = [];

        for (const id of guildIds) {
            const guild = this.client.guilds.cache.get(id);

            if (!guild?.available) {
                continue;
            }

            try {
                await guild.members.fetch({ user: actorId, force: true });
            } catch (cause: unknown) {
                if (unknownMember(cause)) {
                    continue;
                }

                return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
            }

            if (!this.ready()) {
                return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
            }

            if (guild.available) {
                available.push({
                    id,
                    name: guild.name,
                    ...(typeof guild.icon === "string" &&
                    /^(?:a_)?[a-f0-9]{32}$/.test(guild.icon)
                        ? {
                              iconUrl: `https://cdn.discordapp.com/icons/${id}/${guild.icon}.png?size=64`,
                          }
                        : {}),
                });
            }
        }

        return { status: "available", guilds: available };
    }
    async listVoiceChannels(
        actorId: string,
        guildId: string,
    ): Promise<VoiceDirectoryResult> {
        if (!isDiscordId(actorId) || !isDiscordId(guildId)) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        if (!this.ready()) {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        const guild = this.client.guilds.cache.get(guildId);

        if (!guild?.available) {
            return { status: "rejected", code: "GUILD_UNAVAILABLE" };
        }

        try {
            const member = await guild.members.fetch({
                user: actorId,
                force: true,
            });

            if (!this.ready()) {
                return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
            }

            const fetched = await guild.channels.fetch();

            if (!this.ready() || !guild.available) {
                return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
            }

            const current = guild.voiceStates.cache.get(actorId)?.channelId;
            const channels = [...fetched.values()].flatMap((channel) =>
                channel?.type === ChannelType.GuildVoice &&
                channel.guild.id === guildId &&
                channel
                    .permissionsFor(member)
                    ?.has([
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.Connect,
                    ])
                    ? [
                          {
                              id: channel.id,
                              name: channel.name,
                              isCurrent: channel.id === current,
                          },
                      ]
                    : [],
            );

            return { status: "available", channels };
        } catch (cause: unknown) {
            return {
                status: "rejected",
                code: unknownMember(cause)
                    ? "FORBIDDEN"
                    : "DISCORD_UNAVAILABLE",
            };
        }
    }
}
