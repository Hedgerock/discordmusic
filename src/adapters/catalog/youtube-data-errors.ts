// Only structured provider reasons may identify an exhausted quota. A plain
// HTTP 403 also covers private playlists and project configuration errors.
export function youtubeRefusal(body: unknown): string {
    const fallback = "YOUTUBE_HTTP_403";
    const errors = (body as { error?: { errors?: unknown } } | null)?.error
        ?.errors;

    if (!Array.isArray(errors)) {
        return fallback;
    }

    const reasons = errors.map(
        (item: { reason?: unknown } | null) => item?.reason,
    );

    if (
        reasons.includes("quotaExceeded") ||
        reasons.includes("dailyLimitExceeded")
    ) {
        return "YOUTUBE_QUOTA_EXCEEDED";
    }

    if (
        reasons.includes("rateLimitExceeded") ||
        reasons.includes("userRateLimitExceeded")
    ) {
        return "YOUTUBE_RATE_LIMITED";
    }

    if (
        reasons.includes("playlistItemsNotAccessible") ||
        reasons.includes("insufficientPermissions") ||
        reasons.includes("forbidden")
    ) {
        return "YOUTUBE_ACCESS_DENIED";
    }

    return fallback;
}

// These are the only Data API failures shared with either import interface.
export function playlistDataError(code: string) {
    switch (code) {
        case "YOUTUBE_QUOTA_EXCEEDED":
            return "PLAYLIST_LIMIT_REACHED";
        case "YOUTUBE_RATE_LIMITED":
            return "PLAYLIST_RATE_LIMITED";
        case "YOUTUBE_ACCESS_DENIED":
            return "PLAYLIST_ACCESS_DENIED";
        case "YOUTUBE_REQUEST_FAILED":
        case "YOUTUBE_TIMEOUT":
            return "PLAYLIST_CONNECTION_FAILED";
        default:
            return "PLAYLIST_SOURCE_UNAVAILABLE";
    }
}
