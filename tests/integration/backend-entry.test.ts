import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, onTestFinished } from "vitest";

describe("compiled persistent backend entry points", () => {
    it.each(["server", "session-smoke"])(
        "should_fail_before_sdk_or_network_when_%s_configuration_is_missing",
        (name) => {
            //given
            const cwd = mkdtempSync(join(tmpdir(), "music-backend-entry-"));

            onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
            const entry = fileURLToPath(
                new URL(`../../dist/${name}.js`, import.meta.url),
            );
            //when
            const result = spawnSync(process.execPath, [entry], {
                encoding: "utf8",
                cwd,
                timeout: 5_000,
                env: {
                    ...process.env,
                    DISCORD_TOKEN: "",
                    DISCORD_CLIENT_SECRET: "private-test-secret",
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

            if (name === "server") {
                const directory = join(cwd, "logs", "backend");
                const snapshot = readFileSync(
                    join(directory, "metrics.json"),
                    "utf8",
                );

                expect(snapshot).not.toContain("private-test-secret");
                expect(JSON.parse(snapshot)).toMatchObject({
                    schema: 1,
                    backend: "startup_failed",
                    discord: null,
                    activeSessions: 0,
                    startup: { count: 0, lastMs: null },
                });
                const events = readdirSync(directory)
                    .filter((file) => file !== "metrics.json")
                    .sort()
                    .flatMap((file) => {
                        const content = readFileSync(
                            join(directory, file),
                            "utf8",
                        );

                        expect(content).not.toContain("private-test-secret");

                        return content
                            .trim()
                            .split("\n")
                            .map((line) => JSON.parse(line).event);
                    });

                expect(events).toEqual([
                    "backend.starting",
                    "startup.configuration_failed",
                ]);
            }
        },
    );
});
