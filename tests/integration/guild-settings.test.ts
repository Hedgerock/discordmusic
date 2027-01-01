import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it, onTestFinished } from "vitest";

import { loadGuildSettings } from "@discordmusic/adapters/settings/guild-settings.js";
import { readPersistentConfig } from "@discordmusic/app/persistent-config.js";
import { readBackendConfig } from "@discordmusic/app/backend-config.js";

const primary = "123456789012345678";
const extra = "18446744073709551615";
const first = "9007199254740992";
const second = "9007199254740993";
const environment = {
    DISCORD_TOKEN: "private-bot-token",
    DISCORD_GUILD_ID: primary,
    DISCORD_TEXT_CHANNEL_ID: first,
    DISCORD_ADDITIONAL_GUILDS: `${extra}:${second}`,
};
const reuse = {
    ...environment,
    DISCORD_TEXT_CHANNEL_ID: "",
    DISCORD_ADDITIONAL_GUILDS: extra,
};

function temporaryFile() {
    const directory = mkdtempSync(join(tmpdir(), "music-guilds-"));

    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));

    return join(directory, "settings.sqlite");
}

describe("persistent guild settings", () => {
    it("should_preserve_explicit_bindings_and_reject_removal_of_a_newer_channel", () => {
        //given
        const file = temporaryFile();
        const explicit = readPersistentConfig(environment, file);
        const binding = { guildId: primary, textChannelId: first };

        explicit.settings.commit();
        const discover = () =>
            readPersistentConfig(
                {
                    DISCORD_TOKEN: environment.DISCORD_TOKEN,
                    DISCORD_GUILD_DISCOVERY: "1",
                },
                file,
            );
        const store = discover().settings.channels!;

        //when & then
        expect(explicit.settings.channels!.remove(binding)).toBe(false);
        expect(
            readPersistentConfig(reuse, file).settings.channels!.remove(
                binding,
            ),
        ).toBe(false);
        expect(store.save({ ...binding, textChannelId: "444" }, first)).toBe(
            true,
        );
        expect(store.remove(binding)).toBe(false);
        expect(discover().config.guilds).toContainEqual({
            ...binding,
            textChannelId: "444",
        });
    });

    it("should_load_saved_channels_only_after_explicit_discovery_opt_in", () => {
        //given
        const file = temporaryFile();
        const auto = {
            DISCORD_TOKEN: environment.DISCORD_TOKEN,
            DISCORD_GUILD_DISCOVERY: "1",
        };

        //when
        const empty = readPersistentConfig(auto, file);
        const seeded = readPersistentConfig(environment, file);

        seeded.settings.commit();
        const restored = readPersistentConfig(auto, file);

        //then
        expect(empty.config.guilds).toEqual([]);
        expect(restored.config.discoverGuilds).toBe(true);
        expect(restored.config.guilds).toEqual(seeded.config.guilds);
        expect(restored.settings.changes).toEqual([]);
        expect(seeded.config.discoverGuilds).toBe(false);
        expect(() =>
            readPersistentConfig(
                { ...auto, DISCORD_GUILD_DISCOVERY: "0" },
                file,
            ),
        ).toThrow("DISCORD_GUILD_ID");
    });

    it.each([
        { DISCORD_GUILD_ID: primary },
        { DISCORD_TEXT_CHANNEL_ID: first },
        { DISCORD_ADDITIONAL_GUILDS: extra },
        { DISCORD_GUILD_DISCOVERY: "true" },
    ])("should_reject_ambiguous_discovery_settings_when_given_%j", (input) => {
        //given
        const file = temporaryFile();

        //when & then
        expect(() =>
            readPersistentConfig(
                {
                    DISCORD_TOKEN: environment.DISCORD_TOKEN,
                    DISCORD_GUILD_DISCOVERY: "1",
                    ...input,
                },
                file,
            ),
        ).toThrow("DISCORD_GUILD_DISCOVERY");
    });

    it("should_scope_saved_bindings_to_explicit_guilds_and_preserve_exact_ids", () => {
        //given
        const file = temporaryFile();
        const initial = readPersistentConfig(environment, file);

        initial.settings.commit();

        //when
        const both = readPersistentConfig(reuse, file);
        const only = readPersistentConfig(
            {
                ...reuse,
                DISCORD_ADDITIONAL_GUILDS: "",
            },
            file,
        );

        //then
        expect(both.settings.changes).toEqual([]);
        expect(both.config.guilds).toEqual([
            { guildId: primary, textChannelId: first },
            { guildId: extra, textChannelId: second },
        ]);
        expect(only.config.guilds).toEqual([both.config.guilds[0]]);
        expect(readFileSync(file).includes(environment.DISCORD_TOKEN)).toBe(
            false,
        );
        expect(readBackendConfig(environment).guilds).toEqual(
            only.config.guilds,
        );
        expect(() => readBackendConfig(reuse)).toThrow(
            "DISCORD_TEXT_CHANNEL_ID",
        );
    });

    it("should_rebuild_the_runtime_snapshot_after_commit_without_overwriting_another_guild", () => {
        //given
        const file = temporaryFile();

        readPersistentConfig(environment, file).settings.commit();
        const original = readPersistentConfig(reuse, file);
        const changed = { guildId: primary, textChannelId: "777" };
        const next = readPersistentConfig(
            {
                ...reuse,
                DISCORD_TEXT_CHANNEL_ID: changed.textChannelId,
            },
            file,
        );

        //when
        expect(next.settings.changes).toEqual([changed]);
        expect(readPersistentConfig(reuse, file).config.guilds).toEqual(
            original.config.guilds,
        );
        next.settings.commit();
        const restarted = readPersistentConfig(reuse, file);

        //then
        expect(restarted.config.guilds).toEqual([
            changed,
            original.config.guilds[1],
        ]);
        expect(original.config.guilds[0]?.textChannelId).toBe(first);
        expect(restarted.settings.changes).toEqual([]);
    });

    it("should_reject_a_stale_commit_when_a_second_writer_has_saved_a_new_channel", () => {
        //given
        const file = temporaryFile();
        const old = readPersistentConfig(environment, file);
        const latest = readPersistentConfig(
            {
                ...environment,
                DISCORD_TEXT_CHANNEL_ID: "555",
            },
            file,
        );

        //when
        latest.settings.commit();

        //then
        expect(() => old.settings.commit()).toThrow("changed during startup");
        expect(readPersistentConfig(reuse, file).config.guilds).toEqual(
            latest.config.guilds,
        );
    });

    it("should_rollback_the_first_change_when_the_second_write_fails", () => {
        //given
        const file = temporaryFile();
        const store = loadGuildSettings(file, [primary, extra]);

        //when
        expect(() =>
            store.commit([
                { guildId: primary, textChannelId: first },
                { guildId: extra, textChannelId: "0" },
            ]),
        ).toThrow("Invalid guild settings update");

        //then
        expect(() => readPersistentConfig(reuse, file)).toThrow(
            "no saved text channel",
        );
    });

    it.each([
        "0",
        "012",
        "1:",
        "1:0",
        "1:2:3",
        "1:2,",
        "1,1:2",
        primary,
        "18446744073709551616",
    ])(
        "should_reject_an_invalid_or_duplicate_binding_when_input_is_%s",
        (input) => {
            //given
            const file = temporaryFile();

            //when & then
            expect(() =>
                readPersistentConfig(
                    {
                        ...environment,
                        DISCORD_ADDITIONAL_GUILDS: input,
                    },
                    file,
                ),
            ).toThrow("invalid DISCORD_ADDITIONAL_GUILDS");
        },
    );

    it("should_leave_a_corrupt_file_untouched_and_report_a_safe_error", () => {
        //given
        const file = temporaryFile();
        const contents = "private-file-contents";

        writeFileSync(file, contents);

        //when & then
        expect(() => readPersistentConfig(environment, file)).toThrow(
            /^Music backend failed during guild settings read\.$/,
        );
        expect(readFileSync(file, "utf8")).toBe(contents);
    });

    it.each([
        "PRAGMA user_version = 2",
        "UPDATE guild_settings SET text_channel_id = '0'",
    ])(
        "should_fail_closed_when_the_stored_data_is_incompatible: %s",
        (statement) => {
            //given
            const file = temporaryFile();

            readPersistentConfig(environment, file).settings.commit();
            const database = new DatabaseSync(file);

            try {
                database.exec(statement);
            } finally {
                database.close();
            }

            //when & then
            expect(() => readPersistentConfig(environment, file)).toThrow(
                "guild settings read",
            );
        },
    );

    it("should_protect_explicit_text_channels_and_isolate_runtime_changes_by_server", () => {
        //given
        const file = temporaryFile();
        const pinned = readPersistentConfig(environment, file).settings;

        pinned.commit();
        const next = { guildId: primary, textChannelId: "789" };
        const store = readPersistentConfig(reuse, file).settings.channels!;

        //when & then
        expect(pinned.channels!.pinned(primary)).toBe(true);
        expect(pinned.channels!.save(next, first)).toBe(false);
        expect(store.pinned(primary)).toBe(false);
        expect(store.save({ ...next, guildId: "456" }, undefined)).toBe(false);
        expect(store.save(next, first)).toBe(true);
        expect(store.save({ ...next, textChannelId: "777" }, first)).toBe(
            false,
        );
        expect(readPersistentConfig(reuse, file).config.guilds).toEqual([
            next,
            { guildId: extra, textChannelId: second },
        ]);
    });
});
