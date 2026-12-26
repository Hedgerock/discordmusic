import { Events } from "discord.js";
import type { Client, Guild, VoiceState } from "discord.js";

export function watchVoiceRooms(
    client: Client,
    configured: readonly string[],
    changed: (actorId?: string) => void,
    discover = false,
) {
    const guilds = new Set(configured);
    const moved = (before: VoiceState, after: VoiceState) => {
        if (
            before.channelId !== after.channelId &&
            guilds.has(after.guild.id) &&
            after.id &&
            after.id !== client.user?.id
        ) {
            changed(after.id);
        }
    };
    const recovered = () => changed();
    const refresh = (guild: Guild) => {
        if (discover || guilds.has(guild.id)) {
            changed();
        }
    };

    client.on(Events.GuildCreate, refresh);
    client.on(Events.GuildDelete, refresh);
    client.on(Events.GuildAvailable, refresh);
    client.on(Events.GuildUnavailable, refresh);
    client.on(Events.VoiceStateUpdate, moved);
    client.on(Events.ShardResume, recovered);
    client.on(Events.ShardReady, recovered);

    return () => {
        client.off(Events.GuildCreate, refresh);
        client.off(Events.GuildDelete, refresh);
        client.off(Events.GuildAvailable, refresh);
        client.off(Events.GuildUnavailable, refresh);
        client.off(Events.VoiceStateUpdate, moved);
        client.off(Events.ShardResume, recovered);
        client.off(Events.ShardReady, recovered);
    };
}
