import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// Explicit, serial measurements; the correctness suite keeps its existing configuration.
export default defineConfig({
    resolve: {
        alias: [
            {
                find: /^@discordmusic\/web\//,
                replacement: fileURLToPath(
                    new URL("./apps/web/src/", import.meta.url),
                ),
            },
            {
                find: /^@discordmusic\//,
                replacement: fileURLToPath(new URL("./src/", import.meta.url)),
            },
        ],
    },
    test: {
        environment: "node",
        include: ["profiles/*.profile.ts"],
        reporters: ["default"],
        fileParallelism: false,
        testTimeout: 900_000,
        hookTimeout: 120_000,
    },
});
