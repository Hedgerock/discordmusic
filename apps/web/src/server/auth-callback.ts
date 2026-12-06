import "server-only";

export async function forwardAuthCallback(request: Request): Promise<Response> {
    const headers = {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
    };

    try {
        const backend = new URL(
            process.env.WEB_API_ORIGIN ?? "http://127.0.0.1:3001",
        );

        if (
            backend.protocol !== "http:" ||
            !["localhost", "127.0.0.1", "[::1]"].includes(backend.hostname) ||
            backend.username ||
            backend.password ||
            backend.pathname !== "/" ||
            backend.search ||
            backend.hash
        ) {
            throw new Error();
        }

        const target = new URL("/auth/discord/callback", backend.origin);

        target.search = new URL(request.url).search;
        const response = await fetch(target, {
            headers: { Cookie: request.headers.get("cookie") ?? "" },
            redirect: "manual",
            cache: "no-store",
            signal: AbortSignal.any([
                request.signal,
                AbortSignal.timeout(25_000),
            ]),
        });

        void response.body?.cancel().catch(() => {});
        const location = response.headers.get("location");

        if (
            response.status !== 303 ||
            !["/", "/?auth=failed", "/?auth=denied"].includes(location ?? "")
        ) {
            throw new Error();
        }

        const outgoing = new Headers({ ...headers, Location: location! });

        for (const value of response.headers.getSetCookie()) {
            outgoing.append("Set-Cookie", value);
        }

        return new Response(null, { status: 303, headers: outgoing });
    } catch {
        // Proxy errors must not log the callback URL or its authorization code.
        return new Response(null, {
            status: 303,
            headers: { ...headers, Location: "/?auth=unavailable" },
        });
    }
}
