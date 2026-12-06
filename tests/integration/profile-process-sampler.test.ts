import { spawn } from "node:child_process";

import { describe, expect, it } from "vitest";

import { sampleProcess } from "../../profiles/support/process-sampler.js";
import { bounded } from "@discordmusic/adapters/music/pilot-control.js";

describe.skipIf(process.platform !== "win32")("own process OS profile", () => {
    it("should_capture_final_cpu_and_release_sampler_when_observed_child_exits", async () => {
        //given
        const child = spawn(
            process.execPath,
            [
                "-e",
                `process.stdin.once('data', () => {
      const until = Date.now() + 300; while (Date.now() < until) { Math.sqrt(Date.now()); }
      setTimeout(() => {}, 200);
    });`,
            ],
            { windowsHide: true, stdio: ["pipe", "ignore", "ignore"] },
        );
        const exited = new Promise<void>((resolve, reject) => {
            child.once("close", (code) =>
                code === 0
                    ? resolve()
                    : reject(new Error("Observed test child failed.")),
            );
            child.once("error", reject);
        });

        void exited.catch(() => {});
        const sampler = sampleProcess(child.pid!);

        try {
            await bounded(sampler.ready, 8000, "test sampler ready");
            //when
            child.stdin.end("start");
            await bounded(
                Promise.all([exited, sampler.completed]),
                5000,
                "test sampler complete",
            );
            //then
            expect(sampler.samples.at(-1)?.ended).toBe(true);
            expect(sampler.samples.at(-1)!.cpuMs).toBeGreaterThanOrEqual(
                sampler.samples[0]!.cpuMs,
            );
            expect(
                sampler.samples.some(
                    (sample) => (sample.workingSetBytes ?? 0) > 0,
                ),
            ).toBe(true);
        } finally {
            if (child.exitCode === null) {
                child.kill();
            }

            await sampler.close();
            await exited.catch(() => {});
        }
    }, 15_000);
});
