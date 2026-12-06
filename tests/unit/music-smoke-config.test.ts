import { describe, expect, it } from "vitest";

import { readMusicSmokeConfig } from "@discordmusic/app/music-smoke-config.js";

const valid = {
    DISCORD_TOKEN: "local-secret",
    DISCORD_GUILD_ID: "123456789012345678",
    DISCORD_VOICE_CHANNEL_ID: "234567890123456789",
    DISCORD_TEXT_CHANNEL_ID: "345678901234567890",
    AUDIUS_TRACK_ID: "B0aN9",
};

describe("music smoke configuration", () => {
    it("should_use_local_pinned_ffmpeg_when_override_is_absent", () => {
        //given
        const environment = { ...valid };
        //when
        const config = readMusicSmokeConfig(environment);

        //then
        expect(config.trackId).toBe("B0aN9");
        expect(config.ffmpegPath.replaceAll("\\", "/")).toMatch(
            /tools\/ffmpeg\/ffmpeg-9.1-essentials_build\/bin\/ffmpeg.exe$/,
        );
        expect(config.apiKey).toBeUndefined();
    });

    it.each([
        { DISCORD_TOKEN: "" },
        { DISCORD_TEXT_CHANNEL_ID: "" },
        { DISCORD_TEXT_CHANNEL_ID: "-1" },
        { DISCORD_TEXT_CHANNEL_ID: "18446744073709551616" },
        { AUDIUS_TRACK_ID: "" },
        { AUDIUS_TRACK_ID: "another-track" },
        { AUDIUS_TRACK_ID: "https://example.org/audio" },
        { FFMPEG_PATH: "relative.exe" },
    ])(
        "should_reject_configuration_when_override_is_invalid_%j",
        (override) => {
            //given
            const environment = { ...valid, ...override };

            //when & then
            expect(() => readMusicSmokeConfig(environment)).toThrow();
        },
    );
});
