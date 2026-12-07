import { describe, expect, it, vi } from "vitest";

import { PlaybackQueue } from "@discordmusic/core/model/playback-queue.js";
import type { StartPlaylistRequest } from "@discordmusic/core/model/playlist-start.js";
import { StartPlaylistPlayback } from "@discordmusic/core/use-case/start-playlist-playback.js";
import { createWebPlayback } from "../support/web-playback.js";
import {
    deferred,
    sessionRequest,
    sessionTrack,
} from "../support/session-fixture.js";
import type { PlaybackAccess } from "@discordmusic/core/model/playback-session.js";

const queueInput = {
    runtimeId: "runtime",
    guildId: "guild",
    sessionId: "session",
    voiceChannelId: "voice",
    first: { itemId: "first", trackReference: sessionTrack.trackReference },
    tracks: [sessionTrack],
};
const access = {
    status: "available" as const,
    canView: true,
    canConnect: true,
    actorVoiceChannelId: sessionRequest.voiceChannelId,
    botCanPlay: true,
};
const input = (
    app: ReturnType<typeof createWebPlayback>,
): StartPlaylistRequest => ({
    ...sessionRequest,
    expectedRuntimeId: app.sessions.read(sessionRequest.guildId)!.runtimeId,
    expectedRevision: 0,
    batchKey: "a".repeat(64),
    trackReferences: [
        sessionRequest.trackReference,
        sessionRequest.trackReference,
    ],
});

