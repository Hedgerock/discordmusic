import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

describe("compiled voice smoke entry point", () => {
    it("should_exit_without_network_when_configuration_is_missing", () => {
        //given
        const entry = fileURLToPath(
            new URL("../../dist/voice-smoke.js", import.meta.url),
        );
        //when
        const result = spawnSync(process.execPath, [entry], {
            encoding: "utf8",
            timeout: 5_000,
            env: {
                ...process.env,
                DISCORD_TOKEN: "",
                DISCORD_GUILD_ID: "",
                DISCORD_VOICE_CHANNEL_ID: "",
            },
        });

        //then
        expect(result.error).toBeUndefined();
        expect(result.signal).toBeNull();
        expect(result.status).toBe(1);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("DISCORD_TOKEN is required");
    });
});
