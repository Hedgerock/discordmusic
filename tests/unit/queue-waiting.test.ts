import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { publicSnapshot } from "@discordmusic/adapters/http/playback-streams.js";
import { sessionRequest } from "../support/session-fixture.js";
import { createWebPlayback } from "../support/web-playback.js";

const { guildId, trackReference } = sessionRequest;

async function setup(retained = false) {
    vi.useFakeTimers();
    const app = createWebPlayback();
    const { sessions } = app;
    const read = () => sessions.read(guildId)!;

    app.controls.autoPlaying = true;
    sessions.start(sessionRequest);
    await vi.advanceTimersByTimeAsync(0);
    const initial = read();
    const sessionId = initial.sessionId!;
    const retain = () => sessions.retainQueue(guildId, sessionId);
    const release = retained ? retain() : undefined;
    const finish = async () => {
        app.runs
            .at(-1)!
            .result.resolve({ outcome: "completed", cleanupComplete: true });
        await vi.advanceTimersByTimeAsync(0);
    };
    const command = () => ({
        ...sessionRequest,
        sessionId,
        requestId: randomUUID(),
        currentItemId: read().currentItemId!,
        expectedQueueVersion: read().queueVersion,
        expectedControlVersion: read().controlVersion,
    });

    await finish();

    return {
        ...app,
        read,
        initial,
        sessionId,
        retain,
        release,
        command,
        finish,
    };
}

async function expectOnlyRetentionTimers(
    read: Awaited<ReturnType<typeof setup>>["read"],
    receipts: number,
) {
    const terminal = read();

    // One timer per accepted command, one for history, none for waiting.
    expect(vi.getTimerCount()).toBe(receipts + 1);
    await vi.advanceTimersByTimeAsync(599_999);
    expect(read()).toBe(terminal);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(read().state).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);
}

describe("next track deadline", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("should_keep_one_deadline_across_reads_and_finish_once_after_two_minutes", async () => {
        //given
        const { sessions, read, command, initial, runs } = await setup();
        const waiting = read();
        const deadline = Date.now() + 120_000;

        expect(publicSnapshot(waiting)).toMatchObject({
            state: "waiting",
            waitingUntil: deadline,
            serverTimeMs: Date.now(),
            cleanupComplete: null,
            positionMs: 190_000,
            currentItemId: initial.currentItemId,
        });
        expect(
            sessions.setPaused({ ...command(), paused: true }),
        ).toMatchObject({ code: "PLAYBACK_NOT_READY" });

        //when
        await vi.advanceTimersByTimeAsync(119_999);
        expect(publicSnapshot(read())).toMatchObject({
            waitingUntil: deadline,
            serverTimeMs: deadline - 1,
            revision: waiting.revision,
        });
        await vi.advanceTimersByTimeAsync(1);

        //then
        expect(read()).toMatchObject({
            state: "completed",
            cleanupComplete: true,
        });
        expect(publicSnapshot(read())).not.toHaveProperty("waitingUntil");
        expect(runs).toHaveLength(1);
        expect(
            sessions.mutateQueue({ ...command(), action: "add" }),
        ).toMatchObject({ status: "rejected" });
        await expectOnlyRetentionTimers(read, 1);
    });
    it("should_release_waiting_and_start_first_item_of_accepted_batch_in_same_session", async () => {
        //given
        const { sessions, read, initial, sessionId, retain, command, runs } =
            await setup();

        await vi.advanceTimersByTimeAsync(119_000);
        const release = retain();

        await vi.advanceTimersByTimeAsync(5_000);
        expect(read().state).toBe("waiting");
        expect(retain).toThrow();

        //when
        const result = sessions.mutateQueue({
            ...command(),
            action: "addMany",
            batchKey: "test-batch",
            trackReferences: [trackReference, trackReference, trackReference],
        });

        release();
        await vi.advanceTimersByTimeAsync(120_000);

        //then
        expect(result.status).toBe("applied");
        expect(read()).toMatchObject({
            state: "playing",
            sessionId,
            positionMs: 0,
            history: [
                {
                    itemId: initial.currentItemId,
                    outcome: "completed",
                    positionMs: 190_000,
                },
            ],
        });
        expect(read().waitingUntil).toBeUndefined();
        expect([
            read().currentItemId,
            ...read().upcoming.map((item) => item.itemId),
        ]).toEqual(result.status === "applied" && result.receipt.itemIds);
        expect(runs).toHaveLength(2);
        await sessions.close();
    });
    it.each([500, 2_000])(
        "should_preserve_the_original_end_time_when_empty_import_releases_after_%i_ms",
        async (duration) => {
            //given
            const { retain, read } = await setup();
            const deadline = read().waitingUntil;

            await vi.advanceTimersByTimeAsync(119_000);
            const release = retain();

            //when
            await vi.advanceTimersByTimeAsync(duration);
            release();
            release();
            await vi.advanceTimersByTimeAsync(0);

            //then
            if (duration < 1_000) {
                expect(read().waitingUntil).toBe(deadline);
                await vi.advanceTimersByTimeAsync(1_000 - duration);
            }

            expect(read().state).toBe("completed");
            await expectOnlyRetentionTimers(read, 1);
        },
    );
    it("should_start_waiting_only_after_an_existing_import_drains", async () => {
        //given
        const { read, release, sessions } = await setup(true);

        await vi.advanceTimersByTimeAsync(180_000);
        expect(read().state).toBe("transitioning");
        expect(read().waitingUntil).toBeUndefined();

        //when
        release!();

        //then
        expect(read()).toMatchObject({
            state: "waiting",
            waitingUntil: Date.now() + 120_000,
        });
        expect(await sessions.close()).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_replay_completed_items_once_and_cancel_the_timer_on_stop", async () => {
        //given
        const { read, sessions, initial, sessionId, command, finish } =
            await setup();
        const first = initial.currentItemId!;

        //when
        for (let attempt = 1; attempt <= 2; attempt++) {
            const replay = {
                ...command(),
                action: "activate" as const,
                itemId: first,
            };

            expect(sessions.mutateQueue(replay).status).toBe("applied");
            expect(sessions.mutateQueue(replay).status).toBe("applied");
            await vi.advanceTimersByTimeAsync(120_000);
            expect(read().currentItemId).not.toBe(first);
            expect(read().history).toHaveLength(attempt);
            expect(
                read().history.every((item) => item.outcome === "completed"),
            ).toBe(true);
            expect(read()).toMatchObject({ state: "playing", sessionId });
            await finish();
        }

        sessions.stop(guildId, sessionId);
        await vi.advanceTimersByTimeAsync(0);

        //then
        expect(read()).toMatchObject({
            state: "stopped",
            cleanupComplete: true,
        });
        await expectOnlyRetentionTimers(read, 3);
    });
});
