import type { QueueContributor } from "@discordmusic/core/model/playback-session.js";

export function queueContributor(
    userId: string,
    displayName?: string,
    avatarUrl?: string,
): QueueContributor {
    const name = displayName
        ?.replace(/\p{Cc}/gu, " ")
        .trim()
        .slice(0, 128);

    const safeAvatar =
        avatarUrl &&
        /^https:\/\/cdn\.discordapp\.com\/avatars\/([0-9]{1,20})\/(?:a_)?[a-f0-9]{32}\.png\?size=64$/.exec(
            avatarUrl,
        )?.[1] === userId;

    return Object.freeze({
        userId,
        displayName: name || userId,
        ...(safeAvatar ? { avatarUrl } : {}),
    });
}
