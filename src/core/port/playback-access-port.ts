import type { PlaybackAccess } from "@discordmusic/core/model/playback-session.js";

export interface PlaybackAccessPort {
    check(
        guildId: string,
        actorId: string,
        voiceChannelId: string | null,
        action: "start" | "stop" | "read" | "pause",
    ): Promise<PlaybackAccess>;
}
