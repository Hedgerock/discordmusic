import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { get } from "node:http";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";

type Health = "ready" | "unavailable" | "offline" | "timeout" | "invalid";
type Target = "backend" | "web";
type Probe = { target: Target; port: number };
type Sample = { status: Health; durationMs: number };
interface Report extends Sample {
    timestamp: string;
    target: Target;
    event: "initial" | "alert" | "recovered" | "changed" | "heartbeat";
    failures: number;
}

export function monitorOptions(args: string[]) {
    const { values } = parseArgs({
        args,
        options: {
            port: { type: "string", default: "3001" },
            "web-port": { type: "string" },
            once: { type: "boolean", default: false },
        },
    });
    const port = (value: string) => {
        if (!/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > 65535) {
            throw new Error("Invalid local port");
        }

        return Number(value);
    };
    const probes: Probe[] = [{ target: "backend", port: port(values.port) }];

    if (values["web-port"] !== undefined) {
        probes.push({ target: "web", port: port(values["web-port"]) });
    }

    return { probes, once: values.once };
}

// Only the two health responses are valid. Never follow redirects or log
// response bodies, headers, exception messages or arguments.
export async function probeHealth(
    port: number,
    timeoutMs = 3000,
): Promise<Sample> {
    const start = performance.now();
    const signal = AbortSignal.timeout(timeoutMs);
    const status = await new Promise<Health>((resolve) => {
        const request = get(
            {
                hostname: "127.0.0.1",
                port,
                path: "/api/health",
                agent: false,
                signal,
            },
            (response) => {
                let body = "";

                response.on("error", () =>
                    resolve(signal.aborted ? "timeout" : "offline"),
                );
                response.setEncoding("utf8");
                response.on("data", (chunk: string) => {
                    if (body.length + chunk.length > 256) {
                        resolve("invalid");
                        response.destroy();

                        return;
                    }

                    body += chunk;
                });
                response.on("end", () => {
                    try {
                        const value = JSON.parse(body) as {
                            status?: unknown;
                        } | null;

                        if (
                            response.statusCode === 200 &&
                            value?.status === "ready"
                        ) {
                            resolve("ready");
                        } else if (
                            response.statusCode === 503 &&
                            value?.status === "unavailable"
                        ) {
                            resolve("unavailable");
                        } else {
                            resolve("invalid");
                        }
                    } catch {
                        resolve("invalid");
                    }
                });
            },
        );

        request.on("error", () =>
            resolve(signal.aborted ? "timeout" : "offline"),
        );
    });

    return { status, durationMs: Math.round(performance.now() - start) };
}

export function trackHealth(target: Target) {
    let previous: Health | undefined;
    let failures = 0;
    let lastReport = 0;

    return (
        { status, durationMs }: Sample,
        now = Date.now(),
    ): Report | undefined => {
        const failed = status !== "ready";
        const changed = status !== previous;
        const first = previous === undefined;
        const recovered = !failed && failures > 0;

        failures = failed ? failures + 1 : 0;
        previous = status;

        if (!changed && failures !== 3 && now - lastReport < 60_000) {
            return;
        }

        lastReport = now;
        let event: Report["event"] = "heartbeat";

        if (first) {
            event = "initial";
        } else if (failures === 3) {
            event = "alert";
        } else if (recovered) {
            event = "recovered";
        } else if (changed) {
            event = "changed";
        }

        return {
            timestamp: new Date(now).toISOString(),
            target,
            event,
            status,
            durationMs,
            failures,
        };
    };
}

export function writeReport(directory: string, report: Report) {
    const file = join(directory, "monitor.jsonl");
    const line = JSON.stringify(report) + "\n";

    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;

    if (size + Buffer.byteLength(line) > 1024 * 1024) {
        renameSync(file, join(directory, "monitor.previous.jsonl"));
    }

    appendFileSync(file, line, { mode: 0o600 });
}

async function run() {
    const { probes, once } = monitorOptions(process.argv.slice(2));
    const watchers = probes.map(({ target, port }) => {
        const update = trackHealth(target);

        return async () => {
            const sample = await probeHealth(port);
            const report = update(sample);

            if (report) {
                console.info(JSON.stringify(report));
                writeReport("logs", report);
            }

            return sample.status === "ready";
        };
    });

    while (true) {
        const results = await Promise.all(watchers.map((watch) => watch()));

        if (once) {
            process.exitCode = results.every(Boolean) ? 0 : 1;

            return;
        }

        await wait(5000);
    }
}

if (import.meta.main) {
    run().catch(() => {
        console.error(
            "Monitor failed. Check local ports and write access to logs.",
        );
        process.exitCode = 2;
    });
}
