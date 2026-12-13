import type { QueueContributor } from "@discordmusic/core/model/playback-session.js";

export function queueContributor(
    userId: string,
    displayName?: string,
): QueueContributor {
    const name = displayName
        ?.replace(/\p{Cc}/gu, " ")
        .trim()
        .slice(0, 128);

    return Object.freeze({ userId, displayName: name || userId });
}
