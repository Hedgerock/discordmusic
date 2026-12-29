export type SessionState =
    | "idle"
    | "starting"
    | "playing"
    | "paused"
    | "transitioning"
    | "waiting"
    | "stopping"
    | "completed"
    | "stopped"
    | "failed";
export function acceptsQueueItems(state: SessionState): boolean {
    return [
        "starting",
        "transitioning",
        "playing",
        "paused",
        "waiting",
    ].includes(state);
}

export interface SessionTrack {
    readonly trackReference: string;
    readonly title: string;
    readonly artist: string;
    readonly durationSeconds: number;
    readonly attribution: string;
    readonly sourceChannelId?: string;
    readonly viewCount?: number;
    readonly likeCount?: number;
}
export type SessionErrorCode =
    | "TEXT_ACCESS_REVOKED"
    | "PAUSE_EXPIRED"
    | "VOICE_ACCESS_REVOKED"
    | "SERVER_MUTED"
    | "SOURCE_UNAVAILABLE"
    | "SOURCE_AUTH_REQUIRED"
    | "NO_PLAYABLE_TRACKS"
    | "PLAYBACK_FAILED"
    | "DISCORD_UNAVAILABLE"
    | "CLEANUP_INCOMPLETE";
export interface SessionError {
    readonly code: SessionErrorCode;
    readonly message: string;
}
export interface QueueContributor {
    readonly userId: string;
    readonly displayName: string;
    readonly avatarUrl?: string;
}
export interface QueueItem {
    readonly itemId: string;
    readonly trackReference: string;
    readonly addedBy?: QueueContributor;
}
export interface QueueHistory extends QueueItem {
    readonly outcome: "completed" | "skipped" | "unavailable";
    readonly positionMs: number;
}
export interface PlaybackSession {
    readonly runtimeId: string;
    readonly guildId: string;
    readonly revision: number;
    readonly controlVersion: number;
    readonly currentItemId: string | null;
    readonly currentAddedBy?: QueueContributor | undefined;
    readonly queueVersion: number;
    readonly pauseRequested: boolean;
    readonly upcoming: readonly QueueItem[];
    readonly history: readonly QueueHistory[];
    readonly tracks: readonly SessionTrack[];
    readonly positionMs: number;
    readonly state: SessionState;
    readonly waitingUntil?: number | undefined;
    readonly sessionId: string | null;
    readonly voiceChannelId: string | null;
    readonly track: SessionTrack | null;
    readonly error: SessionError | null;
    readonly cleanupComplete: boolean | null;
}
export interface StartSessionRequest {
    readonly actorId: string;
    readonly addedBy?: QueueContributor;
    readonly guildId: string;
    readonly voiceChannelId: string;
    readonly trackReference: string;
    readonly requestId: string;
}
export interface SessionActor {
    readonly actorId: string;
    readonly guildId: string;
}
export interface StopSessionRequest extends SessionActor {
    readonly sessionId: string;
}
export interface PauseSessionRequest extends StopSessionRequest {
    readonly currentItemId?: string;
    readonly paused: boolean;
    readonly expectedControlVersion: number;
}
export type PauseSessionResult =
    | {
          readonly status: "applied" | "unchanged";
          readonly snapshot: PlaybackSession;
      }
    | SessionRejection;
export type PlaybackPosition = Pick<
    PlaybackSession,
    | "runtimeId"
    | "guildId"
    | "revision"
    | "sessionId"
    | "currentItemId"
    | "positionMs"
>;
export type SessionRejectionCode =
    | "STALE_QUEUE"
    | "STALE_ITEM"
    | "QUEUE_FULL"
    | "NO_NEXT_TRACK"
    | "NO_PREVIOUS_TRACK"
    | "INVALID_REQUEST"
    | "GUILD_UNAVAILABLE"
    | "DISCORD_UNAVAILABLE"
    | "FORBIDDEN"
    | "NOT_IN_VOICE_CHANNEL"
    | "INVALID_CHANNEL"
    | "BOT_PERMISSIONS"
    | "TRACK_NOT_ALLOWED"
    | "PLAYBACK_BUSY"
    | "STALE_SESSION"
    | "STALE_CONTROL"
    | "PLAYBACK_NOT_READY"
    | "REQUEST_CONFLICT"
    | "COMMAND_CAPACITY"
    | "CLEANUP_INCOMPLETE";
export interface SessionRejection {
    readonly status: "rejected";
    readonly code: SessionRejectionCode;
}
export type StartSessionResult =
    | {
          readonly status: "accepted";
          readonly requestId: string;
          readonly sessionId: string;
      }
    | SessionRejection;
export type StopSessionResult =
    | {
          readonly status: "accepted" | "terminal";
          readonly snapshot: PlaybackSession;
      }
    | SessionRejection;
export type ReadSessionResult =
    | { readonly status: "available"; readonly snapshot: PlaybackSession }
    | SessionRejection;
export type PlaybackAccess =
    | {
          readonly status: "available";
          readonly actorVoiceChannelId: string | null;
          readonly canView: boolean;
          readonly canConnect: boolean;
          readonly botCanPlay: boolean;
          readonly actorDisplayName?: string;
          readonly actorAvatarUrl?: string;
      }
    | SessionRejection;
