import type { PlaybackAccessPort } from "@discordmusic/core/port/playback-access-port.js";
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
            !["add", "remove", "move", "next", "previous"].includes(
                request.action,
            )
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

        const snapshot = this.sessions.read(request.guildId);

        if (!snapshot) {
            return { status: "rejected", code: "GUILD_UNAVAILABLE" };
        }

        if (snapshot.sessionId !== request.sessionId) {
            return { status: "rejected", code: "STALE_SESSION" };
        }

        const accepted = Object.freeze({ ...request });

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
        } catch {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        return this.sessions.mutateQueue(accepted);
    }
}
