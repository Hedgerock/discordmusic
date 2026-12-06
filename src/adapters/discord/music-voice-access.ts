import { ChannelType, Events, PermissionFlagsBits } from "discord.js";
import type {
    Client,
    ClientEvents,
    GuildMember,
    PartialGuildMember,
    Role,
    VoiceChannel,
    VoiceState,
} from "discord.js";
import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";

// Gateway handlers run after discord.js updates its channel, role and member caches.
export function watchMusicVoiceAccess(
    client: Client,
    initialChannel: VoiceChannel,
    initialMember: GuildMember,
    onDenied: (cause: MusicPilotFailure) => void,
): () => void {
    let channel = initialChannel;
    let member = initialMember;
    const guildId = channel.guild.id;
    let stopped = false;
    let failed = false;
    const deny = (phase: string, cause?: unknown) => {
        if (stopped || failed) {
            return;
        }

        failed = true;
        onDenied(new MusicPilotFailure(phase, { cause }));
    };
    const check = () => {
        if (stopped || failed) {
            return;
        }

        try {
            if (
                !channel
                    .permissionsFor(member)
                    ?.has([
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.Connect,
                        PermissionFlagsBits.Speak,
                    ])
            ) {
                deny("voice channel permissions revoked");
            }
        } catch (cause: unknown) {
            deny("voice channel permissions check", cause);
        }
    };
    const channelUpdated: (
        ...args: ClientEvents[Events.ChannelUpdate]
    ) => void = (_previous, next) => {
        if (next.id !== channel.id) {
            return;
        }

        if (next.type !== ChannelType.GuildVoice || next.guild.id !== guildId) {
            deny("voice channel changed");

            return;
        }

        channel = next;
        check();
    };
    const roleChanged = (role: Role) => {
        if (role.guild.id === guildId) {
            check();
        }
    };
    const roleUpdated = (_previous: Role, next: Role) => roleChanged(next);
    const memberUpdated = (
        _previous: GuildMember | PartialGuildMember,
        next: GuildMember,
    ) => {
        if (next.guild.id !== guildId || next.id !== member.id) {
            return;
        }

        member = next;
        check();
    };
    const voiceUpdated = (_previous: VoiceState, next: VoiceState) => {
        if (next.guild.id !== guildId || next.id !== member.id) {
            return;
        }

        if (next.channelId === channel.id && next.serverMute === true) {
            deny("voice playback muted");
        } else {
            check();
        }
    };

    client.on(Events.ChannelUpdate, channelUpdated);
    client.on(Events.GuildRoleUpdate, roleUpdated);
    client.on(Events.GuildRoleDelete, roleChanged);
    client.on(Events.GuildMemberUpdate, memberUpdated);
    client.on(Events.VoiceStateUpdate, voiceUpdated);
    // Close the gap between the preparation check and listener registration.
    check();

    return () => {
        stopped = true;
        client.off(Events.ChannelUpdate, channelUpdated);
        client.off(Events.GuildRoleUpdate, roleUpdated);
        client.off(Events.GuildRoleDelete, roleChanged);
        client.off(Events.GuildMemberUpdate, memberUpdated);
        client.off(Events.VoiceStateUpdate, voiceUpdated);
    };
}
