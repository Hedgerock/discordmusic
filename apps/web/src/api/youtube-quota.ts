import { ApiFailure, json } from "@discordmusic/web/api/auth";

function timestamp(value: unknown) {
    if (
        typeof value !== "string" ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new ApiFailure(503, "INVALID_RESPONSE");
    }

    return Date.parse(value);
}

export async function readYoutubeQuota(csrf: string, signal: AbortSignal) {
    const data = await json("/api/session/youtube-quota", signal, {
        "X-CSRF-Token": csrf,
    });

    if (!data || typeof data !== "object" || !("status" in data)) {
        throw new ApiFailure(503, "INVALID_RESPONSE");
    }

    if (data.status === "unavailable") {
        return "unavailable" as const;
    }

    const value = data as Record<string, unknown>;
    const units = value.estimatedUnits;
    const limit = value.configuredDailyLimit;
    const since = timestamp(value.observedSince);
    const measured = timestamp(value.measuredAt);
    const reset = timestamp(value.nextResetAt);

    if (
        data.status !== "ready" ||
        value.source !== "backend_process_estimate" ||
        typeof units !== "number" ||
        !Number.isSafeInteger(units) ||
        units < 0 ||
        (limit !== null &&
            (typeof limit !== "number" ||
                !Number.isSafeInteger(limit) ||
                limit < 1)) ||
        since > measured ||
        measured >= reset
    ) {
        throw new ApiFailure(503, "INVALID_RESPONSE");
    }

    return { units, limit, since, measured, reset };
}

export type QuotaReading = Awaited<ReturnType<typeof readYoutubeQuota>>;
