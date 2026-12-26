import { ChannelType, PermissionFlagsBits } from "discord.js";
import type {
    Client,
    GuildMember,
    TextChannel,
    VoiceChannel,
} from "discord.js";

import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";

export interface GuildPlaybackConfig {
    readonly guildId: string;
    readonly textChannelId: string;
}
async function fetchTextChannel(
    client: Client,
    guild: GuildPlaybackConfig,
    signal: AbortSignal,
) {
    signal.throwIfAborted();
    const text = await client.channels.fetch(guild.textChannelId, {
        force: true,
    });

    signal.throwIfAborted();

    if (
        !text ||
        text.id !== guild.textChannelId ||
        text.type !== ChannelType.GuildText ||
        text.guild.id !== guild.guildId
    ) {
        throw new MusicPilotFailure("text channel validation");
    }

    return text;
}

export function canSendAttribution(text: TextChannel, member: GuildMember) {
    return (
        text
            .permissionsFor(member)
            ?.has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
            ]) === true
    );
}

function checkTextPermissions(text: TextChannel, member: GuildMember) {
    if (!canSendAttribution(text, member)) {
        throw new MusicPilotFailure("text channel permissions");
    }
}

export async function verifyTextChannel(
    client: Client,
    guild: GuildPlaybackConfig,
    signal: AbortSignal,
) {
    const text = await fetchTextChannel(client, guild, signal);
    const member = await text.guild.members.fetchMe({ force: true });

    signal.throwIfAborted();
    checkTextPermissions(text, member);
}

export async function prepareSessionChannels(
    client: Client,
    guild: GuildPlaybackConfig,
    channel: string | VoiceChannel,
    signal: AbortSignal,
) {
    signal.throwIfAborted();
    const voice =
        typeof channel === "string"
            ? await client.channels.fetch(channel, { force: true })
            : channel;

    signal.throwIfAborted();

    if (
        !voice ||
        voice.type !== ChannelType.GuildVoice ||
        voice.guild.id !== guild.guildId
    ) {
        throw new MusicPilotFailure("voice channel validation");
    }

    const text = await fetchTextChannel(client, guild, signal);
    const member = await voice.guild.members.fetchMe({ force: true });

    signal.throwIfAborted();

    if (
        !voice
            .permissionsFor(member)
            ?.has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.Connect,
                PermissionFlagsBits.Speak,
            ])
    ) {
        throw new MusicPilotFailure("voice channel permissions");
    }

    checkTextPermissions(text, member);

    return { voice, text, member };
}
