import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";
import type { GuildPlaybackConfig } from "@discordmusic/adapters/discord/session-channels.js";

export interface GuildChannelStore {
    readonly pinned: (guildId: string) => boolean;
    readonly remove: (binding: GuildPlaybackConfig) => boolean;
    readonly save: (
        binding: GuildPlaybackConfig,
        previous: string | undefined,
    ) => boolean;
}

function withDatabase<T>(file: string, operation: (db: DatabaseSync) => T): T {
    // Validate the backend configuration before loading the SQLite runtime.
    const sqlite = process.getBuiltinModule("node:sqlite");

    mkdirSync(dirname(file), { recursive: true });
    const db = new sqlite.DatabaseSync(file, { timeout: 1000 });

    try {
        const version = db.prepare("PRAGMA user_version").get()?.user_version;

        if (version === 0) {
            db.exec(`
                BEGIN IMMEDIATE;
                CREATE TABLE guild_settings (
                    guild_id TEXT PRIMARY KEY,
                    text_channel_id TEXT NOT NULL
                ) STRICT;
                PRAGMA user_version = 1;
                COMMIT;
            `);
        } else if (version !== 1) {
            throw new Error("Unsupported guild settings version");
        }

        return operation(db);
    } finally {
        // Closing also rolls back any unfinished transaction.
        db.close();
    }
}

function readChannels(db: DatabaseSync, guildIds: Iterable<string>) {
    const select = db.prepare(
        "SELECT text_channel_id FROM guild_settings WHERE guild_id = ?",
    );
    const channels = new Map<string, string | undefined>();

    for (const guildId of guildIds) {
        const row = select.get(guildId);
        const channel = row?.text_channel_id;

        if (
            !isDiscordId(guildId) ||
            (row && (typeof channel !== "string" || !isDiscordId(channel)))
        ) {
            throw new Error("Invalid stored guild settings");
        }

        channels.set(
            guildId,
            typeof channel === "string" ? channel : undefined,
        );
    }

    return channels;
}

export function removeGuildSetting(file: string, binding: GuildPlaybackConfig) {
    // A newer channel chosen by another writer must survive a stale removal.
    return withDatabase(
        file,
        (db) =>
            db
                .prepare(
                    "DELETE FROM guild_settings WHERE guild_id = ? AND text_channel_id = ?",
                )
                .run(binding.guildId, binding.textChannelId).changes === 1,
    );
}

export function loadGuildSettings(
    file: string,
    guildIds: readonly string[] | undefined,
) {
    const saved: ReadonlyMap<string, string | undefined> = withDatabase(
        file,
        (db) => {
            if (guildIds) {
                return readChannels(db, guildIds);
            }

            const bindings = new Map<string, string>();
            const rows = db.prepare(
                "SELECT guild_id, text_channel_id FROM guild_settings ORDER BY guild_id",
            );

            for (const {
                guild_id: id,
                text_channel_id: channel,
            } of rows.iterate()) {
                if (
                    typeof id !== "string" ||
                    !isDiscordId(id) ||
                    typeof channel !== "string" ||
                    !isDiscordId(channel)
                ) {
                    throw new Error("Invalid stored guild settings");
                }

                bindings.set(id, channel);
            }

            return bindings;
        },
    );

    return {
        saved,
        commit(changes: readonly GuildPlaybackConfig[]) {
            withDatabase(file, (db) => {
                db.exec("BEGIN IMMEDIATE");
                const current = readChannels(db, saved.keys());

                // Discord validation happens outside the write transaction.
                for (const [key, original] of saved) {
                    if (current.get(key) !== original) {
                        throw new Error(
                            "Guild settings changed during startup",
                        );
                    }
                }

                const save = db.prepare(`
                    INSERT INTO guild_settings (guild_id, text_channel_id)
                    VALUES (?, ?)
                    ON CONFLICT(guild_id) DO UPDATE SET
                        text_channel_id = excluded.text_channel_id
                `);

                for (const { guildId, textChannelId } of changes) {
                    if (!saved.has(guildId) || !isDiscordId(textChannelId)) {
                        throw new Error("Invalid guild settings update");
                    }

                    save.run(guildId, textChannelId);
                }

                db.exec("COMMIT");
            });
        },
    };
}
