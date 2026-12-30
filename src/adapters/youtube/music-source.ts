import { Transform } from "node:stream";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { youtubeMetadataFields } from "@discordmusic/adapters/youtube/metadata-diagnostics.js";
import { PendingCleanup } from "@discordmusic/adapters/music/cleanup-confirmation.js";
import { diagnosticOutcome } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import type {
    DiagnosticFields,
    DiagnosticTrace,
} from "@discordmusic/adapters/diagnostics/diagnostic-log.js";

import {
    youtubeDownloadArguments,
    YoutubeDownloadProgress,
} from "@discordmusic/adapters/youtube/download-progress.js";

import type { SessionTrack } from "@discordmusic/core/model/playback-session.js";
import type {
    MusicSource,
    ResolvedMusicTrack,
} from "@discordmusic/adapters/audio/music-source.js";
import {
    bounded,
    MusicPilotFailure,
} from "@discordmusic/adapters/music/pilot-control.js";
import {
    normalizeYoutubeProbe,
    parseYoutubeProbeLink,
    YoutubeCleanupPending,
    YoutubeProbeFailure,
} from "@discordmusic/adapters/youtube/probe-input.js";
import {
    startYoutubeProcess,
    stopYoutubeProcess,
} from "@discordmusic/adapters/youtube/probe-process.js";
import {
    youtubeDetails,
    type YoutubeDetails,
    YoutubeExtractor,
    youtubeReferencePattern,
} from "@discordmusic/adapters/youtube/source-metadata.js";

type ResolvedYoutubeTrack = ResolvedMusicTrack & {
    readonly details: YoutubeDetails;
};

export class YoutubeMusicSource implements MusicSource {
    readonly inputFormat = "auto";
    private readonly lifetime = new AbortController();
    private resolving: Promise<ResolvedYoutubeTrack> | undefined;
    private verified = false;
    private metadataCleanupFailure: YoutubeProbeFailure | undefined;
    private process: ReturnType<typeof startYoutubeProcess> | undefined;
    private stream: Transform | undefined;
    private piping: Promise<void> | undefined;
    private completion: Promise<void> | undefined;
    private failure: Error | undefined;
    private progress: YoutubeDownloadProgress | undefined;
    private closing: Promise<void> | undefined;
    private unlink = () => {};
    private idle: ReturnType<typeof setTimeout> | undefined;
    private deadline: ReturnType<typeof setTimeout> | undefined;
    constructor(
        private readonly extractor: YoutubeExtractor,
        private readonly track: SessionTrack,
        private readonly trace?: DiagnosticTrace,
        private readonly reservePlaybackCapacity = false,
    ) {}
    resolve(id: string, parent: AbortSignal): Promise<ResolvedYoutubeTrack> {
        if (this.resolving || this.closing) {
            return Promise.reject(new MusicPilotFailure("track source state"));
        }

        const signal = AbortSignal.any([parent, this.lifetime.signal]);

        this.resolving = (async () => {
            let details: DiagnosticFields = {
                videoId: id,
                expectedDurationMs: this.track.durationSeconds * 1000,
            };
            let reason: DiagnosticFields["metadataReason"] =
                "IDENTITY_MISMATCH";

            try {
                if (
                    !youtubeReferencePattern.test(this.track.trackReference) ||
                    id !== this.track.trackReference.split(":")[1]
                ) {
                    throw new Error("Invalid source identity.");
                }

                const link = parseYoutubeProbeLink(
                    `https://www.youtube.com/watch?v=${id}`,
                    "track",
                );

                reason = "EXTRACTOR_FAILURE";
                const value = await (this.reservePlaybackCapacity
                    ? this.extractor.metadata(link.url, signal, false, 2)
                    : this.extractor.metadata(link.url, signal));

                details = youtubeMetadataFields(
                    value,
                    id,
                    this.track.durationSeconds,
                );

                if (
                    details.metadataIdMatches &&
                    details.metadataAvailability === "needs_auth"
                ) {
                    reason = "AUTH_REQUIRED";

                    throw new MusicPilotFailure(
                        "track YouTube authentication required",
                    );
                }

                if (
                    details.metadataIdMatches &&
                    ["private", "premium_only", "subscriber_only"].includes(
                        details.metadataAvailability ?? "unknown",
                    )
                ) {
                    reason = "UNAVAILABLE";

                    throw new MusicPilotFailure("track YouTube unavailable");
                }

                reason = details.metadataIdMatches
                    ? "UNAVAILABLE"
                    : "IDENTITY_MISMATCH";
                const current = normalizeYoutubeProbe(value, link)[0]!;

                reason = "DURATION_MISMATCH";

                if (
                    !current.available ||
                    Math.abs(
                        current.durationSeconds! - this.track.durationSeconds,
                    ) > 2
                ) {
                    throw new Error("Source changed.");
                }

                signal.throwIfAborted();
                this.verified = true;
                this.trace?.emit("source.metadata", {
                    ...details,
                    metadataReason: "VERIFIED",
                    outcome: "ok",
                });

                return {
                    id,
                    duration: this.track.durationSeconds,
                    mediaUrl: new URL(link.url),
                    details: youtubeDetails(value),
                };
            } catch (cause: unknown) {
                const unavailable =
                    cause instanceof YoutubeProbeFailure &&
                    cause.code === "SOURCE_VIDEO_UNAVAILABLE";

                if (unavailable) {
                    reason = "UNAVAILABLE";
                }

                const ageRestricted =
                    cause instanceof YoutubeProbeFailure &&
                    cause.code === "YOUTUBE_AGE_RESTRICTED";

                if (ageRestricted) {
                    reason = "AUTH_REQUIRED";
                }

                this.trace?.emit("source.metadata", {
                    ...details,
                    metadataReason: reason,
                    outcome: diagnosticOutcome(cause, signal),
                    ...(cause instanceof YoutubeProbeFailure
                        ? { errorCode: cause.code }
                        : {}),
                });
                this.metadataCleanupFailure =
                    cause instanceof YoutubeProbeFailure &&
                    cause.code === "SOURCE_CLEANUP_FAILED"
                        ? cause
                        : undefined;
                signal.throwIfAborted();

                if (
                    cause instanceof MusicPilotFailure &&
                    [
                        "track YouTube authentication required",
                        "track YouTube unavailable",
                    ].includes(cause.phase)
                ) {
                    throw cause;
                }

                throw new MusicPilotFailure(
                    ageRestricted
                        ? "track YouTube authentication required"
                        : unavailable
                          ? "track YouTube unavailable"
                          : "track YouTube metadata",
                    { cause },
                );
            }
        })();

        return this.resolving;
    }

