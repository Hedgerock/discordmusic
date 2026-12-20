import { fileURLToPath } from "node:url";

const apiOrigin = process.env.WEB_API_ORIGIN ?? "http://127.0.0.1:3001";
const parsed = URL.parse(apiOrigin);

if (
    !parsed ||
    parsed.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash
) {
    throw new Error("WEB_API_ORIGIN must be a loopback HTTP origin.");
}

export default {
    poweredByHeader: false,
    logging: { incomingRequests: false, browserToTerminal: false },
    outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
    async rewrites() {
        return [
            {
                source: "/api/:path*",
                destination: `${parsed.origin}/api/:path*`,
            },
            {
                source: "/auth/:path*",
                destination: `${parsed.origin}/auth/:path*`,
            },
        ];
    },
};
