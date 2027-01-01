import { Worker } from "node:worker_threads";

import {
    featureLimits,
    validFeatures,
} from "@discordmusic/adapters/audio/audio-features.js";
import type {
    AnalysisReason,
    FeatureReading,
} from "@discordmusic/adapters/audio/audio-features.js";
import { FeatureTimeline } from "@discordmusic/adapters/audio/feature-timeline.js";

export interface AnalysisWorker {
    on(event: string, listener: (value: unknown) => void): unknown;
    postMessage(value: unknown, transferList?: readonly ArrayBuffer[]): void;
    terminate(): Promise<number>;
    unref(): void;
}
export interface PcmObserver {
    push(chunk: Uint8Array): void;
    end(): void;
    fail(): void;
}
export type AnalysisLease = Pick<
    AnalysisHandle,
    "push" | "end" | "fail" | "read" | "close"
>;
export interface AnalysisPool {
    open(itemId: string, durationMs: number): AnalysisLease;
    close(): Promise<boolean>;
}
type Block = { sequence: number; samples: Float32Array };

/** A bounded optional subsystem; audio resources do not await its computation. */
export class AudioAnalysis implements AnalysisPool {
    private readonly active = new Set<AnalysisHandle>();
    private closing = false;
    constructor(
        private readonly options: {
            createWorker?: () => AnalysisWorker;
            workerUrl?: URL;
        } = {},
    ) {}
    get activeCount(): number {
        return this.active.size;
    }
    open(itemId: string, durationMs: number): AnalysisHandle {
        const reason: AnalysisReason | null = this.closing
            ? "ANALYSIS_FAILED"
            : !Number.isSafeInteger(durationMs) ||
                durationMs <= 0 ||
                durationMs > 600000
              ? "ANALYSIS_LIMIT"
              : this.active.size >= featureLimits.workers
                ? "ANALYSIS_CAPACITY"
                : null;
        const handle = new AnalysisHandle(itemId, durationMs, reason, () =>
            this.active.delete(handle),
        );

        if (!reason) {
            this.active.add(handle);
            handle.start(
                this.options.createWorker ??
                    (() => {
                        const native = new Worker(
                            this.options.workerUrl ??
                                new URL("./feature-worker.js", import.meta.url),
                            {
                                env: {},
                                execArgv: [],
                                resourceLimits: {
                                    maxOldGenerationSizeMb: 32,
                                    maxYoungGenerationSizeMb: 8,
                                    stackSizeMb: 2,
                                },
                            },
                        );

                        return native;
                    }),
            );
        }

        return handle;
    }
    async close(): Promise<boolean> {
        this.closing = true;

        return (
            await Promise.all([...this.active].map((handle) => handle.close()))
        ).every(Boolean);
    }
}

