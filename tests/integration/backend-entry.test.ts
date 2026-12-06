import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

describe("compiled persistent backend entry points", () => {
    it.each(["server", "session-smoke"])(
        "should_fail_before_sdk_or_network_when_%s_configuration_is_missing",
        (name) => {
            //given
            const entry = fileURLToPath(
                new URL(`../../dist/${name}.js`, import.meta.url),
            );
            //when
            const result = spawnSync(process.execPath, [entry], {
                encoding: "utf8",
                timeout: 5_000,
                env: {
                    ...process.env,
                    DISCORD_TOKEN: "",
                    DISCORD_TEST_USER_ID: "",
                },
            });

            //then
            expect(result.error).toBeUndefined();
            expect(result.status).toBe(1);
            expect(result.stdout).toBe("");
            expect(result.stderr).toBe(
                "Music backend failed during configuration: DISCORD_TOKEN is required.\n",
            );
        },
    );
});
