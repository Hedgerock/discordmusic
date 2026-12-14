import type { PlaybackAccessPort } from "@discordmusic/core/port/playback-access-port.js";
import { queueContributor } from "@discordmusic/core/model/queue-contributor.js";
import type { PlaybackSessionsPort } from "@discordmusic/core/port/playback-sessions-port.js";
import type {
    PauseSessionRequest,
    PauseSessionResult,
    PlaybackAccess,
    ReadSessionResult,
    SessionActor,
    SessionRejection,
    StartSessionRequest,
    StartSessionResult,
    StopSessionRequest,
    StopSessionResult,
} from "@discordmusic/core/model/playback-session.js";

function valid(values: readonly string[]): boolean {
    return values.every(
        (value) =>
            typeof value === "string" &&
            value.trim().length > 0 &&
            value.length <= 128,
    );
}
const unavailable: SessionRejection = {
    status: "rejected",
    code: "DISCORD_UNAVAILABLE",
};

function denied(
    access: PlaybackAccess,
    channel: string | null,
    control: boolean,
): SessionRejection | undefined {
    if (access.status === "rejected") {
        return access;
    }

    if (channel !== null && !access.canView) {
        return { status: "rejected", code: "FORBIDDEN" };
    }

    if (
        control &&
        (!access.canConnect || access.actorVoiceChannelId !== channel)
    ) {
        return { status: "rejected", code: "NOT_IN_VOICE_CHANNEL" };
    }

    return undefined;
}

export class StartPlayback {
    constructor(
        private readonly access: PlaybackAccessPort,
        private readonly sessions: PlaybackSessionsPort,
    ) {}
    async execute(request: StartSessionRequest): Promise<StartSessionResult> {
        if (
            !valid([
                request.actorId,
                request.guildId,
                request.voiceChannelId,
                request.trackReference,
                request.requestId,
            ])
        ) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        const accepted = Object.freeze({ ...request });
        let context: PlaybackAccess;

        try {
            context = await this.access.check(
                accepted.guildId,
                accepted.actorId,
                accepted.voiceChannelId,
                "start",
            );
        } catch {
            return unavailable;
        }

        const rejection = denied(context, accepted.voiceChannelId, true);

        if (rejection) {
            return rejection;
        }

        if (context.status === "available" && !context.botCanPlay) {
            return { status: "rejected", code: "BOT_PERMISSIONS" };
        }

        return this.sessions.start({
            ...accepted,
            addedBy: queueContributor(
                accepted.actorId,
                context.status === "available"
                    ? context.actorDisplayName
                    : undefined,
                context.status === "available"
                    ? context.actorAvatarUrl
                    : undefined,
            ),
        });
    }
}

export class StopPlayback {
    constructor(
        private readonly access: PlaybackAccessPort,
        private readonly sessions: PlaybackSessionsPort,
    ) {}
    async execute(request: StopSessionRequest): Promise<StopSessionResult> {
        if (!valid([request.actorId, request.guildId, request.sessionId])) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        const snapshot = this.sessions.read(request.guildId);

        if (!snapshot) {
            return { status: "rejected", code: "GUILD_UNAVAILABLE" };
        }

        if (snapshot.sessionId !== request.sessionId) {
            return { status: "rejected", code: "STALE_SESSION" };
        }

        try {
            const context = await this.access.check(
                request.guildId,
                request.actorId,
                snapshot.voiceChannelId,
                "stop",
            );
            const rejection = denied(context, snapshot.voiceChannelId, true);

            if (rejection) {
                return rejection;
            }
        } catch {
            return unavailable;
        }

        // The port compares the ID again after the asynchronous access check.
        return this.sessions.stop(request.guildId, request.sessionId);
    }
}

export class ReadPlayback {
    constructor(
        private readonly access: PlaybackAccessPort,
        private readonly sessions: PlaybackSessionsPort,
    ) {}
    async execute(request: SessionActor): Promise<ReadSessionResult> {
        if (!valid([request.actorId, request.guildId])) {
            return { status: "rejected", code: "INVALID_REQUEST" };
        }

        const snapshot = this.sessions.read(request.guildId);

        if (!snapshot) {
            return { status: "rejected", code: "GUILD_UNAVAILABLE" };
        }

        try {
            const context = await this.access.check(
                request.guildId,
                request.actorId,
                snapshot.voiceChannelId,
                "read",
            );
            const rejection = denied(context, snapshot.voiceChannelId, false);

            if (rejection) {
                return rejection;
            }
        } catch {
            return unavailable;
        }

        // Return exactly the snapshot whose channel was authorized, not a newer session.
        return { status: "available", snapshot };
    }
}

export class SetPlaybackPaused {
    constructor(
        private readonly access: PlaybackAccessPort,
        private readonly sessions: PlaybackSessionsPort,
    ) {}
    async execute(request: PauseSessionRequest): Promise<PauseSessionResult> {
        if (
            !valid([request.actorId, request.guildId, request.sessionId]) ||
            typeof request.paused !== "boolean" ||
            !Number.isSafeInteger(request.expectedControlVersion) ||
            request.expectedControlVersion < 0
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

        try {
            const context = await this.access.check(
                request.guildId,
                request.actorId,
                snapshot.voiceChannelId,
                "pause",
            );
            const rejection = denied(context, snapshot.voiceChannelId, true);

            if (rejection) {
                return rejection;
            }
        } catch {
            return unavailable;
        }

        return this.sessions.setPaused({
            ...request,
            currentItemId: request.currentItemId ?? snapshot.currentItemId!,
        });
    }
}
