type Method = "playlistItems.list" | "videos.list";

const pacific = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
});

function pacificDay(now: number) {
    const parts = pacific.formatToParts(now);
    const value = (name: string) =>
        Number(parts.find((p) => p.type === name)?.value);

    return Date.UTC(value("year"), value("month") - 1, value("day"));
}

function period(now: number) {
    const day = pacificDay(now);
    // Pacific midnight is 07:00 or 08:00 UTC. Determine each boundary
    // separately because a quota day can be 23 or 25 hours long.
    const midnight = (date: number) => {
        const early = date + 7 * 3_600_000;

        return pacificDay(early) === date ? early : early + 3_600_000;
    };

    return {
        date: new Date(day).toISOString().slice(0, 10),
        from: midnight(day),
        until: midnight(day + 86_400_000),
        requests: { "playlistItems.list": 0, "videos.list": 0 },
        outcomes: {
            received: 0,
            quotaExceeded: 0,
            rateLimited: 0,
            accessDenied: 0,
            timeout: 0,
            network: 0,
            cancelled: 0,
            other: 0,
        },
        pending: 0,
    };
}

function outcome(code: string | null) {
    switch (code) {
        case null:
            return "received";
        case "YOUTUBE_QUOTA_EXCEEDED":
            return "quotaExceeded";
        case "YOUTUBE_ACCESS_DENIED":
            return "accessDenied";
        case "YOUTUBE_RATE_LIMITED":
            return "rateLimited";
        case "YOUTUBE_TIMEOUT":
            return "timeout";
        case "YOUTUBE_REQUEST_FAILED":
            return "network";
        case "CANCELLED":
            return "cancelled";
        default:
            return "other";
    }
}

/** One process, all guilds. Never store URLs, credentials or upstream text. */
export class YoutubeDataUsage {
    private readonly started: number;
    private window: ReturnType<typeof period>;

    constructor(
        private readonly configuredDailyLimit: number | null = null,
        private readonly now: () => number = Date.now,
    ) {
        this.started = now();
        this.window = period(this.started);
    }

    private current() {
        const now = this.now();

        if (now >= this.window.until || now < this.window.from) {
            this.window = period(now);
        }

        return this.window;
    }

    observe(method: Method) {
        return () => {
            const bucket = this.current();

            bucket.requests[method]++;
            bucket.pending++;

            // Attribute late responses to the day on which the request began.
            return (code: string | null) => {
                bucket.pending--;
                bucket.outcomes[outcome(code)]++;
            };
        };
    }

    snapshot() {
        const { date, from, until, requests, outcomes, pending } =
            this.current();

        return {
            source: "backend_process_estimate",
            pacificDate: date,
            observedSince: new Date(Math.max(this.started, from)).toISOString(),
            nextResetAt: new Date(until).toISOString(),
            configuredDailyLimit: this.configuredDailyLimit,
            estimatedUnits:
                requests["playlistItems.list"] + requests["videos.list"],
            requests: { ...requests },
            pending,
            outcomes: { ...outcomes },
        };
    }
}
