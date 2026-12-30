import { ChannelType, PermissionFlagsBits } from "discord.js";
import type {
    Client,
    Guild,
    GuildBasedChannel,
    GuildMember,
    VoiceChannel,
} from "discord.js";

import type {
    AvailableGuild,
    GuildDirectoryResult,
    VoiceDirectoryResult,
    VoiceRoom,
} from "@discordmusic/core/model/user-directory.js";
import type { UserDirectoryPort } from "@discordmusic/core/port/user-directory-port.js";
import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";
import { voicePeers } from "@discordmusic/adapters/discord/voice-peers.js";

const unknownMember = (cause: unknown) =>
    cause !== null &&
    typeof cause === "object" &&
    "code" in cause &&
    cause.code === 10007;

function accessibleVoice(
    channel: GuildBasedChannel | null | undefined,
    guildId: string,
    member: GuildMember,
): channel is VoiceChannel {
    return (
        channel?.type === ChannelType.GuildVoice &&
        channel.guild.id === guildId &&
        channel
            .permissionsFor(member)
            ?.has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.Connect,
            ]) === true
    );
}

const fetchChannels = (guild: Guild) => guild.channels.fetch();

// Only share an unfinished Discord read. Membership, permissions and current
// voice are evaluated independently for every request.
export class GuildChannelReads {
    private generation = 0;
    private readonly pending = new Map<
        Guild,
        ReturnType<typeof fetchChannels>
    >();

    read(guild: Guild, signal: AbortSignal) {
        const existing = this.pending.get(guild);

        if (existing) {
            return existing;
        }

        const release = () => {
            signal.removeEventListener("abort", release);

            if (this.pending.get(guild) === reading) {
                this.pending.delete(guild);
            }
        };
        const generation = this.generation;
        const reading = fetchChannels(guild)
            .then((channels) => {
                if (generation !== this.generation) {
                    throw new Error("Discord connection changed");
                }

                return channels;
            })
            .finally(release);

        this.pending.set(guild, reading);
        signal.addEventListener("abort", release, { once: true });

        return reading;
    }

    clear() {
        this.generation++;
        this.pending.clear();
    }
}

export class DiscordWebDirectory implements UserDirectoryPort {
    constructor(
        private readonly client: Client,
        private readonly isReady: () => boolean,
        private readonly signal: AbortSignal,
        private readonly reads = new GuildChannelReads(),
    ) {}
    private ready() {
        return !this.signal.aborted && this.isReady();
    }
    voicePeers(actorId: string, { guildId, channelId }: VoiceRoom) {
        const guild = this.client.guilds.cache.get(guildId);

        if (!this.ready() || !guild?.available) {
            return;
        }

        const state = guild.voiceStates.cache.get(actorId);
        const channel = guild.channels.cache.get(channelId);

        if (
            state?.channelId !== channelId ||
            !state.member ||
            !accessibleVoice(channel, guildId, state.member)
        ) {
            return;
        }

        return voicePeers(guild.voiceStates.cache.values(), actorId, channelId);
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

            let member: GuildMember;

            try {
                member = await guild.members.fetch({
                    user: actorId,
                    force: true,
                });
            } catch (cause: unknown) {
                if (unknownMember(cause)) {
                    continue;
                }

                return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
            }

            if (!this.ready()) {
                return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
            }

            if (guild.available && this.client.guilds.cache.get(id) === guild) {
                const voiceId = guild.voiceStates.cache.get(actorId)?.channelId;
                const voice = voiceId
                    ? guild.channels.cache.get(voiceId)
                    : undefined;

                available.push({
                    id,
                    name: guild.name,
                    ...(member.permissions?.has(PermissionFlagsBits.ManageGuild)
                        ? { canManageGuild: true }
                        : {}),
                    ...(accessibleVoice(voice, id, member)
                        ? { hasCurrentVoice: true }
                        : {}),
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

            const fetched = await this.reads.read(guild, this.signal);

            if (
                !this.ready() ||
                !guild.available ||
                this.client.guilds.cache.get(guildId) !== guild
            ) {
                return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
            }

            const current = guild.voiceStates.cache.get(actorId)?.channelId;
            const channels = [...fetched.values()].flatMap((channel) =>
                accessibleVoice(channel, guildId, member)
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
