import { once } from "node:events";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";

import { expect, vi } from "vitest";

const guild = "456789012345678901";
const session = "0acabd89-0146-4574-bd9c-200000000002";
const trace = "1a2b3c4d-1234-4977-bb04-2a0e1984e001";
const cookie = "private-proxy-cookie";
const csrf = "private-proxy-csrf";
const command = "private-proxy-command";
const path = `/api/guilds/${guild}/playback`;
const nextTrack = `${path}/${session}/next`;
const events = `${path}/events?diagnostic=${trace}`;

function checkOutput(output: () => string) {
    const log = output();

    for (const marker of [
        guild,
        session,
        trace,
        cookie,
        csrf,
        command,
        "diagnostic=",
        "Failed to proxy",
        "failed to pipe response",
    ]) {
        expect(log.includes(marker)).toBe(false);
    }
}

// Called while the fixture backend is stopped, for both next dev and next start.
export async function checkProxyOutage(
    origin: string,
    port: number,
    output: () => string,
): Promise<void> {
    const read = (route: string, init: RequestInit = {}) =>
        fetch(origin + route, {
            signal: AbortSignal.timeout(15_000),
            ...init,
        });
    const headers = {
        Cookie: "session=" + cookie,
        Origin: origin,
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
        "X-Music-Trace": trace,
    };
    const body = JSON.stringify({ requestId: command });
    const advance = () => read(nextTrack, { method: "POST", headers, body });

    for (const call of [
        () => read(path, { headers }),
        advance,
        () => read(events),
    ]) {
        const failed = await call();

        expect(failed.status).toBe(502);
        expect(failed.headers.get("cache-control")).toBe("no-store");
        expect(failed.headers.get("referrer-policy")).toBe("no-referrer");
        expect(await failed.text()).toBe("");
        checkOutput(output);
    }

    const fixture = interruptedBackend(origin);
    const { backend } = fixture;

    try {
        backend.listen(port, "127.0.0.1");
        await once(backend, "listening");
        const interrupted = await advance();

        expect(interrupted.status).toBe(502);
        expect(await interrupted.text()).toBe("");
        expect(fixture.commands).toEqual([body]);
        const opened = await read(events);

        expect(opened.status).toBe(200);
        expect(opened.headers.get("cache-control")).toContain("no-transform");
        expect(opened.headers.get("x-accel-buffering")).toBe("no");
        const reader = opened.body!.getReader();
        const first = await reader.read();

        expect(new TextDecoder().decode(first.value)).toBe(": heartbeat\n\n");
        fixture.disconnect();
        expect((await reader.read()).done).toBe(true);
        const resumed = await read(events);

        expect(resumed.status).toBe(200);
        await resumed.body!.cancel();
        await vi.waitFor(() => expect(fixture.closed()).toBe(2), {
            timeout: 3000,
        });
        const snapshot = await read(path);

        expect(snapshot.headers.get("x-music-trace")).toBe(trace);
        expect(await snapshot.json()).toEqual({ ok: true });
        expect(fixture.commands).toHaveLength(1);
        checkOutput(output);
    } finally {
        backend.closeAllConnections();
        await new Promise<void>((resolve) => backend.close(() => resolve()));
    }
}

function interruptedBackend(origin: string) {
    let stream: ServerResponse | undefined;
    const commands: string[] = [];
    let closed = 0;
    const backend = createServer((request, response) => {
        if (request.url === events) {
            stream = response;
            response.once("close", () => closed++);
            response.writeHead(200, {
                "Content-Type": "text/event-stream; charset=utf-8",
                "X-Accel-Buffering": "no",
            });
            response.write(": heartbeat\n\n");

            return;
        }

        if (request.url === path) {
            response.writeHead(200, {
                "Content-Type": "application/json",
                "X-Music-Trace": trace,
            });
            response.end('{"ok":true}');

            return;
        }

        if (
            request.url === nextTrack &&
            request.method === "POST" &&
            request.headers.origin === origin &&
            request.headers.cookie === "session=" + cookie &&
            request.headers["x-csrf-token"] === csrf &&
            request.headers["x-music-trace"] === trace
        ) {
            let received = "";

            request.setEncoding("utf8");
            request.on("data", (chunk: string) => {
                received += chunk;
            });
            request.on("end", () => {
                commands.push(received);
                response.writeHead(200, { "Content-Type": "application/json" });
                response.write('{"accepted":', () => response.destroy());
            });

            return;
        }

        response.writeHead(404).end();
    });

    return {
        backend,
        commands,
        closed: () => closed,
        disconnect: () => stream!.destroy(),
    };
}
