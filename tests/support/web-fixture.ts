import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import {
    mkdir,
    mkdtemp,
    readdir,
    readFile,
    rm,
    writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { basename, dirname, extname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const web = join(root, "apps", "web");
const artifacts = join(web, ".architecture");
const webRequire = createRequire(join(web, "package.json"));
const nextCli = join(
    dirname(webRequire.resolve("next/package.json")),
    "dist",
    "bin",
    "next",
);

export const privateMarkers = [
    "web-test-private-discord-token",
    "web-test-private-audius-key",
    "web-test-private-oauth-secret",
    "web-test-private-youtube-key",
];

export function isolatedEnvironment(origin: string): NodeJS.ProcessEnv {
    const environment: NodeJS.ProcessEnv = {};

    for (const [key, value] of Object.entries(process.env)) {
        if (
            /^(path|systemroot|windir|temp|tmp|localappdata|appdata|userprofile|pathext|comspec|number_of_processors|processor_architecture)$/i.test(
                key,
            )
        ) {
            environment[key] = value;
        }
    }

    return {
        ...environment,
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        WEB_API_ORIGIN: origin,
        DISCORD_TOKEN: privateMarkers[0],
        AUDIUS_API_KEY: privateMarkers[1],
        DISCORD_CLIENT_SECRET: privateMarkers[2],
        YOUTUBE_API_KEY: privateMarkers[3],
    };
}

async function copySource(source: string, target: string): Promise<void> {
    await mkdir(target, { recursive: true });

    for (const entry of await readdir(source, { withFileTypes: true })) {
        const from = join(source, entry.name);
        const to = join(target, entry.name);

        if (entry.isSymbolicLink()) {
            throw new Error("Web test source must not contain symlinks.");
        }

        if (entry.isDirectory()) {
            await copySource(from, to);
        } else if (
            [".ts", ".tsx", ".css", ".svg"].includes(extname(entry.name))
        ) {
            await writeFile(to, await readFile(from));
        }
    }
}

export async function createWebFixture(): Promise<string> {
    await mkdir(artifacts, { recursive: true });
    const fixture = await mkdtemp(join(artifacts, "web-"));

    await copySource(join(web, "src"), join(fixture, "src"));

    for (const name of ["package.json", "tsconfig.json"]) {
        await writeFile(join(fixture, name), await readFile(join(web, name)));
    }

    await writeFile(
        join(fixture, "next.config.mjs"),
        `export { default } from ${JSON.stringify(pathToFileURL(join(web, "next.config.mjs")).href)};\n`,
    );

    return fixture;
}

export async function removeWebFixture(fixture: string): Promise<void> {
    if (
        dirname(resolve(fixture)) !== resolve(artifacts) ||
        !basename(fixture).startsWith("web-")
    ) {
        throw new Error(
            "Refusing to remove a path outside the isolated web test directory.",
        );
    }

    await rm(fixture, { recursive: true, force: true, maxRetries: 3 });
}

export async function stopNode(
    child?: ChildProcess,
    tree = false,
): Promise<void> {
    if (!child || child.exitCode !== null || child.signalCode !== null) {
        return;
    }

    await new Promise<void>((resolveClosed, reject) => {
        const timer = setTimeout(
            () => reject(new Error("Web test child did not stop.")),
            5_000,
        );

        child.once("close", () => {
            clearTimeout(timer);
            resolveClosed();
        });

        if (tree && child.connected && child.send) {
            child.send("stop-web-test");
        } else {
            child.kill("SIGKILL");
        }
    });
}

export async function buildWebFixture(
    fixture: string,
    environment: NodeJS.ProcessEnv,
): Promise<void> {
    const child = spawn(
        process.execPath,
        [nextCli, "build", fixture, "--webpack"],
        {
            cwd: web,
            env: environment,
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
        },
    );
    let output = "";
    const collect = (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-12_000);
    };

    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    await new Promise<void>((resolveBuilt, reject) => {
        const timer = setTimeout(() => {
            child.kill("SIGKILL");
            reject(new Error("Web fixture build timed out."));
        }, 110_000);

        child.once("error", (cause) => {
            clearTimeout(timer);
            reject(cause);
        });
        child.once("close", (code) => {
            clearTimeout(timer);

            if (code === 0) {
                resolveBuilt();
            } else {
                reject(new Error(`Web fixture build failed: ${output}`));
            }
        });
    });
}

export async function startWebFixture(
    fixture: string,
    environment: NodeJS.ProcessEnv,
    mode: "start" | "dev" = "start",
) {
    const reservation = createServer();

    await new Promise<void>((resolvePort) =>
        reservation.listen(0, "127.0.0.1", resolvePort),
    );
    const address = reservation.address();

    if (!address || typeof address === "string") {
        throw new Error("Missing web test port.");
    }

    const port = address.port;

    await new Promise<void>((resolvePort, reject) =>
        reservation.close((error) => (error ? reject(error) : resolvePort())),
    );
    let launcher = nextCli;

    if (mode === "dev") {
        launcher = join(fixture, ".web-test-dev.cjs");
        // Emit the CLI's own shutdown event so it can close its server child on Windows.
        await writeFile(
            launcher,
            `process.on('message', (message) => { if (message === 'stop-web-test') process.emit('SIGTERM'); });\nrequire(${JSON.stringify(nextCli)});\n`,
        );
    }

    const child = spawn(
        process.execPath,
        [
            launcher,
            mode,
            fixture,
            ...(mode === "dev" ? ["--webpack"] : []),
            "--hostname",
            "127.0.0.1",
            "--port",
            String(port),
        ],
        {
            cwd: web,
            env: environment,
            windowsHide: true,
            stdio:
                mode === "dev"
                    ? ["ignore", "pipe", "pipe", "ipc"]
                    : ["ignore", "pipe", "pipe"],
        },
    );
    let output = "";
    let failure: unknown;
    const collect = (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-12_000);
    };

    child.stdout!.on("data", collect);
    child.stderr!.on("data", collect);
    child.once("error", (cause) => {
        failure = cause;
    });

    try {
        const deadline = Date.now() + 15_000;

        while (!output.includes("Ready")) {
            if (failure) {
                throw failure;
            }

            if (child.exitCode !== null || Date.now() >= deadline) {
                throw new Error(`Web test server failed: ${output}`);
            }

            await delay(50);
        }

        return {
            child,
            origin: `http://127.0.0.1:${port}`,
            output: () => output,
        };
    } catch (cause: unknown) {
        await stopNode(child);

        throw cause;
    }
}

export async function browserJavaScript(fixture: string): Promise<string> {
    const visit = async (directory: string): Promise<string[]> => {
        const content: string[] = [];

        for (const entry of await readdir(directory, { withFileTypes: true })) {
            const path = join(directory, entry.name);

            if (entry.isDirectory()) {
                content.push(...(await visit(path)));
            } else if (entry.name.endsWith(".js")) {
                content.push(await readFile(path, "utf8"));
            }
        }

        return content;
    };

    return (await visit(join(fixture, ".next", "static"))).join("\n");
}

export const browserDirectory = join(root, "tools", "browsers");
export const screenshotDirectory = join(artifacts, "screenshots");
