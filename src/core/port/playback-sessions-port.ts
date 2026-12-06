import type {
    PauseSessionRequest,
    PauseSessionResult,
    PlaybackSession,
    StartSessionRequest,
    StartSessionResult,
    StopSessionResult,
} from "@discordmusic/core/model/playback-session.js";

export interface PlaybackSessionsPort {
    read(guildId: string): PlaybackSession | undefined;
    start(request: StartSessionRequest): StartSessionResult;
    stop(guildId: string, sessionId: string): StopSessionResult;
    setPaused(request: PauseSessionRequest): PauseSessionResult;
}
