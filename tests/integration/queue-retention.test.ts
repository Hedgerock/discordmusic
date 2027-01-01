import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publicSnapshot } from "@discordmusic/adapters/http/playback-streams.js";
import {
    newerPlayback,
    parsePlayback,
} from "@discordmusic/web/api/playback.js";
import { createWebPlayback } from "../support/web-playback.js";
import {
    deferred,
    sessionRequest as request,
} from "../support/session-fixture.js";

const { guildId } = request;
const tenMinutes = 600_000;

function room() {
    const app = createWebPlayback();
    const { sessions } = app;
    const read = () => sessions.read(guildId)!;

    app.controls.autoPlaying = true;

    return {
        ...app,
        read,
        stop: () => sessions.stop(guildId, read().sessionId!),
    };
}

describe("queue retention after confirmed cleanup", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });
    it("should_publish_a_new_idle_revision_after_waiting_and_forget_the_last_contributor", async () => {
        //given
        const { sessions, read, runs } = room();

        sessions.start(request);
        await vi.advanceTimersByTimeAsync(0);
        sessions.mutateQueue({
            ...request,
            action: "add",
            sessionId: read().sessionId!,
            expectedQueueVersion: read().queueVersion,
            requestId: "add",
        });
        runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.advanceTimersByTimeAsync(0);
        runs[1]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.advanceTimersByTimeAsync(119_999);
        expect(read().state).toBe("waiting");
        await vi.advanceTimersByTimeAsync(1);
        const finished = read();
        const changed = vi.fn();

        expect(finished.cleanupComplete).toBe(true);
        expect(finished.history).toHaveLength(1);
        expect(finished.currentAddedBy?.userId).toBe(request.actorId);
        sessions.subscribe(guildId, changed);

        //when
        await vi.advanceTimersByTimeAsync(tenMinutes - 1);
        expect(read()).toBe(finished);
        await vi.advanceTimersByTimeAsync(1);
        const idle = read();

        //then
        expect(changed).toHaveBeenCalledOnce();
        expect(idle).toMatchObject({
            state: "idle",
            revision: finished.revision + 1,
            sessionId: null,
            track: null,
            history: [],
            tracks: [],
            upcoming: [],
        });
        expect(idle.currentAddedBy).toBeUndefined();
        const old = parsePlayback(publicSnapshot(finished));
        const next = parsePlayback(publicSnapshot(idle));

        expect(newerPlayback(old, next)).toBe(next);
        expect(newerPlayback(next, old)).toBe(next);
        sessions.start({ ...request, requestId: "after-expiry" });
        expect(read().revision).toBeGreaterThan(idle.revision);
        await sessions.close();
    });

    it("should_keep_new_playback_and_ignore_the_expiry_of_a_replaced_queue", async () => {
        //given
        const { sessions, read, stop } = room();

        sessions.start(request);
        await vi.advanceTimersByTimeAsync(0);
        stop();
        await vi.advanceTimersByTimeAsync(1);
        sessions.start({ ...request, requestId: "replacement" });
        await vi.advanceTimersByTimeAsync(0);
        const playing = read();

        //when
        await vi.advanceTimersByTimeAsync(tenMinutes);

        //then
        expect(read().state).toBe("playing");
        expect(read().sessionId).toBe(playing.sessionId);
        await sessions.close();
    });

    it("should_start_the_deadline_only_after_late_cleanup_confirmation", async () => {
        //given
        const { sessions, controls, read, stop } = room();
        const cleanup = deferred<boolean>();

        controls.cleanupComplete = false;
        controls.cleanupConfirmation = cleanup.promise;
        sessions.start(request);
        await vi.advanceTimersByTimeAsync(0);
        stop();

        //when & then
        await vi.advanceTimersByTimeAsync(tenMinutes + 1);
        expect(read().cleanupComplete).toBe(false);
        expect(
            sessions.start({ ...request, requestId: "blocked" }),
        ).toMatchObject({ code: "CLEANUP_INCOMPLETE" });
        cleanup.resolve(true);
        await vi.advanceTimersByTimeAsync(tenMinutes - 1);
        expect(read().cleanupComplete).toBe(true);
        await vi.advanceTimersByTimeAsync(1);
        expect(read().state).toBe("idle");
        await sessions.close();
    });

    it("should_drop_a_removed_queue_and_its_receipts_without_affecting_other_servers", async () => {
        //given
        const other = "222";
        const { sessions, controls } = createWebPlayback(undefined, {
            guildIds: [guildId, other],
        });

        controls.autoPlaying = true;
        const first = sessions.start(request);
        const second = sessions.start({ ...request, guildId: other });

        await vi.advanceTimersByTimeAsync(0);

        //when
        sessions.removeGuild(guildId, new Error("removed"));
        await vi.advanceTimersByTimeAsync(0);

        //then
        expect(sessions.read(guildId)?.state).toBe("idle");
        expect(sessions.read(other)?.state).toBe("playing");
        expect(sessions.start({ ...request, guildId: other })).toBe(second);
        expect(sessions.start(request)).not.toEqual(first);
        await sessions.close();
    });
});
