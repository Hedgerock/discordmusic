import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve("playwright/package.json")), "cli.js");
const result = spawnSync(
    process.execPath,
    [cli, "install", "chromium", "--only-shell"],
    {
        stdio: "inherit",
        windowsHide: true,
        env: {
            ...process.env,
            PLAYWRIGHT_BROWSERS_PATH: fileURLToPath(
                new URL("../tools/browsers", import.meta.url),
            ),
        },
    },
);

if (result.error) {
    throw result.error;
}

process.exitCode = result.status ?? 1;
