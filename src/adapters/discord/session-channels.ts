import { ChannelType, PermissionFlagsBits } from "discord.js";
import type { Client } from "discord.js";

import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";

export interface GuildPlaybackConfig {
    readonly guildId: string;
    readonly textChannelId: string;
}
export async function prepareSessionChannels(
    client: Client,
    guild: GuildPlaybackConfig,
    voiceChannelId: string,
    signal: AbortSignal,
) {
    signal.throwIfAborted();
    const voice = await client.channels.fetch(voiceChannelId, { force: true });

    signal.throwIfAborted();

    if (
        !voice ||
        voice.type !== ChannelType.GuildVoice ||
        voice.guild.id !== guild.guildId
    ) {
        throw new MusicPilotFailure("voice channel validation");
    }

    const text = await client.channels.fetch(guild.textChannelId, {
        force: true,
    });

    signal.throwIfAborted();

    if (
        !text ||
        text.type !== ChannelType.GuildText ||
        text.guild.id !== guild.guildId
    ) {
        throw new MusicPilotFailure("text channel validation");
    }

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

    if (
        !text
            .permissionsFor(member)
            ?.has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
            ])
    ) {
        throw new MusicPilotFailure("text channel permissions");
    }

    return { voice, text, member };
}
