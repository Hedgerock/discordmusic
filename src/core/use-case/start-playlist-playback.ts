import { copyTrackCatalog } from "@discordmusic/core/model/track-catalog.js";
import { queueContributor } from "@discordmusic/core/model/queue-contributor.js";
import { upcomingQueueLimit } from "@discordmusic/core/model/queue-limits.js";
import type {
    StartPlaylistRequest,
    StartPlaylistResult,
} from "@discordmusic/core/model/playlist-start.js";
import type { PlaybackAccessPort } from "@discordmusic/core/port/playback-access-port.js";
import type { PlaylistStartPort } from "@discordmusic/core/port/playlist-start-port.js";

export class StartPlaylistPlayback {
    constructor(
        private readonly access: PlaybackAccessPort,
        private readonly sessions: PlaylistStartPort,
    ) {}
    async execute(request: StartPlaylistRequest): Promise<StartPlaylistResult> {
        if (
            !Array.isArray(request.trackReferences) ||
            !request.trackReferences.length ||
            request.trackReferences.length > upcomingQueueLimit + 1 ||
            !Number.isSafeInteger(request.expectedRevision) ||
            request.expectedRevision < 0 ||
            typeof request.batchKey !== "string" ||
            !/^[a-f0-9]{64}$/.test(request.batchKey) ||
            ![
                request.actorId,
                request.guildId,
                request.voiceChannelId,
                request.requestId,
                request.expectedRuntimeId,
                ...request.trackReferences,
            ].every(
                (value) =>
                    typeof value === "string" &&
                    value.trim().length > 0 &&
                    value.length <= 128,
            )
        ) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        const admittedTracks =
            "admittedTracks" in request && request.admittedTracks !== undefined
                ? copyTrackCatalog(request.admittedTracks)
                : undefined;

        if (
            "admittedTracks" in request &&
            request.admittedTracks !== undefined &&
            !admittedTracks
        ) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        const accepted = Object.freeze({
            ...request,
            ...(admittedTracks ? { admittedTracks } : {}),
            trackReferences: Object.freeze([...request.trackReferences]),
        });

        let contributor;

        try {
            const access = await this.access.check(
                accepted.guildId,
                accepted.actorId,
                accepted.voiceChannelId,
                "start",
            );

            if (access.status === "rejected") {
                return access;
            }

            if (!access.canView) {
                return { status: "rejected", code: "FORBIDDEN" };
            }

            if (
                !access.canConnect ||
                access.actorVoiceChannelId !== accepted.voiceChannelId
            ) {
                return { status: "rejected", code: "NOT_IN_VOICE_CHANNEL" };
            }

            if (!access.botCanPlay) {
                return { status: "rejected", code: "BOT_PERMISSIONS" };
            }

            contributor = queueContributor(
                accepted.actorId,
                access.actorDisplayName,
                access.actorAvatarUrl,
            );
        } catch {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        return this.sessions.startPlaylist({
            ...accepted,
            addedBy: contributor,
        });
    }
}