describe("atomic initial playlist admission", () => {
    it("should_seed_150_distinct_upcoming_items_without_extra_revisions_when_queue_is_constructed", () => {
        //given
        const upcoming = Array.from({ length: 150 }, (_, index) => ({
            itemId: `future-${index}`,
            trackReference: sessionTrack.trackReference,
        }));

        //when
        const queue = new PlaybackQueue({
            ...queueInput,
            revision: 8,
            upcoming,
        });

        upcoming[0]!.itemId = "mutated";
        upcoming.length = 0;

        //then
        expect(queue.snapshot()).toMatchObject({
            state: "starting",
            revision: 8,
            queueVersion: 1,
            controlVersion: 0,
            pauseRequested: false,
        });
        expect(queue.snapshot().upcoming).toHaveLength(150);
        expect(queue.snapshot().upcoming[0]!.itemId).toBe("future-0");
        expect(Object.isFrozen(queue.snapshot().upcoming[0])).toBe(true);
    });
    it.each([
        [{ itemId: "first", trackReference: sessionTrack.trackReference }],
        [{ itemId: "", trackReference: sessionTrack.trackReference }],
        [{ itemId: "new", trackReference: "unknown" }],
        [
            { itemId: "new", trackReference: sessionTrack.trackReference },
            { itemId: "new", trackReference: sessionTrack.trackReference },
        ],
        Array.from({ length: 151 }, (_, index) => ({
            itemId: `new-${index}`,
            trackReference: sessionTrack.trackReference,
        })),
    ])(
        "should_reject_entire_initial_queue_when_upcoming_items_are_invalid_%#",
        (...upcoming) => {
            //given / when / then
            expect(
                () => new PlaybackQueue({ ...queueInput, upcoming }),
            ).toThrow("Invalid initial queue items");
        },
    );
    it("should_publish_whole_queue_and_replay_same_receipt_when_start_uses_one_cache_slot", async () => {
        //given
        const app = createWebPlayback(sessionTrack, { commandCapacity: 1 });
        const request = input(app);

        //when
        const first = app.sessions.startPlaylist(request);
        const repeated = app.sessions.startPlaylist(request);
        const snapshot = app.sessions.read(request.guildId)!;

        //then
        expect(first.status).toBe("accepted");
        expect(repeated).toBe(first);
        expect(snapshot.upcoming).toHaveLength(1);
        expect(snapshot.revision).toBe(1);
        expect(snapshot.queueVersion).toBe(1);
        expect(app.runs).toHaveLength(0);

        if (first.status === "accepted") {
            expect(first.itemIds).toEqual([
                snapshot.currentItemId,
                snapshot.upcoming[0]!.itemId,
            ]);
            expect(new Set(first.itemIds).size).toBe(2);
            expect(Object.isFrozen(first.itemIds)).toBe(true);
        }

        expect(
            app.sessions.startPlaylist({
                ...request,
                batchKey: "b".repeat(64),
            }),
        ).toMatchObject({ code: "REQUEST_CONFLICT" });
        expect(app.sessions.start({ ...sessionRequest })).toMatchObject({
            code: "REQUEST_CONFLICT",
        });
        await app.sessions.close();
    });
    it("should_progress_seeded_items_in_one_runtime_when_first_track_completes", async () => {
        //given
        const app = createWebPlayback();

        app.controls.autoPlaying = true;
        const result = app.sessions.startPlaylist(input(app));

        await vi.waitFor(() => expect(app.runs).toHaveLength(1));
        const current = app.sessions.read(sessionRequest.guildId)!;

        //when
        app.runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.waitFor(() => expect(app.runs).toHaveLength(2));

        //then
        expect(result.status).toBe("accepted");
        expect(app.sessions.read(sessionRequest.guildId)!).toMatchObject({
            sessionId: current.sessionId,
            currentItemId: current.upcoming[0]!.itemId,
            state: "playing",
            upcoming: [],
        });
        await app.sessions.close();
    });
    it("should_reject_stale_start_after_cache_expiry_when_another_session_finished", async () => {
        //given
        let now = 0;
        const app = createWebPlayback(sessionTrack, { now: () => now });
        const request = input(app);

        app.sessions.startPlaylist(request);
        const current = app.sessions.read(request.guildId)!;

        app.sessions.stop(request.guildId, current.sessionId!);
        await vi.waitFor(() =>
            expect(app.sessions.read(request.guildId)!.cleanupComplete).toBe(
                true,
            ),
        );
        now = 600_001;

        //when
        const result = app.sessions.startPlaylist(request);

        //then
        expect(result).toMatchObject({ code: "STALE_QUEUE" });
        expect(app.sessions.read(request.guildId)!.state).toBe("stopped");
        await app.sessions.close();
    });
    it.each(["runtime", "revision", "unknown-track"])(
        "should_not_publish_or_open_runtime_when_%s_is_invalid",
        async (kind) => {
            //given
            const app = createWebPlayback();
            const before = app.sessions.read(sessionRequest.guildId)!;
            const request = input(app);

            //when
            const result = app.sessions.startPlaylist({
                ...request,
                ...(kind === "runtime"
                    ? { expectedRuntimeId: "other" }
                    : kind === "revision"
                      ? { expectedRevision: 1 }
                      : {
                            trackReferences: [
                                sessionRequest.trackReference,
                                "unknown",
                            ],
                        }),
            });

            //then
            expect(result.status).toBe("rejected");
            expect(app.sessions.read(sessionRequest.guildId)).toEqual(before);
            expect(app.runs).toHaveLength(0);
            await app.sessions.close();
        },
    );
    it("should_copy_all_launch_fields_before_access_wait_when_caller_changes_input", async () => {
        //given
        const app = createWebPlayback();
        const gate = deferred<PlaybackAccess>();
        const refs = [
            sessionRequest.trackReference,
            sessionRequest.trackReference,
        ];
        const request = { ...input(app), trackReferences: refs };
        const useCase = new StartPlaylistPlayback(
            { check: () => gate.promise },
            app.sessions,
        );

        //when
        const pending = useCase.execute(request);

        request.voiceChannelId = "different";
        refs[0] = "unknown";
        refs.length = 0;
        gate.resolve(access);

        //then
        expect((await pending).status).toBe("accepted");
        expect(app.sessions.read(sessionRequest.guildId)!).toMatchObject({
            voiceChannelId: sessionRequest.voiceChannelId,
        });
        expect(
            app.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(1);
        await app.sessions.close();
    });
    it.each([
        { canView: false },
        { canConnect: false },
        { actorVoiceChannelId: null },
        { botCanPlay: false },
    ])("should_not_start_when_fresh_access_is_denied_%#", async (change) => {
        //given
        const app = createWebPlayback();
        const useCase = new StartPlaylistPlayback(
            { check: async () => ({ ...access, ...change }) },
            app.sessions,
        );

        //when
        const result = await useCase.execute(input(app));

        //then
        expect(result.status).toBe("rejected");
        expect(app.sessions.read(sessionRequest.guildId)!.state).toBe("idle");
        await app.sessions.close();
    });
});
