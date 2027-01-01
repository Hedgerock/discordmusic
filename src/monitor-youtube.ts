import { lstatSync, readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";

import type { MetricsSnapshot } from "@discordmusic/adapters/diagnostics/backend-metrics.js";

const path = "logs/backend/metrics.json";
const pacific = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
});

function dayAt(time: number) {
    const parts = pacific.formatToParts(time);
    const part = (type: string) => parts.find((p) => p.type === type)?.value;

    return [part("year"), part("month"), part("day")].join("-");
}

function count(value: unknown): number {
    if (
        typeof value !== "number" ||
        !Number.isSafeInteger(value) ||
        value < 0
    ) {
        throw new Error();
    }

    return value;
}

function instant(value: unknown) {
    if (typeof value !== "string" || new Date(value).toISOString() !== value) {
        throw new Error();
    }

    return Date.parse(value);
}

// Rebuild the report from safe fields. The snapshot may have other sections.
function counters(data: NonNullable<MetricsSnapshot["youtubeDataApi"]>) {
    const pages = count(data.requests["playlistItems.list"]);
    const videos = count(data.requests["videos.list"]);
    const pending = count(data.pending);
    const estimatedUnits = count(data.estimatedUnits);
    const limit =
        data.configuredDailyLimit === null
            ? null
            : count(data.configuredDailyLimit);
    const outcomes = {
        received: count(data.outcomes.received),
        quotaExceeded: count(data.outcomes.quotaExceeded),
        accessDenied: count(data.outcomes.accessDenied),
        rateLimited: count(data.outcomes.rateLimited),
        timeout: count(data.outcomes.timeout),
        network: count(data.outcomes.network),
        cancelled: count(data.outcomes.cancelled),
        other: count(data.outcomes.other),
    };
    const total = Object.values(outcomes).reduce(
        (n, value) => n + value,
        pending,
    );

    if (
        limit === 0 ||
        pages + videos !== estimatedUnits ||
        total !== estimatedUnits
    ) {
        throw new Error();
    }

    return {
        estimatedUnits,
        configuredDailyLimit: limit,
        pages,
        videos,
        pending,
        outcomes,
    };
}

export function youtubeReport(text: string, now = Date.now()) {
    try {
        const snapshot = JSON.parse(text) as MetricsSnapshot;

        if (snapshot.schema !== 1) {
            return { status: "invalid" } as const;
        }

        if (snapshot.backend !== "running") {
            return { status: "inactive" } as const;
        }

        const at = instant(snapshot.timestamp);

        if (at > now || now - at > 30_000) {
            return { status: "stale" } as const;
        }

        const data = snapshot.youtubeDataApi;

        if (data === undefined) {
            return { status: "no_data" } as const;
        }

        const since = instant(data.observedSince);
        const reset = instant(data.nextResetAt);
        const date = dayAt(at);

        if (
            data.source !== "backend_process_estimate" ||
            since > at ||
            data.pacificDate !== date ||
            dayAt(since) !== date ||
            dayAt(reset - 1) !== date ||
            dayAt(reset) === date
        ) {
            return { status: "invalid" } as const;
        }

        // The last snapshot before midnight can still be less than 30 s old.
        if (reset <= now) {
            return { status: "stale" } as const;
        }

        return {
            status: "ready",
            source: data.source,
            timestamp: snapshot.timestamp,
            observedSince: data.observedSince,
            nextResetAt: data.nextResetAt,
            ...counters(data),
        } as const;
    } catch {
        return { status: "invalid" } as const;
    }
}

function readReport() {
    try {
        const file = lstatSync(path);

        if (!file.isFile() || file.size > 16_384) {
            return { status: "invalid" } as const;
        }

        return youtubeReport(readFileSync(path, "utf8"));
    } catch {
        return { status: "no_data" } as const;
    }
}

type Reading = ReturnType<typeof readReport>;
type Estimate = Extract<Reading, { status: "ready" }>;

const messages = {
    inactive: "Backend не запущен. Ожидаю запуска.",
    stale: "Снимок устарел. Ожидаю обновления.",
    invalid: "Некорректный снимок. Проверьте версию backend.",
    no_data:
        "Нет данных. Проверьте доступ к метрикам и настройку YOUTUBE_API_KEY.",
};

export function trackYoutubeUsage() {
    let last: Estimate | undefined;
    let baseline = 0;
    let warning: string | undefined;

    function update(sample: Reading) {
        if (sample.status !== "ready") {
            last = undefined;

            if (warning !== sample.status) {
                warning = sample.status;

                return messages[sample.status];
            }

            return;
        }

        warning = undefined;
        const lines: string[] = [];

        if (
            !last ||
            last.observedSince !== sample.observedSince ||
            last.estimatedUnits > sample.estimatedUnits
        ) {
            baseline = sample.estimatedUnits;
            lines.push(
                `Наблюдение с ${sample.observedSince} · сброс ${sample.nextResetAt}`,
            );
            lines.push(
                `Лимит из настроек · ${sample.configuredDailyLimit ?? "не задан"}`,
            );
        } else if (
            last.estimatedUnits === sample.estimatedUnits &&
            last.pending === sample.pending
        ) {
            return;
        }

        last = sample;
        lines.push(
            `${sample.timestamp} · оценка ${sample.estimatedUnits} ед. · прирост +${sample.estimatedUnits - baseline}`,
            `Страницы ${sample.pages} · сведения о видео ${sample.videos} · в работе ${sample.pending}`,
        );

        const issues = Object.entries(sample.outcomes)
            .filter(([key, n]) => key !== "received" && n > 0)
            .map(([key, n]) => `${key}=${n}`);

        if (issues.length) {
            lines.push(`За период · ${issues.join(" · ")}`);
        }

        return lines.join("\n");
    }

    return {
        update,
        mark() {
            baseline = last?.estimatedUnits ?? 0;

            return last
                ? `Точка отсчёта · ${baseline} ед.`
                : "Ожидаю свежий снимок.";
        },
    };
}

async function run() {
    const { values } = parseArgs({ options: { once: { type: "boolean" } } });

    if (values.once) {
        const sample = readReport();

        console.info(JSON.stringify(sample));
        process.exitCode = sample.status === "ready" ? 0 : 1;

        return;
    }

    const tracker = trackYoutubeUsage();

    console.info(
        "YouTube Data API · оценка одного процесса. Enter — отсчёт заново, Ctrl+C — выход.",
    );

    if (process.stdin.isTTY) {
        process.stdin.on("data", () => console.info(tracker.mark()));
    }

    while (true) {
        const message = tracker.update(readReport());

        if (message) {
            console.info(message);
        }

        await wait(5000);
    }
}

if (import.meta.main) {
    run().catch(() => {
        console.error("Use monitor:youtube with no arguments or --once.");
        process.exitCode = 2;
    });
}
