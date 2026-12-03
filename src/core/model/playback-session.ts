export type SessionState =
  'idle' | 'starting' | 'playing' | 'paused' | 'stopping' | 'completed' | 'stopped' | 'failed';
export interface SessionTrack {
  readonly trackReference: string;
  readonly title: string;
  readonly artist: string;
  readonly durationSeconds: number;
  readonly attribution: string;
}
export type SessionErrorCode =
  | 'PAUSE_EXPIRED'
  | 'VOICE_ACCESS_REVOKED'
  | 'SERVER_MUTED'
  | 'SOURCE_UNAVAILABLE'
  | 'PLAYBACK_FAILED'
  | 'DISCORD_UNAVAILABLE'
  | 'CLEANUP_INCOMPLETE';
export interface SessionError {
  readonly code: SessionErrorCode;
  readonly message: string;
}
export interface PlaybackSession {
  readonly runtimeId: string;
  readonly guildId: string;
  readonly revision: number;
  readonly controlVersion: number;
  readonly positionMs: number;
  readonly state: SessionState;
  readonly sessionId: string | null;
  readonly voiceChannelId: string | null;
  readonly track: SessionTrack | null;
  readonly error: SessionError | null;
  readonly cleanupComplete: boolean | null;
}
export interface StartSessionRequest {
  readonly actorId: string;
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
  readonly paused: boolean;
  readonly expectedControlVersion: number;
}
export type PauseSessionResult =
  | { readonly status: 'applied' | 'unchanged'; readonly snapshot: PlaybackSession }
  | SessionRejection;
export type PlaybackPosition = Pick<
  PlaybackSession,
  'runtimeId' | 'guildId' | 'revision' | 'sessionId' | 'positionMs'
>;
export type SessionRejectionCode =
  | 'INVALID_REQUEST'
  | 'GUILD_UNAVAILABLE'
  | 'DISCORD_UNAVAILABLE'
  | 'FORBIDDEN'
  | 'NOT_IN_VOICE_CHANNEL'
  | 'INVALID_CHANNEL'
  | 'BOT_PERMISSIONS'
  | 'TRACK_NOT_ALLOWED'
  | 'PLAYBACK_BUSY'
  | 'STALE_SESSION'
  | 'STALE_CONTROL'
  | 'PLAYBACK_NOT_READY'
  | 'REQUEST_CONFLICT'
  | 'COMMAND_CAPACITY'
  | 'CLEANUP_INCOMPLETE';
export interface SessionRejection {
  readonly status: 'rejected';
  readonly code: SessionRejectionCode;
}
export type StartSessionResult =
  | { readonly status: 'accepted'; readonly requestId: string; readonly sessionId: string }
  | SessionRejection;
export type StopSessionResult =
  | { readonly status: 'accepted' | 'terminal'; readonly snapshot: PlaybackSession }
  | SessionRejection;
export type ReadSessionResult =
  { readonly status: 'available'; readonly snapshot: PlaybackSession } | SessionRejection;
export type PlaybackAccess =
  | {
      readonly status: 'available';
      readonly actorVoiceChannelId: string | null;
      readonly canView: boolean;
      readonly canConnect: boolean;
      readonly botCanPlay: boolean;
    }
  | SessionRejection;
