import { createHttpServer } from "@discordmusic/app/create-http-server.js";

const configuredPort = process.env.HTTP_SMOKE_PORT ?? "3001";

if (!/^\d{1,5}$/.test(configuredPort) || Number(configuredPort) > 65_535) {
    console.error("HTTP_SMOKE_PORT must be an integer between 0 and 65535.");
    process.exitCode = 1;
} else {
    // The permanent Discord runtime is not implemented at this architecture stage.
    const server = createHttpServer({ isReady: () => false });

    server.on("error", () => {
        console.error("HTTP smoke server failed.");
        process.exitCode = 1;
    });
    server.listen(Number(configuredPort), "127.0.0.1", () => {
        const address = server.address();

        if (address && typeof address !== "string") {
            console.info(
                `HTTP smoke listening at http://127.0.0.1:${address.port}`,
            );
        }
    });
    const stop = () => {
        const deadline = setTimeout(() => {
            server.closeAllConnections();
            process.exitCode = 1;
        }, 5_000).unref();

        server.close(() => {
            clearTimeout(deadline);
            process.off("SIGINT", stop);
            process.off("SIGTERM", stop);
        });
    };

    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
}
