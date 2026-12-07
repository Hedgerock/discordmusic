import type {
    SessionActor,
    SessionRejection,
} from "@discordmusic/core/model/playback-session.js";

export interface StartPlaylistRequest extends SessionActor {
    readonly voiceChannelId: string;
    readonly requestId: string;
    readonly expectedRuntimeId: string;
    readonly expectedRevision: number;
    readonly batchKey: string;
    readonly trackReferences: readonly string[];
}
export type StartPlaylistResult =
    | {
          readonly status: "accepted";
          readonly requestId: string;
          readonly sessionId: string;
          readonly revision: number;
          readonly itemIds: readonly string[];
      }
    | SessionRejection;
