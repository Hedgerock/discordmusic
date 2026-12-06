import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createHttpServer } from "@discordmusic/app/create-http-server.js";
import type { ReadinessProbe } from "@discordmusic/adapters/http/health-handler.js";

const servers: Server[] = [];

async function start(probe: ReadinessProbe) {
    const server = createHttpServer(probe);

    servers.push(server);
    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
    );

    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("HTTP readiness adapter", () => {
    afterEach(async () => {
        await Promise.all(
            servers.splice(0).map(
                (server) =>
                    new Promise<void>((resolve, reject) => {
                        server.closeAllConnections();
                        server.close((error) =>
                            error ? reject(error) : resolve(),
                        );
                    }),
            ),
        );
    });

    it.each([true, false])(
        "should_report_runtime_readiness_when_probe_returns_%s",
        async (ready) => {
            //given
            const origin = await start({ isReady: () => ready });
            //when
            const response = await fetch(`${origin}/api/health`);

            //then
            expect(response.status).toBe(ready ? 200 : 503);
            expect(response.headers.get("cache-control")).toBe("no-store");
            expect(response.headers.get("content-type")).toContain(
                "application/json",
            );
            expect(await response.json()).toEqual({
                status: ready ? "ready" : "unavailable",
            });
        },
    );

    it("should_hide_private_cause_when_readiness_probe_fails", async () => {
        //given
        const origin = await start({
            isReady: () => {
                throw new Error("private-runtime-secret");
            },
        });
        //when
        const response = await fetch(`${origin}/api/health`);

        //then
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ status: "unavailable" });
    });

    it("should_reject_unknown_route_when_request_is_not_health", async () => {
        //given
        const probe = { isReady: vi.fn(() => true) };
        const origin = await start(probe);
        //when
        const response = await fetch(`${origin}/api/guilds`);

        //then
        expect(response.status).toBe(404);
        expect(probe.isReady).not.toHaveBeenCalled();
    });

    it("should_reject_mutation_when_post_is_sent_to_health", async () => {
        //given
        const probe = { isReady: vi.fn(() => true) };
        const origin = await start(probe);
        //when
        const response = await fetch(`${origin}/api/health`, {
            method: "POST",
        });

        //then
        expect(response.status).toBe(405);
        expect(response.headers.get("allow")).toBe("GET, HEAD");
        expect(probe.isReady).not.toHaveBeenCalled();
    });

    it("should_preserve_status_without_body_when_head_is_requested", async () => {
        //given
        const origin = await start({ isReady: () => false });
        //when
        const response = await fetch(`${origin}/api/health`, {
            method: "HEAD",
        });

        //then
        expect(response.status).toBe(503);
        expect(await response.text()).toBe("");
    });
});
