import type { DiagnosticFields } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";

const availability = new Set([
    "public",
    "unlisted",
    "needs_auth",
    "private",
    "premium_only",
    "subscriber_only",
]);

export function youtubeMetadataFields(
    value: unknown,
    videoId: string,
    expectedDurationSeconds: number,
): Pick<
    DiagnosticFields,
    | "videoId"
    | "metadataAvailability"
    | "expectedDurationMs"
    | "actualDurationMs"
    | "metadataIdMatches"
> {
    const record =
        value && typeof value === "object" && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : {};
    const duration = record.duration;

    return {
        videoId,
        expectedDurationMs: Math.round(expectedDurationSeconds * 1000),
        ...(typeof duration === "number" &&
        Number.isFinite(duration) &&
        duration >= 0 &&
        duration <= 86_400
            ? { actualDurationMs: Math.round(duration * 1000) }
            : {}),
        metadataIdMatches: record.id === videoId,
        metadataAvailability:
            typeof record.availability === "string" &&
            availability.has(record.availability)
                ? (record.availability as DiagnosticFields["metadataAvailability"])
                : "unknown",
    };
}
