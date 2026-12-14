import { fileURLToPath } from "node:url";

import { configDefaults, defineConfig } from "vitest/config";

const nativeContinuity = "tests/integration/youtube-http-continuity.test.ts";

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
        testTimeout: 10_000,
        projects: [
            {
                extends: true,
                test: {
                    name: "native-http-continuity",
                    include: [nativeContinuity],
                    sequence: { groupOrder: 0 },
                },
            },
            {
                extends: true,
                test: {
                    name: "repository",
                    include: ["tests/**/*.test.ts"],
                    exclude: [...configDefaults.exclude, nativeContinuity],
                    sequence: { groupOrder: 1 },
                },
            },
        ],
    },
});