    async open(
        track: ResolvedMusicTrack,
        parent: AbortSignal,
        onFirstByte?: () => void,
    ): Promise<Readable> {
        const signal = AbortSignal.any([parent, this.lifetime.signal]);

        signal.throwIfAborted();

        if (
            this.process ||
            this.closing ||
            !this.verified ||
            track.id !== this.track.trackReference.split(":")[1] ||
            track.duration !== this.track.durationSeconds
        ) {
            throw new MusicPilotFailure("track source state");
        }

        const release = this.extractor.claim();
        let process: ReturnType<typeof startYoutubeProcess>;

        try {
            process = startYoutubeProcess(
                this.extractor.command,
                youtubeDownloadArguments(
                    this.extractor.args,
                    `https://www.youtube.com/watch?v=${track.id}`,
                ),
            );
        } catch (cause: unknown) {
            release();

            throw new MusicPilotFailure("track source spawn", { cause });
        }

        this.process = process;
        process.child.stdin.end();
        let bytes = 0;
        let first: () => void = () => {};
        const firstByte = new Promise<void>((resolve) => {
            first = resolve;
        });
        const fail = (cause: Error) => {
            this.failure ??= cause;
            this.stream?.destroy(this.failure);
            void this.close().catch(() => {});
        };
        const failure = (phase: string) => fail(new MusicPilotFailure(phase));
        const progress = new YoutubeDownloadProgress(fail);

        this.progress = progress;
        const watch = () => {
            clearTimeout(this.idle);

            if (
                process.child.stdout.readableEnded ||
                this.stream?.destroyed ||
                this.stream?.readableEnded
            ) {
                return;
            }

            this.idle = setTimeout(() => {
                // A paused consumer may hold fewer bytes than the buffer limit.
                if (
                    this.stream &&
                    (this.stream.isPaused() ||
                        this.stream.readableLength >=
                            this.stream.readableHighWaterMark ||
                        this.stream.writableNeedDrain)
                ) {
                    watch();
                } else {
                    failure("audio open YouTube idle");
                }
            }, 30_000);
        };
        const output = new Transform({
            highWaterMark: 64 * 1024,
            transform: (chunk: Buffer, _encoding, callback) => {
                bytes += chunk.length;

                if (bytes > 64 * 1024 * 1024) {
                    callback(new MusicPilotFailure("track source byte limit"));

                    return;
                }

                void progress.authorize(chunk.length).then(
                    () => {
                        if (bytes === chunk.length) {
                            try {
                                onFirstByte?.();
                            } catch {
                                /* Diagnostic observers do not own audio. */
                            }

                            first();
                        }

                        watch();
                        callback(null, chunk);
                    },
                    (cause: unknown) =>
                        callback(
                            cause instanceof Error
                                ? cause
                                : new MusicPilotFailure(
                                      "track source continuity",
                                  ),
                        ),
                );
            },
        });

        this.stream = output;
        const inputEnded = () => clearTimeout(this.idle);

        process.child.stdout.once("end", inputEnded);
        output.on("resume", watch);
        output.on("error", () => {});
        output.once("close", () => {
            if (!output.readableEnded) {
                void this.close().catch(() => {});
            }
        });
        this.deadline = setTimeout(
            () => failure("track source deadline"),
            (track.duration + 660) * 1000,
        );
        const abort = () => {
            void this.close().catch(() => {});
        };

        signal.addEventListener("abort", abort, { once: true });
        const progressData = (chunk: Buffer) => progress.write(chunk);
        const progressEnd = () => progress.end();

        process.child.stderr.on("data", progressData);
        process.child.stderr.once("end", progressEnd);
        this.unlink = () => {
            signal.removeEventListener("abort", abort);
            process.child.stdout.off("end", inputEnded);
            output.off("resume", watch);
            process.child.stderr.off("data", progressData);
            process.child.stderr.off("end", progressEnd);
        };
        this.piping = pipeline(process.child.stdout, output);
        const exited = process.closed.then(
            (code) => {
                release();

                if (code !== 0) {
                    throw progress.extractionFailure(code);
                }

                if (bytes === 0) {
                    throw new MusicPilotFailure(
                        "audio open empty YouTube source",
                    );
                }
            },
            (cause: unknown) => {
                release();

                throw new MusicPilotFailure("track source process", { cause });
            },
        );

        this.completion = Promise.all([this.piping, exited]).then(() => {
            progress.assertComplete();
            clearTimeout(this.idle);
            clearTimeout(this.deadline);
        });
        void this.completion.catch((cause: unknown) => {
            this.failure ??=
                cause instanceof Error
                    ? cause
                    : new MusicPilotFailure("track source stream");
            output.destroy(this.failure);
            void this.close().catch(() => {});
        });

        try {
            await bounded(
                Promise.race([
                    firstByte,
                    this.completion.then(() => {
                        throw new MusicPilotFailure(
                            "audio open empty YouTube source",
                        );
                    }),
                ]),
                20_000,
                "audio open YouTube first byte",
                signal,
            );
            signal.throwIfAborted();

            return output;
        } catch (cause: unknown) {
            await this.close();

            throw cause;
        }
    }
    async finished(): Promise<void> {
        await this.completion;
    }
    close(): Promise<void> {
        this.closing ??= (async () => {
            this.unlink();
            this.lifetime.abort(
                this.failure ?? new MusicPilotFailure("track source closed"),
            );
            this.progress?.abort(
                this.failure ?? new MusicPilotFailure("track source closed"),
            );
            clearTimeout(this.idle);
            clearTimeout(this.deadline);
            this.stream?.destroy();
            this.process?.child.stdin.destroy();
            this.process?.child.stdout.destroy();

            if (this.process) {
                try {
                    await stopYoutubeProcess(
                        this.process.child,
                        this.process.closed,
                    );
                } catch (cause: unknown) {
                    if (cause instanceof YoutubeCleanupPending) {
                        throw new PendingCleanup(
                            "track source cleanup (timeout)",
                            cause.closed.then(() => this.finishClose()),
                        );
                    }

                    throw cause;
                }
            }

            await this.finishClose();
        })();

        return this.closing;
    }
    private async finishClose() {
        await this.resolving?.catch(() => {});
        await this.piping?.catch(() => {});
        await this.completion?.catch(() => {});

        if (this.metadataCleanupFailure instanceof YoutubeCleanupPending) {
            throw new PendingCleanup(
                "track source metadata cleanup",
                this.metadataCleanupFailure.closed,
            );
        }

        if (this.metadataCleanupFailure) {
            throw new MusicPilotFailure("track source metadata cleanup");
        }
    }
}
