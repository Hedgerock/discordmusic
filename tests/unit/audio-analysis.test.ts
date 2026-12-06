import { EventEmitter } from "node:events";

import { afterEach, describe, expect, it, vi } from "vitest";

import { AudioAnalysis } from "@discordmusic/adapters/audio/audio-analysis.js";

class WorkerDouble extends EventEmitter {
    jobs: { sequence: number; samples: ArrayBuffer }[] = [];
    stuck = false;
    postMessage(value: { sequence: number; samples: ArrayBuffer }) {
        this.jobs.push(value);
    }
    unref() {}
    terminate(): Promise<number> {
        if (this.stuck) {
            return new Promise(() => {});
        }

        queueMicrotask(() => this.emit("exit", 0));

        return Promise.resolve(0);
    }
    ready() {
        this.emit("message", { kind: "ready" });
    }
    finish() {
        const job = this.jobs.shift()!;

        this.emit("message", {
            kind: "frame",
            sequence: job.sequence,
            rms: 30,
            peak: 90,
            bands: Array<number>(16).fill(40),
        });
    }
}
const pcm = Buffer.alloc(19200);

afterEach(() => vi.useRealTimers());

describe("optional bounded audio analysis", () => {
    it("should_assemble_split_float_bytes_and_select_by_playback_position", async () => {
        //given
        const worker = new WorkerDouble();
        const pool = new AudioAnalysis({ createWorker: () => worker });
        const item = pool.open("first", 2000);

        worker.ready();
        //when
        item.push(pcm.subarray(0, 3));
        item.push(pcm.subarray(3));
        worker.finish();
        item.end();
        //then
        expect(item.read(99).status).toBe("warming");
        expect(item.read(100)).toMatchObject({
            itemId: "first",
            status: "ready",
            frame: { sequence: 1, positionMs: 100 },
        });
        expect(item.read(351).reason).toBe("FEATURE_GAP");
        expect(item.diagnostics().queuedBytes).toBe(0);
        await expect(pool.close()).resolves.toBe(true);
        expect(item.diagnostics().timelineBytes).toBe(0);
    });

    it("should_drop_blocks_without_losing_sample_positions_when_worker_is_busy", async () => {
        //given
        const worker = new WorkerDouble();
        const pool = new AudioAnalysis({ createWorker: () => worker });
        const item = pool.open("first", 20000);

        worker.ready();
        //when
        item.push(Buffer.concat(Array<Buffer>(129).fill(pcm)));
        expect(item.diagnostics().queuedBytes).toBe(2457600);

        for (let i = 0; i < 128; i++) {
            worker.finish();
        }

        item.push(pcm);
        worker.finish();
        //then
        expect(item.diagnostics()).toMatchObject({
            blocks: 130,
            dropped: 1,
            frames: 129,
        });
        expect(item.read(13000).frame?.sequence).toBe(130);
        expect(item.diagnostics().queuedBytes).toBeLessThanOrEqual(2457600);
        await pool.close();
    });

    it("should_deny_fifth_analysis_without_creating_another_worker", async () => {
        //given
        const workers: WorkerDouble[] = [];
        const pool = new AudioAnalysis({
            createWorker: () => {
                const worker = new WorkerDouble();

                workers.push(worker);

                return worker;
            },
        });
        const handles = Array.from({ length: 4 }, (_, i) =>
            pool.open(String(i), 2000),
        );
        //when
        const denied = pool.open("fifth", 2000);

        //then
        expect(denied.read(0).reason).toBe("ANALYSIS_CAPACITY");
        expect(workers).toHaveLength(4);
        await handles[0]!.close();
        expect(pool.open("replacement", 2000).read(0).status).toBe("warming");
        expect(workers).toHaveLength(5);
        await pool.close();
    });

    it("should_keep_capacity_reserved_when_worker_cleanup_is_unconfirmed", async () => {
        //given
        vi.useFakeTimers();
        const worker = new WorkerDouble();

        worker.stuck = true;
        const pool = new AudioAnalysis({ createWorker: () => worker });
        const item = pool.open("first", 2000);
        //when
        const closing = item.close();

        await vi.advanceTimersByTimeAsync(1001);
        //then
        await expect(closing).resolves.toBe(false);
        expect(pool.activeCount).toBe(1);
        expect(item.diagnostics().timelineBytes).toBe(0);
        worker.emit("exit", 0);
        expect(pool.activeCount).toBe(0);
        await pool.close();
    });

    it("should_disable_analysis_and_release_slot_when_worker_misses_deadline", async () => {
        //given
        vi.useFakeTimers();
        const worker = new WorkerDouble();
        const pool = new AudioAnalysis({ createWorker: () => worker });
        const item = pool.open("first", 2000);

        worker.ready();
        item.push(pcm);
        //when
        await vi.advanceTimersByTimeAsync(1001);
        item.push(pcm);
        //then
        expect(item.read(200).reason).toBe("ANALYSIS_FAILED");
        expect(item.diagnostics().queuedBytes).toBe(0);
        expect(pool.activeCount).toBe(0);
        await pool.close();
    });

    it("should_ignore_late_results_after_resource_is_closed", async () => {
        //given
        const worker = new WorkerDouble();
        const pool = new AudioAnalysis({ createWorker: () => worker });
        const old = pool.open("old", 2000);

        worker.ready();
        old.push(pcm);
        //when
        await old.close();
        worker.finish();
        worker.emit("error", new Error("late worker error"));
        //then
        expect(old.read(100).frame).toBeNull();
        expect(pool.activeCount).toBe(0);
        await pool.close();
    });

    it("should_bound_timeline_and_disable_only_after_pcm_exceeds_six_hundred_seconds", async () => {
        //given
        const worker = new WorkerDouble();
        const pool = new AudioAnalysis({ createWorker: () => worker });
        const item = pool.open("limit", 600000);

        worker.ready();

        for (let i = 0; i < 6000; i++) {
            item.push(pcm);
            worker.finish();
        }

        expect(item.read(600000).frame?.sequence).toBe(6000);
        expect(item.diagnostics().timelineBytes).toBe(192000);
        //when
        item.push(pcm);
        //then
        expect(item.read(600000).reason).toBe("ANALYSIS_LIMIT");
        expect(item.diagnostics().timelineBytes).toBe(0);
        await pool.close();
    });

    it("should_bound_startup_when_worker_never_announces_readiness", async () => {
        //given
        vi.useFakeTimers();
        const pool = new AudioAnalysis({
            createWorker: () => new WorkerDouble(),
        });
        const item = pool.open("startup", 2000);

        //when
        await vi.advanceTimersByTimeAsync(5001);
        //then
        await expect(item.ready).resolves.toBe(false);
        expect(item.read(0).reason).toBe("ANALYSIS_FAILED");
        expect(pool.activeCount).toBe(0);
        await pool.close();
    });

    it("should_drop_partial_final_block_without_retaining_assembly_memory", async () => {
        //given
        const pool = new AudioAnalysis({
            createWorker: () => new WorkerDouble(),
        });
        const item = pool.open("short", 2000);

        //when
        item.push(Buffer.alloc(100));
        item.end();
        //then
        await expect(item.finished).resolves.toBeUndefined();
        expect(item.diagnostics()).toMatchObject({
            frames: 0,
            assemblingBytes: 0,
            queuedBytes: 0,
        });
        await pool.close();
    });

    it("should_disable_analysis_when_pcm_contains_nonfinite_or_truncated_float", async () => {
        //given
        const pool = new AudioAnalysis({
            createWorker: () => new WorkerDouble(),
        });
        const invalid = pool.open("invalid", 2000);
        const truncated = pool.open("truncated", 2000);
        const data = Buffer.from(pcm);

        data.writeFloatLE(NaN, 0);
        //when
        invalid.push(data);
        truncated.push(Buffer.alloc(3));
        truncated.end();
        //then
        expect(invalid.read(100).reason).toBe("ANALYSIS_FAILED");
        expect(truncated.read(0).reason).toBe("ANALYSIS_FAILED");
        await pool.close();
    });

    it("should_reject_duration_limit_without_starting_a_worker", async () => {
        //given
        const createWorker = vi.fn(() => new WorkerDouble());
        const pool = new AudioAnalysis({ createWorker });
        //when
        const item = pool.open("long", 600001);

        //then
        expect(item.read(0).reason).toBe("ANALYSIS_LIMIT");
        expect(createWorker).not.toHaveBeenCalled();
        expect(item.diagnostics().timelineBytes).toBe(0);
        await pool.close();
    });
});
