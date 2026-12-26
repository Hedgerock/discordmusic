import { ChannelType, PermissionFlagsBits } from "discord.js";
import type { Client } from "discord.js";

import type { PlaybackAccessPort } from "@discordmusic/core/port/playback-access-port.js";
import type { PlaybackAccess } from "@discordmusic/core/model/playback-session.js";
import {
    bounded,
    MusicPilotFailure,
} from "@discordmusic/adapters/music/pilot-control.js";
import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";
import { prepareSessionChannels } from "@discordmusic/adapters/discord/session-channels.js";
import type { GuildPlaybackConfig } from "@discordmusic/adapters/discord/session-channels.js";

export class DiscordPlaybackAccess implements PlaybackAccessPort {
    constructor(
        private readonly client: Client,
        private readonly guilds: ReadonlyMap<string, GuildPlaybackConfig>,
        private readonly isReady: () => boolean,
        private readonly signal: AbortSignal,
        private readonly installed?: (id: string) => boolean,
    ) {}
    async check(
        guildId: string,
        actorId: string,
        voiceChannelId: string | null,
        action: "start" | "stop" | "read" | "pause",
    ): Promise<PlaybackAccess> {
        if (!this.isReady() || this.signal.aborted) {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        const configured = this.guilds.get(guildId);
        const guild = this.client.guilds.cache.get(guildId);

        if (
            !configured ||
            !guild?.available ||
            this.installed?.(guildId) === false
        ) {
            return { status: "rejected", code: "GUILD_UNAVAILABLE" };
        }

        if (
            !isDiscordId(actorId) ||
            (voiceChannelId !== null && !isDiscordId(voiceChannelId))
        ) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        try {
            const query = (async (): Promise<PlaybackAccess> => {
                const member = await guild.members.fetch({
                    user: actorId,
                    force: true,
                });

                this.signal.throwIfAborted();
                const voice =
                    voiceChannelId === null
                        ? null
                        : await this.client.channels.fetch(voiceChannelId, {
                              force: true,
                          });

                this.signal.throwIfAborted();

                if (
                    voiceChannelId !== null &&
                    (!voice ||
                        voice.id !== voiceChannelId ||
                        voice.type !== ChannelType.GuildVoice ||
                        voice.guild.id !== guildId)
                ) {
                    return { status: "rejected", code: "INVALID_CHANNEL" };
                }

                if (voice && voice.type !== ChannelType.GuildVoice) {
                    return { status: "rejected", code: "INVALID_CHANNEL" };
                }

                const canView = voice
                    ? Boolean(
                          voice
                              .permissionsFor(member)
                              ?.has(PermissionFlagsBits.ViewChannel),
                      )
                    : true;
                const canConnect = voice
                    ? Boolean(
                          voice
                              .permissionsFor(member)
                              ?.has(PermissionFlagsBits.Connect),
                      )
                    : false;
                let botCanPlay = true;

                if (action === "start" && voice && canView && canConnect) {
                    try {
                        await prepareSessionChannels(
                            this.client,
                            configured,
                            voice,
                            this.signal,
                        );
                    } catch (cause: unknown) {
                        if (!(cause instanceof MusicPilotFailure)) {
                            throw cause;
                        }

                        botCanPlay = false;
                    }
                }

                if (!this.isReady()) {
                    return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
                }

                if (
                    !guild.available ||
                    this.client.guilds.cache.get(guildId) !== guild ||
                    this.guilds.get(guildId) !== configured ||
                    this.installed?.(guildId) === false
                ) {
                    return { status: "rejected", code: "GUILD_UNAVAILABLE" };
                }

                return {
                    status: "available",
                    actorDisplayName: member.displayName,
                    ...(member.user?.avatar &&
                    /^(?:a_)?[a-f0-9]{32}$/.test(member.user.avatar)
                        ? {
                              actorAvatarUrl: `https://cdn.discordapp.com/avatars/${actorId}/${member.user.avatar}.png?size=64`,
                          }
                        : {}),
                    canView,
                    canConnect,
                    botCanPlay,
                    actorVoiceChannelId:
                        guild.voiceStates.cache.get(actorId)?.channelId ?? null,
                };
            })();

            return await bounded(query, 20_000, "actor access", this.signal);
        } catch (cause: unknown) {
            if (
                cause &&
                typeof cause === "object" &&
                "code" in cause &&
                cause.code === 10007
            ) {
                return { status: "rejected", code: "FORBIDDEN" };
            }

            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }
    }
}
