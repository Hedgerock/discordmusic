import { describe, expect, it } from "vitest";

import { readBackendConfig, readId } from "@discordmusic/app/backend-config.js";

const environment = {
    DISCORD_TOKEN: "private-token",
    DISCORD_GUILD_ID: "123456789012345678",
    DISCORD_TEXT_CHANNEL_ID: "345678901234567890",
};

describe("persistent backend configuration", () => {
    it("should_only_use_an_explicit_daily_limit_for_youtube_metrics", () => {
        //when
        const configured = readBackendConfig({
            ...environment,
            YOUTUBE_DATA_DAILY_LIMIT: " 12345 ",
        });

        //then
        expect(configured.youtubeDataDailyLimit).toBe(12345);
        expect(
            readBackendConfig(environment).youtubeDataDailyLimit,
        ).toBeUndefined();
    });
    it.each(["0", "-1", "0.5", "9007199254740992", "sensitive-value"])(
        "should_reject_invalid_daily_limit_without_echoing_it_%#",
        (value) => {
            //when
            const read = () =>
                readBackendConfig({
                    ...environment,
                    YOUTUBE_DATA_DAILY_LIMIT: value,
                });

            //then
            expect(read).toThrow(
                /YOUTUBE_DATA_DAILY_LIMIT must be a positive integer\.$/,
            );
        },
    );
    it.each([undefined, "", "0", "1"])(
        "should_enable_youtube_playback_only_when_flag_is_one: %s",
        (YOUTUBE_PLAYBACK_ENABLED) => {
            //given & when
            const config = readBackendConfig({
                ...environment,
                YOUTUBE_PLAYBACK_ENABLED,
            });

            //then
            expect(config.youtubePlayback ?? false).toBe(
                YOUTUBE_PLAYBACK_ENABLED === "1",
            );
        },
    );
    it("should_reject_invalid_youtube_flag_without_echoing_input", () => {
        //given & when & then
        expect(() =>
            readBackendConfig({
                ...environment,
                YOUTUBE_PLAYBACK_ENABLED: "private-flag-value",
            }),
        ).toThrow("YOUTUBE_PLAYBACK_ENABLED must be 0 or 1");
    });
    it("should_enable_optional_youtube_preview_when_key_is_nonblank", () => {
        //given
        const configured = {
            ...environment,
            YOUTUBE_API_KEY: " private-youtube-key ",
        };

        //when
        const enabled = readBackendConfig(configured);
        const disabled = readBackendConfig({
            ...environment,
            YOUTUBE_API_KEY: " ",
        });

        //then
        expect(enabled.youtubeApiKey).toBe("private-youtube-key");
        expect(disabled.youtubeApiKey).toBeUndefined();
    });
    it.each(["", "0", "1"])(
        "should_enable_diagnostics_only_when_flag_is_one_and_value_is_%s",
        (MUSIC_DIAGNOSTICS) => {
            //given & when
            const result = readBackendConfig({
                ...environment,
                MUSIC_DIAGNOSTICS,
            });

            //then
            expect(result.diagnostics ?? false).toBe(MUSIC_DIAGNOSTICS === "1");
        },
    );
    it("should_reject_invalid_diagnostic_setting_without_echoing_value", () => {
        //given & when & then
        expect(() =>
            readBackendConfig({
                ...environment,
                MUSIC_DIAGNOSTICS: "private-value",
            }),
        ).toThrow("MUSIC_DIAGNOSTICS must be 0 or 1");
    });
    it("should_use_fixed_text_channel_and_local_port_when_only_runtime_settings_are_present", () => {
        //given & when
        const result = readBackendConfig(environment);

        //then
        expect(result).toMatchObject({
            token: environment.DISCORD_TOKEN,
            guilds: [
                {
                    guildId: environment.DISCORD_GUILD_ID,
                    textChannelId: environment.DISCORD_TEXT_CHANNEL_ID,
                },
            ],
            port: 3001,
        });
        expect(result).not.toHaveProperty("voiceChannelId");
        expect(result).not.toHaveProperty("trackId");
    });
    it.each(["-1", "65536", "1e3", "3001abc"])(
        "should_reject_invalid_port_when_value_is_%s",
        (SERVER_PORT) => {
            //given & when & then
            expect(() =>
                readBackendConfig({ ...environment, SERVER_PORT }),
            ).toThrow("SERVER_PORT");
        },
    );
    it.each(["0", "000123", "18446744073709551616", "channel-id"])(
        "should_reject_invalid_discord_id_when_value_is_%s",
        (DISCORD_GUILD_ID) => {
            //given & when & then
            expect(() =>
                readBackendConfig({ ...environment, DISCORD_GUILD_ID }),
            ).toThrow("DISCORD_GUILD_ID");
        },
    );
    it("should_omit_private_value_when_configuration_is_rejected", () => {
        //given
        const value = "private-value";

        //when & then
        expect(() => readId(value, "DISCORD_TEST_USER_ID")).toThrow(
            "DISCORD_TEST_USER_ID must be a positive 64-bit decimal ID",
        );
        expect(() =>
            readBackendConfig({ ...environment, FFMPEG_PATH: value }),
        ).toThrow("FFMPEG_PATH must be absolute");
    });
});
