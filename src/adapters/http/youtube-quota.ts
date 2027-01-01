import type { IncomingMessage } from "node:http";

import { AuthFailure } from "@discordmusic/adapters/auth/auth-types.js";
import { sameNonce } from "@discordmusic/adapters/auth/web-sessions.js";
import type { WebSession } from "@discordmusic/adapters/auth/web-sessions.js";
import type { YoutubeDataUsage } from "@discordmusic/adapters/diagnostics/youtube-data-usage.js";
import type { WebAuthConfig } from "@discordmusic/app/web-auth-config.js";

export const quotaPath = "/api/session/youtube-quota";

export function canViewQuota(config: WebAuthConfig, session: WebSession) {
    return config.quotaAdminIds?.has(session.user.id) === true;
}

export function readQuota(
    request: IncomingMessage,
    session: WebSession,
    config: WebAuthConfig,
    usage?: Pick<YoutubeDataUsage, "snapshot">,
) {
    const csrf = request.headers["x-csrf-token"];

    if (
        !canViewQuota(config, session) ||
        typeof csrf !== "string" ||
        !sameNonce(csrf, session.csrfToken)
    ) {
        throw new AuthFailure("AUTH_FORBIDDEN", 403);
    }

    if (request.url !== quotaPath) {
        throw new AuthFailure("INVALID_REQUEST", 400);
    }

    const sample = usage?.snapshot();

    if (!sample) {
        return { status: "unavailable" };
    }

    return {
        status: "ready",
        source: sample.source,
        estimatedUnits: sample.estimatedUnits,
        configuredDailyLimit: sample.configuredDailyLimit,
        observedSince: sample.observedSince,
        measuredAt: new Date().toISOString(),
        nextResetAt: sample.nextResetAt,
    };
}
