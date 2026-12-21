import { fileURLToPath } from "node:url";

import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";
import type { GuildPlaybackConfig } from "@discordmusic/adapters/discord/session-channels.js";
import { loadGuildSettings } from "@discordmusic/adapters/settings/guild-settings.js";
import {
    readBackendOptions,
    readId,
} from "@discordmusic/app/backend-config.js";
import { BackendFailure } from "@discordmusic/app/backend-failure.js";

function configuredGuilds(environment: NodeJS.ProcessEnv) {
    const primary = readId(environment.DISCORD_GUILD_ID, "DISCORD_GUILD_ID");
    const channel = environment.DISCORD_TEXT_CHANNEL_ID?.trim();
    const requested = new Map<string, string | undefined>([
        [
            primary,
            channel ? readId(channel, "DISCORD_TEXT_CHANNEL_ID") : undefined,
        ],
    ]);
    const extras = environment.DISCORD_ADDITIONAL_GUILDS?.trim();

    for (const pair of extras ? extras.split(",") : []) {
        const [id, text, ...rest] = pair.split(":").map((item) => item.trim());

        if (
            !id ||
            !isDiscordId(id) ||
            requested.has(id) ||
            rest.length ||
            (text !== undefined && !isDiscordId(text))
        ) {
            throw new BackendFailure(
                "configuration: invalid DISCORD_ADDITIONAL_GUILDS",
            );
        }

        requested.set(id, text);
    }

    return requested;
}

export interface PendingGuildSettings {
    readonly changes: readonly GuildPlaybackConfig[];
    readonly commit: () => void;
}

export function readPersistentConfig(
    environment: NodeJS.ProcessEnv,
    file = fileURLToPath(
        new URL("../../data/guild-settings.sqlite", import.meta.url),
    ),
) {
    const options = readBackendOptions(environment);
    const requested = configuredGuilds(environment);

    try {
        const storage = loadGuildSettings(file, [...requested.keys()]);
        const guilds: GuildPlaybackConfig[] = [];
        const changes: GuildPlaybackConfig[] = [];

        // Only explicitly enabled guilds can reach the runtime.
        for (const [guildId, channel] of requested) {
            const saved = storage.saved.get(guildId);
            const textChannelId = channel ?? saved;

            if (!textChannelId) {
                throw new BackendFailure(
                    "configuration: no saved text channel for a configured guild",
                );
            }

            const binding = Object.freeze({ guildId, textChannelId });

            guilds.push(binding);

            if (textChannelId !== saved) {
                changes.push(binding);
            }
        }

        const settings: PendingGuildSettings = {
            changes: Object.freeze(changes),
            commit: () => storage.commit(changes),
        };

        return {
            config: { ...options, guilds: Object.freeze(guilds) },
            settings,
        };
    } catch (cause: unknown) {
        if (cause instanceof BackendFailure) {
            throw cause;
        }

        throw new BackendFailure("guild settings read", { cause });
    }
}
