import "server-only";

export function backendOrigin(): string {
    const backend = URL.parse(
        process.env.WEB_API_ORIGIN ?? "http://127.0.0.1:3001",
    );

    if (
        !backend ||
        backend.protocol !== "http:" ||
        !["localhost", "127.0.0.1", "[::1]"].includes(backend.hostname) ||
        backend.username ||
        backend.password ||
        backend.pathname !== "/" ||
        backend.search ||
        backend.hash
    ) {
        throw new Error("Invalid backend origin.");
    }

    return backend.origin;
}
