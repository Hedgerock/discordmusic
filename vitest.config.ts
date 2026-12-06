import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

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
        include: ["tests/**/*.test.ts"],
        testTimeout: 10_000,
    },
});
