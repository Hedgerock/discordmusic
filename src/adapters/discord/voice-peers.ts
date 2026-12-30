import type { VoiceState } from "discord.js";

import { isDiscordId } from "@discordmusic/adapters/discord/discord-id.js";
import type { VoicePeers } from "@discordmusic/core/model/user-directory.js";

const names = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });
const limit = 3;

// Keep only the first names. Discord's cache may include other rooms or
// incomplete members, and its iteration order changes as people reconnect.
export function voicePeers(
    states: Iterable<VoiceState>,
    actorId: string,
    channelId: string,
): VoicePeers {
    const first: { id: string; displayName: string; avatar: string | null }[] =
        [];
    let total = 0;

    for (const state of states) {
        if (state.channelId !== channelId || state.id === actorId) {
            continue;
        }

        const member = state.member;
        const displayName = member?.displayName.trim();

        if (
            !member ||
            member.user.bot ||
            !displayName ||
            !isDiscordId(state.id)
        ) {
            continue;
        }

        total++;
        const index = first.findIndex((other) => {
            const order = names.compare(displayName, other.displayName);

            return order < 0 || (order === 0 && state.id < other.id);
        });

        if (index !== -1 || first.length < limit) {
            first.splice(index === -1 ? first.length : index, 0, {
                displayName,
                id: state.id,
                avatar: member.user.avatar,
            });
            first.length = Math.min(first.length, limit);
        }
    }

    return {
        total,
        preview: first.map(({ id, displayName, avatar }) => ({
            displayName,
            ...(avatar && /^(?:a_)?[a-f0-9]{32}$/.test(avatar)
                ? {
                      avatarUrl: `https://cdn.discordapp.com/avatars/${id}/${avatar}.png?size=64`,
                  }
                : {}),
        })),
    };
}
