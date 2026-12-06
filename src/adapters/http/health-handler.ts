import type { RequestListener } from "node:http";

export interface ReadinessProbe {
    isReady(): boolean;
}

export function createHealthHandler(probe: ReadinessProbe): RequestListener {
    return (request, response) => {
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Content-Type-Options", "nosniff");

        if (request.url?.split("?")[0] !== "/api/health") {
            response
                .writeHead(404)
                .end(JSON.stringify({ error: { code: "NOT_FOUND" } }));

            return;
        }

        if (request.method !== "GET" && request.method !== "HEAD") {
            response.setHeader("Allow", "GET, HEAD");
            response
                .writeHead(405)
                .end(JSON.stringify({ error: { code: "METHOD_NOT_ALLOWED" } }));

            return;
        }

        let ready = false;

        try {
            ready = probe.isReady();
        } catch {
            // A private runtime failure is represented only as unavailable readiness.
        }

        const status = ready ? "ready" : "unavailable";

        response.writeHead(ready ? 200 : 503);
        response.end(
            request.method === "HEAD" ? undefined : JSON.stringify({ status }),
        );
    };
}