export class AnalysisHandle implements PcmObserver {
    private worker: AnalysisWorker | undefined;
    private timeline: FeatureTimeline | undefined;
    private partial: Buffer | undefined;
    private used = 0;
    private waiting: Block[] = [];
    private current: Block | undefined;
    private workerReady = false;
    private started = false;
    private inputEnded = false;
    private retiring = false;
    private exited = true;
    private closed = false;
    private blocks = 0;
    private dropped = 0;
    private frames = 0;
    private rawBytes = 0;
    private peakQueuedBlocks = 0;
    private failure: AnalysisReason | null;
    private deadline: ReturnType<typeof setTimeout> | undefined;
    private closeResult: Promise<boolean> | undefined;
    private resolveReady!: (value: boolean) => void;
    private resolveFinished!: () => void;
    private resolveExited!: () => void;
    readonly ready = new Promise<boolean>((resolve) => {
        this.resolveReady = resolve;
    });
    readonly finished = new Promise<void>((resolve) => {
        this.resolveFinished = resolve;
    });
    private readonly exitConfirmed = new Promise<void>((resolve) => {
        this.resolveExited = resolve;
    });
    constructor(
        readonly itemId: string,
        private readonly durationMs: number,
        reason: AnalysisReason | null,
        private readonly releaseSlot: () => void,
    ) {
        this.failure = reason;

        if (reason) {
            this.resolveReady(false);
            this.resolveFinished();
            this.resolveExited();
        } else {
            this.timeline = new FeatureTimeline();
            this.partial = Buffer.alloc(featureLimits.blockBytes);
        }
    }
    start(factory: () => AnalysisWorker): void {
        if (this.started || this.closed || this.failure) {
            return;
        }

        this.started = true;

        try {
            this.worker = factory();
            this.exited = false;
            this.worker.on("error", () => this.disable("ANALYSIS_FAILED"));
            this.worker.on("exit", () => {
                this.confirmExit();

                if (!this.retiring && !this.closed && !this.failure) {
                    this.disable("ANALYSIS_FAILED");
                }
            });
            this.worker.on("message", (value) => this.message(value));
            this.worker.unref();
            this.deadline = setTimeout(
                () => this.disable("ANALYSIS_FAILED"),
                featureLimits.startupMs,
            );
        } catch {
            this.disable("ANALYSIS_FAILED");
        }
    }
    private confirmExit() {
        this.exited = true;
        this.resolveExited();

        if (this.closed || this.failure) {
            this.releaseSlot();
        }
    }
    private retire() {
        if (this.retiring) {
            return;
        }

        this.retiring = true;
        clearTimeout(this.deadline);
        this.resolveReady(false);

        if (!this.worker || this.exited) {
            this.confirmExit();

            return;
        }

        try {
            void this.worker.terminate().then(
                () => this.confirmExit(),
                () => {},
            );
        } catch {
            /* Unconfirmed cleanup retains the slot. */
        }
    }
    private disable(reason: AnalysisReason) {
        if (this.closed || this.failure) {
            return;
        }

        this.failure = reason;
        clearTimeout(this.deadline);
        this.waiting = [];
        this.current = undefined;
        this.partial = undefined;
        this.used = 0;
        this.timeline = undefined;
        this.resolveReady(false);
        this.resolveFinished();
        this.retire();
    }
    fail(): void {
        this.disable("ANALYSIS_FAILED");
    }
    push(chunk: Uint8Array): void {
        if (this.closed) {
            return;
        }

        this.rawBytes += chunk.byteLength;

        if (this.failure || this.inputEnded) {
            return;
        }

        let at = 0;

        while (at < chunk.byteLength && !this.failure) {
            const amount = Math.min(
                featureLimits.blockBytes - this.used,
                chunk.byteLength - at,
            );

            this.partial!.set(chunk.subarray(at, at + amount), this.used);
            this.used += amount;
            at += amount;

            if (this.used !== featureLimits.blockBytes) {
                continue;
            }

            this.used = 0;
            this.blocks++;

            if (this.blocks > featureLimits.frames) {
                this.disable("ANALYSIS_LIMIT");

                return;
            }

            // Validate even a discarded block, without running FFT in the audio thread.
            for (let i = 0; i < featureLimits.blockBytes; i += 4) {
                if (!Number.isFinite(this.partial!.readFloatLE(i))) {
                    this.fail();

                    return;
                }
            }

            if (
                this.waiting.length + Number(Boolean(this.current)) >=
                featureLimits.queueBlocks
            ) {
                this.dropped++;
                continue;
            }

            const samples = new Float32Array(featureLimits.samples);

            for (let i = 0; i < samples.length; i++) {
                samples[i] = this.partial!.readFloatLE(i * 4);
            }

            this.waiting.push({ sequence: this.blocks, samples });
            this.peakQueuedBlocks = Math.max(
                this.peakQueuedBlocks,
                this.waiting.length + Number(Boolean(this.current)),
            );
            this.dispatch();
        }
    }
    end(): void {
        if (this.closed || this.failure || this.inputEnded) {
            return;
        }

        if (this.used % 4 !== 0) {
            this.fail();

            return;
        }

        for (let i = 0; i < this.used; i += 4) {
            if (!Number.isFinite(this.partial!.readFloatLE(i))) {
                this.fail();

                return;
            }
        }

        this.inputEnded = true;
        this.used = 0;
        this.partial = undefined;
        this.finishIfDrained();
    }
    private dispatch() {
        if (!this.workerReady || this.current || this.failure || this.closed) {
            return;
        }

        this.current = this.waiting.shift();

        if (!this.current) {
            this.finishIfDrained();

            return;
        }

        try {
            this.deadline = setTimeout(
                () => this.disable("ANALYSIS_FAILED"),
                featureLimits.jobMs,
            );
            this.worker!.postMessage(
                {
                    kind: "analyze",
                    sequence: this.current.sequence,
                    samples: this.current.samples.buffer,
                },
                [this.current.samples.buffer as ArrayBuffer],
            );
        } catch {
            this.fail();
        }
    }
    private message(value: unknown) {
        if (this.closed || this.failure) {
            return;
        }

        if (!value || typeof value !== "object") {
            this.fail();

            return;
        }

        const input = value as Record<string, unknown>;

        if (input.kind === "ready" && !this.workerReady) {
            clearTimeout(this.deadline);
            this.workerReady = true;
            this.resolveReady(true);
            this.dispatch();

            return;
        }

        if (
            input.kind !== "frame" ||
            !this.current ||
            input.sequence !== this.current.sequence ||
            !validFeatures(input)
        ) {
            this.fail();

            return;
        }

        clearTimeout(this.deadline);

        try {
            this.timeline!.append(this.current.sequence, input);
            this.frames++;
        } catch {
            this.fail();

            return;
        }

        this.current = undefined;
        this.dispatch();
        this.finishIfDrained();
    }
    private finishIfDrained() {
        if (this.inputEnded && !this.current && !this.waiting.length) {
            this.resolveFinished();
            this.retire();
        }
    }
    read(positionMs: number): FeatureReading {
        const frame =
            !this.closed && !this.failure && positionMs <= this.durationMs
                ? (this.timeline?.select(positionMs) ?? null)
                : null;

        if (frame) {
            return {
                itemId: this.itemId,
                status: "ready",
                reason: null,
                frame,
            };
        }

        const warming =
            !this.closed &&
            !this.failure &&
            ((!this.frames && !this.inputEnded) ||
                (positionMs >= 0 && positionMs < 100));

        return {
            itemId: this.itemId,
            status: warming ? "warming" : "unavailable",
            reason: this.closed
                ? "ANALYSIS_FAILED"
                : (this.failure ?? (warming ? null : "FEATURE_GAP")),
            frame: null,
        };
    }
    diagnostics() {
        const queuedBlocks =
            this.waiting.length + Number(Boolean(this.current));

        return Object.freeze({
            blocks: this.blocks,
            dropped: this.dropped,
            frames: this.frames,
            rawBytes: this.rawBytes,
            peakQueuedBytes: this.peakQueuedBlocks * featureLimits.blockBytes,
            queuedBlocks,
            queuedBytes: queuedBlocks * featureLimits.blockBytes,
            assemblingBytes: this.used,
            timelineBytes: this.timeline?.byteLength ?? 0,
            workerReady: this.workerReady,
            exited: this.exited,
            closed: this.closed,
            reason: this.failure,
        });
    }
    close(): Promise<boolean> {
        this.closeResult ??= this.closeOnce();

        return this.closeResult;
    }
    private async closeOnce() {
        this.closed = true;
        clearTimeout(this.deadline);
        this.waiting = [];
        this.current = undefined;
        this.timeline = undefined;
        this.partial = undefined;
        this.used = 0;
        this.resolveReady(false);
        this.resolveFinished();
        this.retire();

        if (this.exited) {
            this.releaseSlot();

            return true;
        }

        let timer: ReturnType<typeof setTimeout> | undefined;
        const result = await Promise.race([
            this.exitConfirmed.then(() => true),
            new Promise<boolean>((resolve) => {
                timer = setTimeout(() => resolve(false), featureLimits.closeMs);
            }),
        ]);

        clearTimeout(timer);

        if (result) {
            this.releaseSlot();
        }

        return result;
    }
}
