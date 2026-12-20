const eventsPath = /^\/api\/guilds\/[1-9]\d{0,19}\/playback\/events$/;
const traceQuery =
    /^\?diagnostic=[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

export const config = { matcher: ["/api/:path*", "/auth/:path*"] };

// Next.js includes the full destination in failed rewrite logs. Only the
// dedicated OAuth handler and the SSE trace use query parameters.
export function proxy(request: Request) {
    const { pathname, search } = new URL(request.url);

    if (
        !search ||
        pathname === "/auth/discord/callback" ||
        (eventsPath.test(pathname) && traceQuery.test(search))
    ) {
        return;
    }

    return new Response(null, {
        status: 400,
        headers: {
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
        },
    });
}
