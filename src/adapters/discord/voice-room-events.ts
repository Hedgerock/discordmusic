import { Events } from "discord.js";
import type {
    Client,
    DMChannel,
    Guild,
    GuildChannel,
    GuildMember,
    PartialDMChannel,
    PartialGuildMember,
    Role,
    VoiceState,
} from "discord.js";

export function watchVoiceRooms(
    client: Client,
    configured: readonly string[],
    changed: (actorId?: string) => void,
    discover = false,
    binding?: (guildId: string) => string | undefined,
    peersChanged?: (channelId: string) => void,
) {
    const moved = (before: VoiceState, after: VoiceState) => {
        if (
            before.channelId !== after.channelId &&
            configured.includes(after.guild.id) &&
            after.id &&
            after.id !== client.user?.id
        ) {
            changed(after.id);

            if (before.channelId) {
                peersChanged?.(before.channelId);
            }

            if (after.channelId) {
                peersChanged?.(after.channelId);
            }
        }
    };
    const recovered = () => changed();
    const refresh = (guild: Guild) => {
        if (discover || configured.includes(guild.id)) {
            changed();
        }
    };

    const affected = (channel: GuildChannel | DMChannel | PartialDMChannel) => {
        if ("guildId" in channel && binding?.(channel.guildId) === channel.id) {
            changed();
        }
    };
    const roleChanged = (role: Role) => {
        if (
            binding?.(role.guild.id) &&
            role.guild.members.me?.roles.cache.has(role.id)
        ) {
            changed();
        }
    };
    const roleRemoved = (role: Role) => {
        if (binding?.(role.guild.id)) {
            changed();
        }
    };
    const memberChanged = (
        before: GuildMember | PartialGuildMember,
        member: GuildMember,
    ) => {
        if (
            member.id === client.user?.id &&
            binding?.(member.guild.id) &&
            !before.roles.cache.equals(member.roles.cache)
        ) {
            changed();
        }
    };

    client.on(Events.ChannelDelete, affected);
    client.on(Events.ChannelUpdate, affected);
    client.on(Events.GuildRoleDelete, roleRemoved);
    client.on(Events.GuildRoleUpdate, roleChanged);
    client.on(Events.GuildMemberUpdate, memberChanged);
    client.on(Events.GuildCreate, refresh);
    client.on(Events.GuildDelete, refresh);
    client.on(Events.GuildAvailable, refresh);
    client.on(Events.GuildUnavailable, refresh);
    client.on(Events.VoiceStateUpdate, moved);
    client.on(Events.ShardResume, recovered);
    client.on(Events.ShardReady, recovered);

    return () => {
        client.off(Events.ChannelDelete, affected);
        client.off(Events.ChannelUpdate, affected);
        client.off(Events.GuildRoleDelete, roleRemoved);
        client.off(Events.GuildRoleUpdate, roleChanged);
        client.off(Events.GuildMemberUpdate, memberChanged);
        client.off(Events.GuildCreate, refresh);
        client.off(Events.GuildDelete, refresh);
        client.off(Events.GuildAvailable, refresh);
        client.off(Events.GuildUnavailable, refresh);
        client.off(Events.VoiceStateUpdate, moved);
        client.off(Events.ShardResume, recovered);
        client.off(Events.ShardReady, recovered);
    };
}
