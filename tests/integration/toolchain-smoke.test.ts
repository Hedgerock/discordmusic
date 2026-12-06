import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

describe("compiled entry point", () => {
    it("should_exit_successfully_when_started_with_node", () => {
        //given
        const entryPoint = fileURLToPath(
            new URL("../../dist/main.js", import.meta.url),
        );

        //when
        const result = spawnSync(process.execPath, [entryPoint], {
            encoding: "utf8",
            timeout: 5_000,
        });

        //then
        expect(result.error).toBeUndefined();
        expect(result.signal).toBeNull();
        expect(result.status).toBe(0);
        expect(result.stderr).toBe("");
    });
});
