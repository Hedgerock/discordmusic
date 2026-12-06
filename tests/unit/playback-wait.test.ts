import { EventEmitter } from "node:events";

import { AudioPlayerStatus } from "@discordjs/voice";
import type { AudioPlayer } from "@discordjs/voice";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
    maximumPauseMs,
    waitForPlaybackEnd,
} from "@discordmusic/adapters/music/playback-wait.js";

function setup() {
    vi.useFakeTimers();
    const player = Object.assign(new EventEmitter(), {
        state: { status: AudioPlayerStatus.Playing as AudioPlayerStatus },
    });
    const move = (status: AudioPlayerStatus) => {
        const previous = player.state;

        player.state = { status };
        player.emit("stateChange", previous, player.state);
    };
    const controller = new AbortController();
    const result = waitForPlaybackEnd(
        player as unknown as AudioPlayer,
        controller.signal,
        10_000,
    );
    // Attach a rejection handler before moving fake time.
    const outcome = result.then(
        () => ({ phase: "completed" }),
        (error: unknown) => error,
    );

    return { player, move, controller, outcome };
}
describe("bounded audio completion with an explicit pause", () => {
    afterEach(() => vi.useRealTimers());
    it("should_preserve_active_budget_when_a_pause_outlasts_the_original_deadline", async () => {
        //given
        const app = setup();

        await vi.advanceTimersByTimeAsync(4_000);
        //when
        app.move(AudioPlayerStatus.Paused);
        await vi.advanceTimersByTimeAsync(30_000);
        app.move(AudioPlayerStatus.Playing);
        await vi.advanceTimersByTimeAsync(5_999);
        app.move(AudioPlayerStatus.Idle);
        //then
        expect(await app.outcome).toEqual({ phase: "completed" });
        expect(app.player.listenerCount("stateChange")).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_expire_pause_without_resetting_deadline_when_paused_event_repeats", async () => {
        //given
        const app = setup();

        app.move(AudioPlayerStatus.Paused);
        //when
        await vi.advanceTimersByTimeAsync(maximumPauseMs - 1);
        app.move(AudioPlayerStatus.Paused);
        await vi.advanceTimersByTimeAsync(1);
        //then
        expect(await app.outcome).toMatchObject({ phase: "pause (timeout)" });
        expect(app.player.listenerCount("stateChange")).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
    it.each([AudioPlayerStatus.Buffering, AudioPlayerStatus.AutoPaused])(
        "should_keep_failure_budget_when_player_enters_%s",
        async (status) => {
            //given
            const app = setup();

            await vi.advanceTimersByTimeAsync(4_000);
            //when
            app.move(status);
            await vi.advanceTimersByTimeAsync(6_000);
            //then
            expect(await app.outcome).toMatchObject({
                phase: "audio finish (timeout)",
            });
            expect(vi.getTimerCount()).toBe(0);
        },
    );
    it("should_propagate_stop_and_clear_pause_timer_when_cancelled", async () => {
        //given
        const app = setup();

        app.move(AudioPlayerStatus.Paused);
        const reason = new Error("stop");

        //when
        app.controller.abort(reason);
        //then
        expect(await app.outcome).toBe(reason);
        expect(app.player.listenerCount("stateChange")).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_not_restore_consumed_budget_when_pause_and_resume_repeat", async () => {
        //given
        const app = setup();

        //when
        for (let i = 0; i < 2; i++) {
            await vi.advanceTimersByTimeAsync(4_000);
            app.move(AudioPlayerStatus.Paused);
            await vi.advanceTimersByTimeAsync(100_000);
            app.move(AudioPlayerStatus.Playing);
        }

        await vi.advanceTimersByTimeAsync(2_000);
        //then
        expect(await app.outcome).toMatchObject({
            phase: "audio finish (timeout)",
        });
        expect(vi.getTimerCount()).toBe(0);
    });
});
