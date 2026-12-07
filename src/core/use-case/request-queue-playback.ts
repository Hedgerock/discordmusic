import { upcomingQueueLimit } from "@discordmusic/core/model/queue-limits.js";
import type { PlaybackAccessPort } from "@discordmusic/core/port/playback-access-port.js";
import type {
    QueuePlaybackPort,
    QueuePlaybackRequest,
} from "@discordmusic/core/port/queue-playback-port.js";
import type { QueueSnapshot } from "@discordmusic/core/model/playback-queue.js";
import type { SessionRejection } from "@discordmusic/core/model/playback-session.js";

export type QueuePlaybackResult =
    | { readonly status: "finished"; readonly snapshot: QueueSnapshot }
    | SessionRejection
    | { readonly status: "failed"; readonly cause: unknown };
/** Diagnostic full-lifecycle boundary; this is not HTTP command admission. */
export class RequestQueuePlayback {
    constructor(
        private readonly access: PlaybackAccessPort,
        private readonly port: QueuePlaybackPort,
    ) {}
    async execute(request: QueuePlaybackRequest): Promise<QueuePlaybackResult> {
        const values = [
            request.guildId,
            request.actorId,
            request.voiceChannelId,
            ...request.trackReferences,
        ];

        if (
            !request.trackReferences.length ||
            request.trackReferences.length > upcomingQueueLimit + 1 ||
            !values.every(
                (x) =>
                    typeof x === "string" &&
                    x.trim().length > 0 &&
                    x.length <= 128,
            )
        ) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        const accepted = Object.freeze({
            ...request,
            trackReferences: Object.freeze([...request.trackReferences]),
        });

        try {
            const context = await this.access.check(
                accepted.guildId,
                accepted.actorId,
                accepted.voiceChannelId,
                "start",
            );

            if (context.status === "rejected") {
                return context;
            }

            if (!context.canView) {
                return { status: "rejected", code: "FORBIDDEN" };
            }

            if (
                !context.canConnect ||
                context.actorVoiceChannelId !== accepted.voiceChannelId
            ) {
                return { status: "rejected", code: "NOT_IN_VOICE_CHANNEL" };
            }

            if (!context.botCanPlay) {
                return { status: "rejected", code: "BOT_PERMISSIONS" };
            }
        } catch {
            return { status: "rejected", code: "DISCORD_UNAVAILABLE" };
        }

        try {
            return {
                status: "finished",
                snapshot: await this.port.requestQueue(accepted),
            };
        } catch (cause: unknown) {
            return { status: "failed", cause };
        }
    }
}
