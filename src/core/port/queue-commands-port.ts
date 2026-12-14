import type {
    PlaybackSession,
    QueueContributor,
    SessionActor,
    SessionRejection,
    SessionTrack,
} from "@discordmusic/core/model/playback-session.js";

export type QueueAction =
    | { readonly action: "add"; readonly trackReference: string }
    | {
          readonly action: "addMany";
          readonly trackReferences: readonly string[];
          readonly batchKey: string;
          readonly admittedTracks?: readonly SessionTrack[];
      }
    | { readonly action: "remove"; readonly itemId: string }
    | {
          readonly action: "move";
          readonly itemId: string;
          readonly beforeItemId: string | null;
      }
    | {
          readonly action: "activate";
          readonly itemId: string;
          readonly currentItemId: string;
          readonly expectedControlVersion: number;
      }
    | {
          readonly action: "next" | "previous";
          readonly currentItemId: string;
          readonly expectedControlVersion: number;
      };
export type QueueCommandRequest = SessionActor &
    QueueAction & {
        readonly sessionId: string;
        readonly addedBy?: QueueContributor;
        readonly requestId: string;
        readonly expectedQueueVersion: number;
    };
export interface QueueReceipt {
    readonly requestId: string;
    readonly sessionId: string;
    readonly revision: number;
    readonly itemId?: string;
    readonly itemIds?: readonly string[];
}
export type QueueCommandResult =
    | { readonly status: "applied"; readonly receipt: QueueReceipt }
    | SessionRejection;
export interface QueueCommandsPort {
    read(guildId: string): PlaybackSession | undefined;
    mutateQueue(request: QueueCommandRequest): QueueCommandResult;
}
