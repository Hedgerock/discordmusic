import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

describe("compiled playlist audio entry", () => {
    it("should_fail_configuration_before_discord_and_audio_when_token_is_missing", () => {
        //given
        const environment = {
            ...process.env,
            DISCORD_TOKEN: "",
            YOUTUBE_API_KEY: "private-key",
            PLAYLIST_PROBE_URL:
                "https://www.youtube.com/playlist?list=PLKoUDBO0HxQM",
        };

        //when
        const result = spawnSync(
            process.execPath,
            [resolve("dist/playlist-smoke.js")],
            { env: environment, encoding: "utf8", timeout: 5_000 },
        );

        //then
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(1);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("DISCORD_TOKEN is required");
        expect(result.stderr).not.toContain("private-key");
    });
});
