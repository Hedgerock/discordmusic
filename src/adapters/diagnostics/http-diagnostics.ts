import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import type {
    CloseReason,
    DiagnosticFields,
    DiagnosticLog,
    DiagnosticTrace,
} from "@discordmusic/adapters/diagnostics/diagnostic-log.js";

const traces = new WeakMap<IncomingMessage, DiagnosticTrace>();
const uuid = (value: unknown): value is string =>
    typeof value === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
        value,
    );

export const requestTrace = (
    request: IncomingMessage,
): DiagnosticTrace | undefined => traces.get(request);
function route(path: string): DiagnosticFields["route"] {
    if (path === "/api/health") {
        return "health";
    }

    if (path === "/api/session") {
        return "session";
    }

    if (path === "/api/guilds") {
        return "guilds";
    }

    if (/^\/api\/guilds\/\d+\/voice-channels$/.test(path)) {
        return "channels";
    }

    if (/^\/api\/guilds\/\d+\/playback$/.test(path)) {
        return "snapshot";
    }

    if (/^\/api\/guilds\/\d+\/playback\/events$/.test(path)) {
        return "events";
    }

    if (/^\/api\/guilds\/\d+\/playback\//.test(path)) {
        return "command";
    }

    return "other";
}
export function observeHttp(
    request: IncomingMessage,
    response: ServerResponse,
    log: DiagnosticLog,
): void {
    const url = new URL(request.url ?? "/", "http://localhost");
    const header = request.headers["x-music-trace"];
    const query =
        route(url.pathname) === "events"
            ? url.searchParams.get("diagnostic")
            : undefined;
    const requestId = uuid(header)
        ? header
        : uuid(query)
          ? query
          : randomUUID();
    const trace = log.scope({
        requestId,
        route: route(url.pathname),
        method: ["GET", "POST", "DELETE"].includes(request.method ?? "")
            ? (request.method as "GET" | "POST" | "DELETE")
            : "OTHER",
    });

    traces.set(request, trace);
    response.setHeader("X-Music-Trace", requestId);
    trace.emit("http.start");
    const start = performance.now();
    let ended = false;
    const done = (reason: CloseReason) => {
        if (ended) {
            return;
        }

        ended = true;
        trace.emit("http.end", {
            reason,
            durationMs: performance.now() - start,
            ...(response.headersSent ? { status: response.statusCode } : {}),
        });
        request.off("aborted", aborted);
        request.off("error", requestError);
        response.off("finish", finished);
        response.off("close", closed);
        response.off("error", responseError);
    };
    const aborted = () => done("request_aborted");
    const requestError = () => done("request_error");
    const finished = () => done("finish");
    const closed = () => done("response_closed");
    const responseError = () => done("response_error");

    request.once("aborted", aborted);
    request.once("error", requestError);
    response.once("finish", finished);
    response.once("close", closed);
    response.once("error", responseError);
}
