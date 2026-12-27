import {
    appendFileSync,
    mkdirSync,
    readFileSync,
    renameSync,
    statSync,
} from "node:fs";
import { get } from "node:http";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs, parseEnv } from "node:util";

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
            telegram: { type: "boolean", default: false },
            "telegram-test": { type: "boolean", default: false },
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

    if (
        [values.once, values.telegram, values["telegram-test"]].filter(Boolean)
            .length > 1
    ) {
        throw new Error("Choose one monitor mode.");
    }

    return {
        probes,
        once: values.once,
        telegram: values.telegram,
        test: values["telegram-test"],
    };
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

type Check = Pick<Report, "target" | "status"> & {
    event: Report["event"] | undefined;
};

type Send = (text: string) => Promise<boolean>;

const statusLabels: Record<Health, string> = {
    ready: "готов",
    offline: "нет соединения",
    unavailable: "сервис не готов",
    timeout: "истекло время ответа",
    invalid: "неожиданный ответ",
};

async function acknowledged(response: Response) {
    const reader = response.body?.getReader();

    if (!reader) {
        return false;
    }

    try {
        if (response.status !== 200) {
            return false;
        }

        const decoder = new TextDecoder();
        let body = "";
        let bytes = 0;

        while (true) {
            const { done, value } = await reader.read();

            if (done) {
                return JSON.parse(body + decoder.decode())?.ok === true;
            }

            bytes += value.byteLength;

            if (bytes > 16384) {
                return false;
            }

            body += decoder.decode(value, { stream: true });
        }
    } finally {
        await reader.cancel();
    }
}

export function telegramSender(
    settings: Record<string, string | undefined>,
): Send {
    const token = settings.MONITOR_TELEGRAM_BOT_TOKEN;
    const chat = settings.MONITOR_TELEGRAM_CHAT_ID;

    if (
        !token ||
        !/^[1-9]\d{0,19}:[A-Za-z0-9_-]{20,128}$/.test(token) ||
        !chat ||
        !/^[1-9]\d{0,15}$/.test(chat) ||
        !Number.isSafeInteger(Number(chat))
    ) {
        throw new Error("Invalid Telegram monitor settings.");
    }

    return async (text) => {
        try {
            const response = await fetch(
                `https://api.telegram.org/bot${token}/sendMessage`,
                {
                    method: "POST",
                    redirect: "error",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ chat_id: Number(chat), text }),
                    signal: AbortSignal.timeout(3000),
                },
            );

            return await acknowledged(response);
        } catch {
            // Request errors may contain the token, chat ID or response body.
            return false;
        }
    };
}

export function telegramAlerts(send: Send) {
    let incident: "none" | "sent" | "unconfirmed" = "none";

    return async (checks: readonly Check[]) => {
        const ready = checks.every((check) => check.status === "ready");

        if (ready) {
            const notify = incident === "sent";

            incident = "none";

            if (
                notify &&
                !(await send(
                    "Discord Music · Связь восстановлена. Все проверки пройдены.",
                ))
            ) {
                console.warn("Telegram recovery delivery unconfirmed.");
            }

            return;
        }

        if (
            incident !== "none" ||
            !checks.some((check) => check.event === "alert")
        ) {
            return;
        }

        const lines = checks.map(
            ({ target, status }) =>
                `${target === "backend" ? "Backend" : "Веб-прокси"} — ${statusLabels[status]}`,
        );

        // A timeout does not prove that Telegram rejected the message.
        incident = "unconfirmed";

        if (
            await send(
                [
                    "Discord Music · Сбой после трёх проверок подряд.",
                    ...lines,
                ].join("\n"),
            )
        ) {
            incident = "sent";
        } else {
            console.warn("Telegram alert delivery unconfirmed.");
        }
    };
}

async function run() {
    const { probes, once, telegram, test } = monitorOptions(
        process.argv.slice(2),
    );
    let notify: ReturnType<typeof telegramAlerts> | undefined;

    if (telegram || test) {
        let send: Send;

        try {
            send = telegramSender(
                parseEnv(readFileSync(".env.monitor", "utf8")),
            );
        } catch {
            console.error("Check Telegram settings in .env.monitor.");
            process.exitCode = 2;

            return;
        }

        if (test) {
            if (await send("Discord Music · Проверка оповещений монитора.")) {
                console.info("Telegram test confirmed.");
            } else {
                console.error("Telegram test delivery unconfirmed.");
                process.exitCode = 1;
            }

            return;
        }

        notify = telegramAlerts(send);
    }

    const watchers = probes.map(({ target, port }) => {
        const update = trackHealth(target);

        return async () => {
            const sample = await probeHealth(port);
            const report = update(sample);

            if (report) {
                console.info(JSON.stringify(report));
                writeReport("logs", report);
            }

            return { target, status: sample.status, event: report?.event };
        };
    });

    while (true) {
        const results = await Promise.all(watchers.map((watch) => watch()));

        if (once) {
            process.exitCode = results.every(({ status }) => status === "ready")
                ? 0
                : 1;

            return;
        }

        await Promise.all([wait(5000), notify?.(results)]);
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
