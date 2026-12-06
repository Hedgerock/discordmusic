import { describe, expect, it, vi } from "vitest";

import { createWebPlayback } from "../support/web-playback.js";
import {
    sessionRequest as request,
    sessionTrack,
} from "../support/session-fixture.js";

describe("persistent queue admission and command cache", () => {
    it("should_share_capacity_with_start_and_replay_receipt_when_cache_is_full", async () => {
        //given
        const app = createWebPlayback(sessionTrack, { commandCapacity: 2 });

        app.controls.autoPlaying = true;
        const started = app.sessions.start(request);

        if (started.status !== "accepted") {
            throw new Error("admission");
        }

        await Promise.resolve();
        const input = {
            ...request,
            sessionId: started.sessionId,
            action: "add" as const,
            expectedQueueVersion: 1,
            requestId: "add-1",
        };
        //when
        const first = app.sessions.mutateQueue(input);
        const repeated = app.sessions.mutateQueue(input);
        const rejected = app.sessions.mutateQueue({
            ...input,
            requestId: "add-2",
            expectedQueueVersion: 2,
        });

        //then
        expect(repeated).toBe(first);
        expect(rejected).toMatchObject({ code: "COMMAND_CAPACITY" });
        expect(app.sessions.read(request.guildId)!.upcoming).toHaveLength(1);
        expect(
            app.sessions.mutateQueue({
                ...input,
                requestId: request.requestId,
            }),
        ).toMatchObject({
            code: "REQUEST_CONFLICT",
        });
        await app.sessions.close();
    });
    it("should_retain_version_protection_when_deduplication_entry_expires", async () => {
        //given
        let now = 0;
        const app = createWebPlayback(sessionTrack, { now: () => now });

        app.controls.autoPlaying = true;
        const started = app.sessions.start(request);

        if (started.status !== "accepted") {
            throw new Error("admission");
        }

        await Promise.resolve();
        const input = {
            ...request,
            sessionId: started.sessionId,
            action: "add" as const,
            expectedQueueVersion: 1,
            requestId: "add-1",
        };

        app.sessions.mutateQueue(input);
        //when
        now = 600_001;
        const result = app.sessions.mutateQueue(input);

        //then
        expect(result).toMatchObject({ code: "STALE_QUEUE" });
        expect(app.sessions.read(request.guildId)!.upcoming).toHaveLength(1);
        await app.sessions.close();
    });
    it("should_reset_queue_history_and_item_identity_when_another_session_starts", async () => {
        //given
        const app = createWebPlayback();

        app.controls.autoPlaying = true;
        const first = app.sessions.start(request);

        if (first.status !== "accepted") {
            throw new Error("admission");
        }

        await Promise.resolve();
        app.sessions.mutateQueue({
            ...request,
            sessionId: first.sessionId,
            action: "add",
            expectedQueueVersion: 1,
            requestId: "add",
        });
        let current = app.sessions.read(request.guildId)!;

        app.sessions.mutateQueue({
            ...request,
            sessionId: first.sessionId,
            action: "next",
            currentItemId: current.currentItemId!,
            expectedControlVersion: current.controlVersion,
            expectedQueueVersion: current.queueVersion,
            requestId: "next",
        });
        await vi.waitFor(() => expect(app.runs).toHaveLength(2));
        app.sessions.stop(request.guildId, first.sessionId);
        await vi.waitFor(() =>
            expect(app.sessions.read(request.guildId)?.state).toBe("stopped"),
        );
        current = app.sessions.read(request.guildId)!;
        //when
        app.sessions.start({
            ...request,
            requestId: "second",
            voiceChannelId: "678901234567890123",
        });
        const second = app.sessions.read(request.guildId)!;

        //then
        expect(second.sessionId).not.toBe(first.sessionId);
        expect(second.currentItemId).not.toBe(current.currentItemId);
        expect(second.history).toEqual([]);
        expect(second.upcoming).toEqual([]);
        expect(second.revision).toBeGreaterThan(current.revision);
        expect(second.queueVersion).toBe(1);
        await app.sessions.close();
    });
});
