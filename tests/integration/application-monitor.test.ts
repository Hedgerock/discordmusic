import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it, onTestFinished } from "vitest";

import {
    monitorOptions,
    probeHealth,
    trackHealth,
    writeReport,
} from "@discordmusic/monitor.js";

async function localServer(handler: RequestListener) {
    const server = createServer(handler);

    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    onTestFinished(() => {
        server.closeAllConnections();
        server.close();
    });

    return (server.address() as AddressInfo).port;
}

function temporaryDirectory() {
    const directory = mkdtempSync(join(tmpdir(), "music-monitor-"));

    onTestFinished(() => rmSync(directory, { force: true, recursive: true }));

    return directory;
}

describe("local application monitor", () => {
    it("should_probe_the_backend_and_web_proxy_once_without_storing_response_data", async () => {
        //given
        const cwd = temporaryDirectory();
        const marker = "private-data";
        const paths: string[] = [];
        const port = await localServer((request, response) => {
            paths.push(request.url ?? "");
            response.setHeader("Set-Cookie", marker);
            response.end(JSON.stringify({ status: "ready", detail: marker }));
        });

        //when
        const { stdout, stderr } = await promisify(execFile)(
            process.execPath,
            [
                resolve("src/monitor.ts"),
                "--port",
                String(port),
                "--web-port",
                String(port),
                "--once",
            ],
            { cwd, windowsHide: true, timeout: 8000 },
        );
        const log = readFileSync(join(cwd, "logs", "monitor.jsonl"), "utf8");

        //then
        expect(paths).toEqual(["/api/health", "/api/health"]);
        expect(log).toContain('"target":"backend"');
        expect(log).toContain('"target":"web"');
        expect(log).toContain('"status":"ready"');
        expect(stdout + stderr + log).not.toContain(marker);
    });

    it("should_distinguish_unavailable_invalid_and_timeout_without_following_redirects", async () => {
        //given
        let attempts = 0;
        const port = await localServer((request, response) => {
            attempts++;

            if (attempts === 1) {
                response.writeHead(503).end('{"status":"unavailable"}');
            } else if (attempts === 2) {
                response.writeHead(302, { Location: "/private" }).end();
            } else if (attempts === 3) {
                response.end("x".repeat(300));
            } else {
                response.write("unfinished");
            }
        });

        //when & then
        expect((await probeHealth(port)).status).toBe("unavailable");
        expect((await probeHealth(port)).status).toBe("invalid");
        expect((await probeHealth(port)).status).toBe("invalid");
        expect((await probeHealth(port, 200)).status).toBe("timeout");
        expect(attempts).toBe(4);
    });

    it("should_alert_once_after_three_failures_then_record_recovery_and_a_heartbeat", () => {
        //given
        const update = trackHealth("backend");
        const ok = { status: "ready", durationMs: 1 } as const;
        const down = { status: "offline", durationMs: 2 } as const;

        //when & then
        expect(update(ok, 0)?.event).toBe("initial");
        expect(update(down, 5000)?.event).toBe("changed");
        expect(update(down, 10000)).toBeUndefined();
        expect(update(down, 15000)).toMatchObject({
            event: "alert",
            failures: 3,
        });
        expect(update(down, 20000)).toBeUndefined();
        expect(update(ok, 25000)).toMatchObject({
            event: "recovered",
            failures: 0,
        });
        expect(update(ok, 85000)?.event).toBe("heartbeat");
    });

    it("should_rotate_the_bounded_log_and_replace_the_old_archive", () => {
        //given
        const dir = temporaryDirectory();
        const current = join(dir, "monitor.jsonl");
        const previous = join(dir, "monitor.previous.jsonl");
        const report = trackHealth("web")(
            { status: "ready", durationMs: 10 },
            1,
        )!;

        writeFileSync(previous, "old");
        writeFileSync(current, "x".repeat(1024 * 1024));

        //when
        writeReport(dir, report);

        //then
        expect(readFileSync(previous).length).toBe(1024 * 1024);
        expect(JSON.parse(readFileSync(current, "utf8"))).toEqual(report);
    });

    it.each(["0", "65536", "-1", "http://example.org", "3001/path"])(
        "should_refuse_an_invalid_local_port_when_given_%s",
        (port) => {
            //given & when & then
            expect(() => monitorOptions(["--port", port])).toThrow();
        },
    );
});
