import { afterEach, describe, expect, it, vi } from "vitest";

import {
    PlaybackSessions,
    SessionStop,
} from "@discordmusic/adapters/session/playback-sessions.js";
import {
    controlledRunner,
    sessionRequest as request,
    sessionTrack,
} from "../support/session-fixture.js";

function setup(options: { capacity?: number; now?: () => number } = {}) {
    const runner = controlledRunner();
    const ready = vi.fn(() => true);
    const sessions = new PlaybackSessions({
        guildIds: [request.guildId, "second-guild"],
        tracks: [sessionTrack],
        run: runner.run,
        isReady: ready,
        ...(options.capacity === undefined
            ? {}
            : { commandCapacity: options.capacity }),
        ...(options.now ? { now: options.now } : {}),
    });
    const start = (requestId = request.requestId) =>
        sessions.start({ ...request, requestId });

    return { ...runner, ready, sessions, start };
}
describe("bounded per-guild playback sessions", () => {
    afterEach(() => vi.useRealTimers());
    it("should_reserve_guild_atomically_when_two_commands_arrive_before_runner_starts", async () => {
        //given
        const context = setup();
        //when
        const first = context.start();
        const second = context.start("second");

        //then
        expect(first.status).toBe("accepted");
        expect(second).toEqual({ status: "rejected", code: "PLAYBACK_BUSY" });
        expect(context.run).not.toHaveBeenCalled();
        await Promise.resolve();
        expect(context.run).toHaveBeenCalledOnce();
    });
    it("should_increment_revision_and_release_guild_when_full_cleanup_finishes", async () => {
        //given
        const context = setup();
        const idle = context.sessions.read(request.guildId)!;

        context.start();
        const starting = context.sessions.read(request.guildId)!;

        await Promise.resolve();
        //when
        context.runs[0]!.state("playing");
        const playing = context.sessions.read(request.guildId)!;

        context.runs[0]!.state("stopping");
        expect(context.start("during-cleanup")).toMatchObject({
            code: "PLAYBACK_BUSY",
        });
        context.runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.waitFor(() =>
            expect(context.sessions.read(request.guildId)?.state).toBe(
                "completed",
            ),
        );
        const completed = context.sessions.read(request.guildId)!;

        //then
        expect([
            idle.revision,
            starting.revision,
            playing.revision,
            completed.revision,
        ]).toEqual([0, 1, 2, 4]);
        expect(starting.state).toBe("starting");
        expect(completed.cleanupComplete).toBe(true);
        expect(context.start("next").status).toBe("accepted");
        expect(context.sessions.read(request.guildId)).toMatchObject({
            revision: 5,
            runtimeId: idle.runtimeId,
        });
    });
    it("should_cancel_only_addressed_guild_once_when_stop_is_repeated", async () => {
        //given
        const context = setup();
        const first = context.start();

        context.sessions.start({ ...request, guildId: "second-guild" });
        await Promise.resolve();

        if (first.status !== "accepted") {
            throw new Error("fixture start");
        }

        const aborted = vi.fn();

        context.runs[0]!.signal.addEventListener("abort", aborted);
        //when
        context.sessions.stop(request.guildId, first.sessionId);
        context.sessions.stop(request.guildId, first.sessionId);
        context.runs[0]!.state("playing");
        //then
        expect(aborted).toHaveBeenCalledOnce();
        expect(context.runs[0]!.signal.reason).toBeInstanceOf(SessionStop);
        expect(context.runs[1]!.signal.aborted).toBe(false);
        expect(context.sessions.read(request.guildId)?.state).toBe("stopping");
    });
    it("should_cancel_preparation_when_stop_arrives_before_background_task", async () => {
        //given
        const context = setup();
        const first = context.start();

        if (first.status !== "accepted") {
            throw new Error("fixture start");
        }

        //when
        context.sessions.stop(request.guildId, first.sessionId);
        await Promise.resolve();
        context.runs[0]!.result.resolve({
            outcome: "stopped",
            cleanupComplete: true,
        });
        //then
        await vi.waitFor(() =>
            expect(context.sessions.read(request.guildId)).toMatchObject({
                state: "stopped",
                cleanupComplete: true,
            }),
        );
        expect(context.runs[0]!.signal.aborted).toBe(true);
        expect(
            context.sessions.stop(request.guildId, first.sessionId).status,
        ).toBe("terminal");
    });
    it("should_replay_original_ack_without_effects_when_request_id_is_reused", async () => {
        //given
        const context = setup();
        const first = context.start();

        await Promise.resolve();
        context.runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.waitFor(() =>
            expect(context.sessions.read(request.guildId)?.state).toBe(
                "completed",
            ),
        );
        //when
        const repeat = context.start();
        const conflict = context.sessions.start({
            ...request,
            voiceChannelId: "another",
        });

        //then
        expect(repeat).toBe(first);
        expect(conflict).toEqual({
            status: "rejected",
            code: "REQUEST_CONFLICT",
        });
        expect(context.run).toHaveBeenCalledOnce();
    });
    it("should_reject_before_effects_and_prune_expired_commands_when_cache_is_full", async () => {
        //given
        let now = 0;
        const context = setup({ capacity: 1, now: () => now });

        context.start();
        await Promise.resolve();
        context.runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.waitFor(() =>
            expect(context.sessions.read(request.guildId)?.state).toBe(
                "completed",
            ),
        );
        //when
        const full = context.sessions.start({
            ...request,
            actorId: "another-actor",
            requestId: "new",
        });

        now = 600_000;
        const expired = context.start();

        //then
        expect(full).toEqual({ status: "rejected", code: "COMMAND_CAPACITY" });
        expect(expired.status).toBe("accepted");
        expect(context.run).toHaveBeenCalledOnce();
    });
    it("should_block_only_failed_cleanup_guild_and_hide_private_cause_when_runner_fails", async () => {
        //given
        const context = setup();

        context.start();
        await Promise.resolve();
        //when
        context.runs[0]!.result.reject(new Error("private token URL path"));
        await vi.waitFor(() =>
            expect(context.sessions.read(request.guildId)?.state).toBe(
                "failed",
            ),
        );
        //then
        const snapshot = context.sessions.read(request.guildId)!;

        expect(snapshot).toMatchObject({
            cleanupComplete: false,
            error: { code: "PLAYBACK_FAILED" },
        });
        expect(JSON.stringify(snapshot)).not.toContain("private");
        expect(Object.isFrozen(snapshot)).toBe(true);
        expect(Object.isFrozen(snapshot.error)).toBe(true);
        expect(Object.isFrozen(snapshot.track)).toBe(true);
        expect(context.start("new")).toMatchObject({
            code: "CLEANUP_INCOMPLETE",
        });
        expect(
            context.sessions.start({ ...request, guildId: "second-guild" })
                .status,
        ).toBe("accepted");
    });
    it("should_allow_new_explicit_start_when_failed_track_was_cleaned", async () => {
        //given
        const context = setup();

        context.start();
        await Promise.resolve();
        //when
        context.runs[0]!.result.resolve({
            outcome: "failed",
            cleanupComplete: true,
            error: {
                code: "SOURCE_UNAVAILABLE",
                message: "Source unavailable.",
            },
        });
        await vi.waitFor(() =>
            expect(context.sessions.read(request.guildId)?.state).toBe(
                "failed",
            ),
        );
        //then
        expect(context.start("retry").status).toBe("accepted");
    });
    it("should_refuse_stale_stop_when_new_session_is_active", async () => {
        //given
        const context = setup();
        const first = context.start();

        await Promise.resolve();
        context.runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.waitFor(() =>
            expect(context.sessions.read(request.guildId)?.state).toBe(
                "completed",
            ),
        );
        context.start("new");

        if (first.status !== "accepted") {
            throw new Error("fixture start");
        }

        //when
        const result = context.sessions.stop(request.guildId, first.sessionId);

        //then
        expect(result).toEqual({ status: "rejected", code: "STALE_SESSION" });
        expect(context.sessions.read(request.guildId)?.state).toBe("starting");
    });
    it("should_finish_shutdown_once_when_runner_honors_cancellation", async () => {
        //given
        const context = setup();

        context.start();
        await Promise.resolve();
        //when
        const closing = context.sessions.close();
        const repeated = context.sessions.close();

        context.runs[0]!.result.resolve({
            outcome: "stopped",
            cleanupComplete: true,
        });
        //then
        expect(repeated).toBe(closing);
        expect(await closing).toBe(true);
        expect(context.runs[0]!.signal.aborted).toBe(true);
        expect(context.start("new")).toMatchObject({
            code: "DISCORD_UNAVAILABLE",
        });
    });
    it("should_preserve_failed_cleanup_after_deadline_when_runner_finishes_late", async () => {
        //given
        vi.useFakeTimers();
        const context = setup();

        context.start();
        await Promise.resolve();
        //when
        const closing = context.sessions.close(100);

        await vi.advanceTimersByTimeAsync(100);
        context.runs[0]!.result.resolve({
            outcome: "stopped",
            cleanupComplete: true,
        });
        await Promise.resolve();
        //then
        expect(await closing).toBe(false);
        expect(context.sessions.read(request.guildId)).toMatchObject({
            state: "failed",
            cleanupComplete: false,
        });
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_reject_without_effects_when_runtime_or_track_or_guild_is_unavailable", () => {
        //given
        const context = setup();

        //when & then
        expect(
            context.sessions.start({ ...request, guildId: "unknown" }),
        ).toMatchObject({
            code: "GUILD_UNAVAILABLE",
        });
        expect(
            context.sessions.start({
                ...request,
                trackReference: "https://arbitrary-audio",
            }),
        ).toMatchObject({ code: "TRACK_NOT_ALLOWED" });
        context.ready.mockReturnValue(false);
        expect(context.start()).toMatchObject({ code: "DISCORD_UNAVAILABLE" });
        expect(context.run).not.toHaveBeenCalled();
    });
});
