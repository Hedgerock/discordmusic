import { randomUUID } from "node:crypto";

import { ChannelType, PermissionFlagsBits } from "discord.js";
import type { Client, Guild } from "discord.js";

import {
    AuthFailure,
    checkAbort,
} from "@discordmusic/adapters/auth/auth-types.js";
import { canSendAttribution } from "@discordmusic/adapters/discord/session-channels.js";
import type { GuildPlaybackConfig } from "@discordmusic/adapters/discord/session-channels.js";
import type { GuildChannelStore } from "@discordmusic/adapters/settings/guild-settings.js";
import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";

interface Options {
    readonly client: Client;
    readonly store: GuildChannelStore;
    readonly bindings: Map<string, GuildPlaybackConfig>;
    readonly configured: string[];
    readonly ready: () => boolean;
    readonly installed: (guildId: string) => boolean;
    readonly busy: (guildId: string) => boolean;
}

export interface ChannelUpdate {
    readonly channelId: string;
    readonly version: string;
}

export interface ChannelRequest {
    readonly guildId: string;
    readonly actorId: string;
    readonly signal: AbortSignal;
    readonly assertCurrent: () => void;
}

export class GuildTextChannels {
    private readonly initial = randomUUID();
    private readonly versions = new Map<string, string>();

    constructor(private readonly options: Options) {}

    removeInstallation(guildId: string) {
        const { bindings, configured, store } = this.options;
        const binding = bindings.get(guildId);

        if (!binding) {
            return true;
        }

        this.versions.delete(guildId);
        bindings.delete(guildId);
        const index = configured.indexOf(guildId);

        if (index >= 0) {
            configured.splice(index, 1);
        }

        return store.remove(binding);
    }

    // The directory uses the gateway view only as a hint. Saves always read Discord.
    summary(guildId: string) {
        const { client, bindings } = this.options;
        const binding = bindings.get(guildId);
        const guild = client.guilds.cache.get(guildId);

        if (!guild?.available || !binding) {
            return;
        }

        const text = guild.channels.cache.get(binding.textChannelId);

        if (text?.type !== ChannelType.GuildText) {
            return "missing" as const;
        }

        const bot = guild.members.me;

        if (bot && !canSendAttribution(text, bot)) {
            return "permissions" as const;
        }
    }

    private current(
        request: ChannelRequest,
        guild: Guild | undefined,
    ): asserts guild is Guild {
        const { client, ready, installed } = this.options;

        checkAbort(request.signal);
        request.assertCurrent();

        if (
            !ready() ||
            !guild?.available ||
            !installed(request.guildId) ||
            client.guilds.cache.get(request.guildId) !== guild
        ) {
            throw new AuthFailure("AUTH_UNAVAILABLE", 503);
        }
    }

    private async inspect(request: ChannelRequest) {
        const { guildId, actorId } = request;
        const guild = this.options.client.guilds.cache.get(guildId);

        this.current(request, guild);
        const actor = await guild.members
            .fetch({ user: actorId, force: true })
            .catch((cause: unknown) => {
                if (
                    cause &&
                    typeof cause === "object" &&
                    "code" in cause &&
                    cause.code === 10007
                ) {
                    throw new AuthFailure("AUTH_FORBIDDEN", 403);
                }

                throw cause;
            });

        this.current(request, guild);

        if (
            actor.id !== actorId ||
            !actor.permissions.has(PermissionFlagsBits.ManageGuild)
        ) {
            throw new AuthFailure("AUTH_FORBIDDEN", 403);
        }

        const [channels, bot] = await Promise.all([
            guild.channels.fetch(),
            guild.members.fetchMe({ force: true }),
        ]);

        this.current(request, guild);

        if (!actor.permissions.has(PermissionFlagsBits.ManageGuild)) {
            throw new AuthFailure("AUTH_FORBIDDEN", 403);
        }

        const choices = [...channels.values()].flatMap((channel) => {
            if (
                channel?.type !== ChannelType.GuildText ||
                channel.guild.id !== guildId ||
                !isDiscordId(channel.id) ||
                !channel
                    .permissionsFor(actor)
                    ?.has(PermissionFlagsBits.ViewChannel) ||
                !canSendAttribution(channel, bot)
            ) {
                return [];
            }

            const parent = channel.parent;
            const category = parent
                ?.permissionsFor(actor)
                ?.has(PermissionFlagsBits.ViewChannel)
                ? parent.name
                : undefined;

            return [
                {
                    id: channel.id,
                    name: channel.name,
                    ...(category ? { category } : {}),
                },
            ];
        });

        return { guild, choices };
    }

    async execute(request: ChannelRequest, update?: ChannelUpdate) {
        const { guildId } = request;
        const { store, bindings, configured, busy } = this.options;
        const { guild, choices } = await this.inspect(request);
        const previous = bindings.get(guildId)?.textChannelId;
        const version = this.versions.get(guildId) ?? this.initial;
        const selected =
            choices.find((channel) => channel.id === previous)?.id ?? null;
        const fixed = store.pinned(guildId);

        this.current(request, guild);

        if (!update) {
            return {
                channels: choices,
                selected,
                version,
                fixed,
                unavailable: Boolean(previous && !selected),
            };
        }

        if (fixed) {
            throw new AuthFailure("TEXT_CHANNEL_FIXED", 409);
        }

        if (update.version !== version) {
            throw new AuthFailure("SETTINGS_CHANGED", 409);
        }

        if (!choices.some((channel) => channel.id === update.channelId)) {
            throw new AuthFailure("TEXT_CHANNEL_UNAVAILABLE", 409);
        }

        if (busy(guildId)) {
            throw new AuthFailure("SETTINGS_BUSY", 409);
        }

        const binding = Object.freeze({
            guildId,
            textChannelId: update.channelId,
        });
        const nextVersion = randomUUID();

        // No await between the final access check, the database commit and activation.
        this.current(request, guild);
        let saved: boolean;

        try {
            saved = store.save(binding, previous);
        } catch {
            throw new AuthFailure("SETTINGS_UNAVAILABLE", 503);
        }

        if (!saved) {
            throw new AuthFailure("SETTINGS_CHANGED", 409);
        }

        bindings.set(guildId, binding);

        if (!configured.includes(guildId)) {
            configured.push(guildId);
        }

        this.versions.set(guildId, nextVersion);

        return { saved: true };
    }
}
