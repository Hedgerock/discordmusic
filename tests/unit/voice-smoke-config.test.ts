import { describe, expect, it } from "vitest";

import { readVoiceSmokeConfig } from "@discordmusic/app/voice-smoke-config.js";

const valid = {
    DISCORD_TOKEN: "local-token",
    DISCORD_GUILD_ID: "123456789012345678",
    DISCORD_VOICE_CHANNEL_ID: "234567890123456789",
};

describe("voice smoke configuration", () => {
    it("should_normalize_values_when_all_required_fields_are_present", () => {
        //given
        const environment = {
            ...valid,
            DISCORD_TOKEN: " local-token ",
            DISCORD_GUILD_ID: " 123456789012345678 ",
        };
        //when
        const config = readVoiceSmokeConfig(environment);

        //then
        expect(config).toEqual({
            token: "local-token",
            guildId: valid.DISCORD_GUILD_ID,
            voiceChannelId: valid.DISCORD_VOICE_CHANNEL_ID,
        });
    });

    it.each(["DISCORD_TOKEN", "DISCORD_GUILD_ID", "DISCORD_VOICE_CHANNEL_ID"])(
        "should_reject_configuration_when_%s_is_missing",
        (field) => {
            //given
            const environment = { ...valid, [field]: "   " };

            //when & then
            expect(() => readVoiceSmokeConfig(environment)).toThrow(field);
            expect(() => readVoiceSmokeConfig({})).toThrow("DISCORD_TOKEN");
        },
    );

    it.each([
        "0",
        "-1",
        "1.5",
        "123e4",
        "01",
        "abc",
        "18446744073709551616",
        "123456789012345678901",
    ])("should_reject_configuration_when_id_is_%s", (id) => {
        //given
        const environment = { ...valid, DISCORD_VOICE_CHANNEL_ID: id };

        //when & then
        expect(() => readVoiceSmokeConfig(environment)).toThrow(
            "DISCORD_VOICE_CHANNEL_ID",
        );
    });
});
