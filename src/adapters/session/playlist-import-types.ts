import type { YoutubeLibrary } from "@discordmusic/adapters/youtube/preview-library.js";
import type { PlaylistPreview } from "@discordmusic/adapters/catalog/playlist-preview.js";
import type { YoutubeMode } from "@discordmusic/adapters/youtube/source-metadata.js";
import type { ReadPlayback } from "@discordmusic/core/use-case/control-playback.js";
import type { ChangeQueue } from "@discordmusic/core/use-case/change-queue.js";
import type { StartPlaylistPlayback } from "@discordmusic/core/use-case/start-playlist-playback.js";
import type { PlaybackSession } from "@discordmusic/core/model/playback-session.js";

export interface ImportCommands {
    readonly read: Pick<ReadPlayback, "execute">;
    readonly queue: Pick<ChangeQueue, "execute">;
    readonly startPlaylist?: Pick<StartPlaylistPlayback, "execute">;
}
export interface PlaylistImportOptions {
    readonly youtube: YoutubeLibrary;
    readonly commands: (
        signal: AbortSignal,
        assertCurrent: () => void,
    ) => ImportCommands;
    readonly retainQueue?: (guildId: string, sessionId: string) => () => void;
    readonly now?: () => number;
}
export interface PlaylistImportInput {
    readonly requestId: string;
    readonly sessionKey: string;
    readonly actorId: string;
    readonly guildId: string;
    readonly voiceChannelId: string;
    readonly url: string;
    readonly mode: YoutubeMode;
    readonly limit: number;
    readonly expectedRuntimeId: string;
    readonly expectedSessionId: string | null;
    readonly expectedRevision: number;
    readonly origin: Pick<
        PlaybackSession,
        "runtimeId" | "sessionId" | "revision" | "state" | "cleanupComplete"
    >;
}
export type ImportState =
    "checking" | "adding" | "cancelling" | "completed" | "cancelled" | "failed";
export interface PlaylistImportReport {
    readonly id: string;
    readonly requestId: string;
    readonly guildId: string;
    readonly voiceChannelId: string;
    readonly sessionId: string | null;
    readonly state: ImportState;
    readonly checked: number;
    readonly total: number;
    readonly addedPositions: readonly number[];
    readonly excluded: readonly {
        readonly position: number;
        readonly title: string;
        readonly code: string;
    }[];
    readonly preview: PlaylistPreview | null;
    readonly errorCode: string | null;
    readonly updatedAt: number;
}
export class PlaylistImportFailure extends Error {
    constructor(
        readonly code: string,
        readonly status = 409,
    ) {
        super(code);
    }
}
export const activeImport = (state: ImportState) =>
    state === "checking" || state === "adding" || state === "cancelling";
