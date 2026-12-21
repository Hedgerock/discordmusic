import { Events } from "discord.js";
import type { Client, VoiceState } from "discord.js";

export function watchVoiceRooms(
    client: Client,
    configured: readonly string[],
    changed: (actorId?: string) => void,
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

    client.on(Events.VoiceStateUpdate, moved);
    client.on(Events.ShardResume, recovered);
    client.on(Events.ShardReady, recovered);

    return () => {
        client.off(Events.VoiceStateUpdate, moved);
        client.off(Events.ShardResume, recovered);
        client.off(Events.ShardReady, recovered);
    };
}
