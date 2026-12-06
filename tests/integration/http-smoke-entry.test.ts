import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const entry = fileURLToPath(
    new URL("../../dist/http-smoke.js", import.meta.url),
);

describe("compiled HTTP architecture entry point", () => {
    it.each(["invalid", "65536"])(
        "should_fail_without_listening_when_configured_port_is_%s",
        (port) => {
            //given
            const environment = {
                SystemRoot: process.env.SystemRoot,
                HTTP_SMOKE_PORT: port,
            };
            //when
            const result = spawnSync(process.execPath, [entry], {
                env: environment,
                encoding: "utf8",
                timeout: 5_000,
                windowsHide: true,
            });

            //then
            expect(result.error).toBeUndefined();
            expect(result.status).toBe(1);
            expect(result.stdout).toBe("");
            expect(result.stderr).toContain("HTTP_SMOKE_PORT");
        },
    );

    it("should_expose_unavailable_health_when_no_discord_runtime_is_connected", async () => {
        //given
        const child = spawn(process.execPath, [entry], {
            env: { SystemRoot: process.env.SystemRoot, HTTP_SMOKE_PORT: "0" },
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
        });

        try {
            const origin = await new Promise<string>((resolve, reject) => {
                const deadline = setTimeout(
                    () => reject(new Error("HTTP smoke did not start.")),
                    5_000,
                );

                child.once("error", (cause) => {
                    clearTimeout(deadline);
                    reject(cause);
                });
                let output = "";

                child.stdout.on("data", (chunk: Buffer) => {
                    output += chunk.toString();
                    const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);

                    if (match) {
                        clearTimeout(deadline);
                        resolve(match[0]);
                    }
                });
            });
            //when
            const response = await fetch(`${origin}/api/health`);

            //then
            expect(response.status).toBe(503);
            expect(await response.json()).toEqual({ status: "unavailable" });
        } finally {
            if (child.exitCode === null) {
                await new Promise<void>((resolve) => {
                    child.once("close", () => resolve());
                    child.kill("SIGKILL");
                });
            }
        }
    });
});
