import type { Readable } from "node:stream";

export interface ResolvedMusicTrack {
    readonly id: string;
    readonly duration: number;
    readonly mediaUrl: URL;
}
export interface MusicSource {
    readonly inputFormat?: "mp3" | "auto";
    resolve(id: string, signal: AbortSignal): Promise<ResolvedMusicTrack>;
    open(
        track: ResolvedMusicTrack,
        signal: AbortSignal,
        onFirstByte?: () => void,
    ): Promise<Readable>;
    finished?(): Promise<void>;
    close?(): Promise<void>;
}
