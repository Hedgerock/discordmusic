import type {
  PlaybackSession,
  StartSessionRequest,
  StartSessionResult,
  StopSessionResult,
} from '../model/playback-session.js';

export interface PlaybackSessionsPort {
  read(guildId: string): PlaybackSession | undefined;
  start(request: StartSessionRequest): StartSessionResult;
  stop(guildId: string, sessionId: string): StopSessionResult;
}
