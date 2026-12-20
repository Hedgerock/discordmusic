import { ChannelType, Events, PermissionFlagsBits } from "discord.js";
import type { Client, TextChannel, VoiceChannel, VoiceState } from "discord.js";

const emptyRoomGraceMs = 15_000;

export function watchQueueListeners(
    client: Client,
    voice: VoiceChannel,
    onEmpty: () => void,
) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const occupied = () => {
        for (const state of voice.guild.voiceStates.cache.values()) {
            if (
                state.channelId === voice.id &&
                state.id !== client.user?.id &&
                !(
                    state.member?.user.bot ??
                    client.users.cache.get(state.id)?.bot
                )
            ) {
                return true;
            }
        }

        return false;
    };
    const check = () => {
        if (occupied()) {
            clearTimeout(timer);
            timer = undefined;
        } else if (!timer) {
            timer = setTimeout(() => {
                timer = undefined;

                if (!occupied()) {
                    onEmpty();
                }
            }, emptyRoomGraceMs);
            timer.unref();
        }
    };
    const changed = (previous: VoiceState, next: VoiceState) => {
        if (previous.channelId === voice.id || next.channelId === voice.id) {
            check();
        }
    };

    client.on(Events.VoiceStateUpdate, changed);
    check();

    return () => {
        clearTimeout(timer);
        client.off(Events.VoiceStateUpdate, changed);
    };
}

// Posting permission is required again only after the current item finishes.
export function watchWaitingText(
    client: Client,
    text: TextChannel,
    onDenied: () => void,
) {
    const allowed = () => {
        const channel = text.guild.channels.cache.get(text.id);
        const member = text.guild.members.me;

        return (
            channel?.type === ChannelType.GuildText &&
            member &&
            channel
                .permissionsFor(member)
                ?.has([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                ])
        );
    };
    const check = () => {
        try {
            if (allowed()) {
                return;
            }
        } catch {
            // Access could not be confirmed from the updated guild caches.
        }

        onDenied();
    };

    client.on(Events.ChannelUpdate, check);
    client.on(Events.ChannelDelete, check);
    client.on(Events.GuildRoleUpdate, check);
    client.on(Events.GuildRoleDelete, check);
    client.on(Events.GuildMemberUpdate, check);
    check();

    return () => {
        client.off(Events.ChannelUpdate, check);
        client.off(Events.ChannelDelete, check);
        client.off(Events.GuildRoleUpdate, check);
        client.off(Events.GuildRoleDelete, check);
        client.off(Events.GuildMemberUpdate, check);
    };
}
