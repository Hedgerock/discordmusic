import { copyTrackCatalog } from "@discordmusic/core/model/track-catalog.js";
import { queueContributor } from "@discordmusic/core/model/queue-contributor.js";
import type { PlaybackAccessPort } from "@discordmusic/core/port/playback-access-port.js";
import { upcomingQueueLimit } from "@discordmusic/core/model/queue-limits.js";
import type {
    QueueCommandRequest,
    QueueCommandResult,
    QueueCommandsPort,
} from "@discordmusic/core/port/queue-commands-port.js";

export class ChangeQueue {
    constructor(
        private readonly access: PlaybackAccessPort,
        private readonly sessions: QueueCommandsPort,
    ) {}
    async execute(request: QueueCommandRequest): Promise<QueueCommandResult> {
        if (
            ![
                "add",
                "addMany",
                "remove",
                "move",
                "next",
                "previous",
                "activate",
            ].includes(request.action)
        ) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        if (
            ![
                request.actorId,
                request.guildId,
                request.sessionId,
                request.requestId,
            ].every(
                (x) =>
                    typeof x === "string" &&
                    x.trim().length > 0 &&
                    x.length <= 128,
            ) ||
            !Number.isSafeInteger(request.expectedQueueVersion) ||
            request.expectedQueueVersion < 0
        ) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        if (
            request.action === "addMany" &&
            (!Array.isArray(request.trackReferences) ||
                !request.trackReferences.length ||
                request.trackReferences.length > upcomingQueueLimit ||
                request.trackReferences.some(
                    (value) =>
                        typeof value !== "string" ||
                        !value.trim() ||
                        value.length > 128,
                ) ||
                typeof request.batchKey !== "string" ||
                !/^[a-f0-9]{64}$/.test(request.batchKey))
        ) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        const snapshot = this.sessions.read(request.guildId);

        if (!snapshot) {
            return { status: "rejected", code: "GUILD_UNAVAILABLE" };
        }

        if (snapshot.sessionId !== request.sessionId) {
            return { status: "rejected", code: "STALE_SESSION" };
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

        const accepted = Object.freeze(
            request.action === "addMany"
                ? {
                      ...request,
                      ...(admittedTracks ? { admittedTracks } : {}),
                      trackReferences: Object.freeze([
                          ...request.trackReferences,
                      ]),
                  }
                : { ...request },
        );

        let contributor;

        try {
            const context = await this.access.check(
                request.guildId,
                request.actorId,
                snapshot.voiceChannelId,
                "pause",
            );

            if (context.status === "rejected") {
                return context;
            }

            if (!context.canView) {
                return { status: "rejected", code: "FORBIDDEN" };
            }

            if (
                !context.canConnect ||
                context.actorVoiceChannelId !== snapshot.voiceChannelId
            ) {
                return { status: "rejected", code: "NOT_IN_VOICE_CHANNEL" };
            }

            contributor = queueContributor(
                accepted.actorId,
                context.actorDisplayName,
                context.actorAvatarUrl,
            );
        } catch {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        return this.sessions.mutateQueue({ ...accepted, addedBy: contributor });
    }
}
