import "server-only";

import { backendOrigin } from "@discordmusic/web/server/backend-origin";

const timeoutMs = 30_000;
const requestHeaders = [
    "Content-Type",
    "Cookie",
    "Origin",
    "X-CSRF-Token",
    "X-Music-Trace",
    "X-Voice-Revision",
    "X-Voice-Peers",
    "Last-Event-ID",
];
const responseHeaders = [
    "Allow",
    "Content-Type",
    "Retry-After",
    "X-Accel-Buffering",
    "X-Music-Trace",
];
const privateHeaders = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
};

function selectHeaders(source: Headers, names: readonly string[]): Headers {
    const headers = new Headers();

    for (const name of names) {
        const value = source.get(name);

        if (value !== null) {
            headers.set(name, value);
        }
    }

    return headers;
}

// A subscription can outlive the request deadline. Bound each pending read
// instead. On disconnect EventSource must see EOF, never a synthetic event.
function forwardEvents(
    body: ReadableStream<Uint8Array>,
    connection: AbortController,
) {
    const reader = body.getReader();
    let cancelled = false;

    return new ReadableStream<Uint8Array>({
        async pull(controller) {
            const timer = setTimeout(() => connection.abort(), timeoutMs);

            try {
                const chunk = await reader.read();

                if (!cancelled && !chunk.done) {
                    controller.enqueue(chunk.value);

                    return;
                }
            } catch {
                // Headers are already sent. Don't pass transport errors to Next.js.
            } finally {
                clearTimeout(timer);
            }

            if (!cancelled) {
                controller.close();
            }
        },
        cancel() {
            cancelled = true;
            connection.abort();

            return reader.cancel().catch(() => {});
        },
    });
}

export async function forwardApi(request: Request): Promise<Response> {
    const connection = new AbortController();
    const timer = setTimeout(() => connection.abort(), timeoutMs);

    try {
        const { pathname, search } = new URL(request.url);

        if (!pathname.startsWith("/api/")) {
            return new Response(null, { status: 400, headers: privateHeaders });
        }

        const target = new URL(backendOrigin());

        target.pathname = pathname;
        target.search = search;
        const options: RequestInit & { duplex: "half" } = {
            method: request.method,
            headers: selectHeaders(request.headers, requestHeaders),
            body: request.body,
            duplex: "half",
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.any([request.signal, connection.signal]),
        };
        const upstream = await fetch(target, options);
        const headers = selectHeaders(upstream.headers, responseHeaders);

        for (const [name, value] of Object.entries(privateHeaders)) {
            headers.set(name, value);
        }

        for (const cookie of upstream.headers.getSetCookie()) {
            headers.append("Set-Cookie", cookie);
        }

        const init = { status: upstream.status, headers };

        if (
            upstream.body &&
            headers.get("Content-Type")?.startsWith("text/event-stream")
        ) {
            headers.set("Cache-Control", "no-store, no-transform");

            return new Response(forwardEvents(upstream.body, connection), init);
        }

        // Finish finite API replies before committing their status. An interrupted
        // response must not look like success, even for a command with no reply.
        const body = upstream.body ? await upstream.arrayBuffer() : null;

        return new Response(body, init);
    } catch {
        // A command may already have taken effect. Neither log the URL nor retry.
        return new Response(null, { status: 502, headers: privateHeaders });
    } finally {
        clearTimeout(timer);
    }
}
