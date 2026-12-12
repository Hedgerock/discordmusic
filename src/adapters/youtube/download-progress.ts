import { MusicPilotFailure } from "@discordmusic/adapters/music/pilot-control.js";
import { youtubeDownloadFailurePhase } from "@discordmusic/adapters/youtube/download-failure.js";
import type { YoutubeDownloadFailurePhase } from "@discordmusic/adapters/youtube/download-failure.js";

export const youtubeHttpChunkBytes = 256 * 1024;
export const youtubeDownloadBlockBytes = 16 * 1024;
export const youtubeDownloadRetries = 2;
const maximumBytes = 64 * 1024 * 1024;
const marker = "DM-AUDIO ";

export const youtubeProgressTemplate = `${marker}[%(progress.downloaded_bytes)j,%(progress.total_bytes)j,%(progress.status)j]`;

export function youtubeDownloadArguments(
    common: readonly string[],
    url: string,
): string[] {
    if (
        common.filter((argument) => argument === "--retries").length !== 1 ||
        common[common.indexOf("--retries") + 1] !== "0" ||
        common.includes("--quiet") ||
        common.includes("-q")
    ) {
        throw new MusicPilotFailure("track source download policy");
    }

    const audio = [...common];

    audio[audio.indexOf("--retries") + 1] = String(youtubeDownloadRetries);

    return [
        ...audio,
        "--no-playlist",
        "--no-part",
        "--downloader",
        "native",
        "--format",
        "bestaudio[protocol=https]",
        "--max-filesize",
        "64M",
        "--http-chunk-size",
        String(youtubeHttpChunkBytes),
        "--buffer-size",
        String(youtubeDownloadBlockBytes),
        "--no-resize-buffer",
        "--progress",
        "--newline",
        "--progress-delta",
        "0",
        "--color",
        "never",
        "--progress-template",
        youtubeProgressTemplate,
        "--output",
        "-",
        "--",
        url,
    ];
}

/** A single serial Transform waits for credits from the pinned downloader. */
export class YoutubeDownloadProgress {
    private line = "";
    private dropping = false;
    private stderrEnded = false;
    private finished = false;
    private credited = 0;
    private seen = 0;
    private total: number | undefined;
    private failure: Error | undefined;
    private failurePhase: YoutubeDownloadFailurePhase | undefined;
    private pending:
        { resolve: () => void; reject: (cause: Error) => void } | undefined;
    constructor(private readonly onFailure: (cause: Error) => void) {}
    private violate(phase = "track source continuity") {
        if (this.failure) {
            return;
        }

        const cause = new MusicPilotFailure(phase);

        this.abort(cause);
        this.onFailure(cause);
    }
    abort(cause: Error) {
        this.failure ??= cause;
        this.pending?.reject(this.failure);
        this.pending = undefined;
    }
    write(chunk: Buffer) {
        if (this.failure) {
            return;
        }

        for (const character of chunk.toString("utf8")) {
            if (character === "\n") {
                if (!this.dropping) {
                    this.record(this.line.replace(/\r$/, ""));
                }

                this.line = "";
                this.dropping = false;
            } else if (!this.dropping) {
                this.line += character;

                if (this.line.length > 512) {
                    if (this.line.startsWith(marker)) {
                        this.violate();
                    } else {
                        this.inspectMessage(this.line);
                    }

                    this.line = "";
                    this.dropping = true;
                }
            }
        }
    }
    end() {
        if (!this.dropping && this.line) {
            this.record(this.line.replace(/\r$/, ""));
        }

        this.line = "";
        this.stderrEnded = true;

        if (this.pending && this.seen > this.credited) {
            this.violate("track source progress incomplete");
        }
    }
    private record(line: string) {
        if (this.failure) {
            return;
        }

        if (!line.startsWith(marker)) {
            // A retry can reset a short prefix without a smaller byte counter.
            // The pinned downloader emits this before writing replacement data.
            if (line.trim() === "[download] Unable to resume") {
                this.violate();

                return;
            }

            this.inspectMessage(line);

            return;
        }

        let value: unknown;

        try {
            value = JSON.parse(line.slice(marker.length));
        } catch {
            this.violate();

            return;
        }

        if (!Array.isArray(value) || value.length !== 3) {
            this.violate();

            return;
        }

        const [count, reportedTotal, status] = value as unknown[];
        const total =
            reportedTotal === null || reportedTotal === "NA"
                ? undefined
                : reportedTotal;

        if (
            typeof count !== "number" ||
            !Number.isSafeInteger(count) ||
            count < this.credited ||
            count > maximumBytes ||
            count - this.credited > youtubeDownloadBlockBytes ||
            (total !== undefined &&
                (typeof total !== "number" ||
                    !Number.isSafeInteger(total) ||
                    total <= 0 ||
                    total > maximumBytes ||
                    count > total)) ||
            (this.total !== undefined && total !== this.total) ||
            !["downloading", "finished"].includes(status as string) ||
            (this.finished &&
                (status !== "finished" || count !== this.credited)) ||
            (status === "finished" &&
                (count <= 0 || count !== this.credited || total !== count))
        ) {
            this.violate();

            return;
        }

        this.credited = count;
        this.total = total as number | undefined;
        this.finished = status === "finished";

        if (this.pending && this.seen <= this.credited) {
            this.pending.resolve();
            this.pending = undefined;
        }
    }
    async authorize(length: number): Promise<void> {
        if (this.failure) {
            throw this.failure;
        }

        this.seen += length;

        if (
            !Number.isSafeInteger(length) ||
            length <= 0 ||
            this.seen > maximumBytes ||
            this.pending ||
            (this.finished && this.seen > this.credited)
        ) {
            this.violate();

            throw this.failure;
        }

        if (this.seen <= this.credited) {
            return;
        }

        if (this.stderrEnded) {
            this.violate("track source progress incomplete");

            throw this.failure;
        }

        await new Promise<void>((resolve, reject) => {
            this.pending = { resolve, reject };
        });
    }
    private inspectMessage(line: string) {
        this.failurePhase = youtubeDownloadFailurePhase(
            line,
            this.failurePhase,
        );
    }
    extractionFailure(code: number | null): MusicPilotFailure {
        return new MusicPilotFailure(
            code === null
                ? "track YouTube process interrupted"
                : (this.failurePhase ?? "track YouTube extraction"),
        );
    }
    assertComplete() {
        if (this.failure) {
            throw this.failure;
        }

        if (
            !this.stderrEnded ||
            !this.finished ||
            this.credited !== this.seen ||
            this.total !== this.seen
        ) {
            throw new MusicPilotFailure("track source progress incomplete");
        }
    }
}
