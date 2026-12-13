import type {
    QueueContributor,
    SessionActor,
    SessionRejection,
    SessionTrack,
} from "@discordmusic/core/model/playback-session.js";

export interface StartPlaylistRequest extends SessionActor {
    readonly addedBy?: QueueContributor;
    readonly voiceChannelId: string;
    readonly requestId: string;
    readonly expectedRuntimeId: string;
    readonly expectedRevision: number;
    readonly batchKey: string;
    readonly trackReferences: readonly string[];
    readonly admittedTracks?: readonly SessionTrack[];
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
