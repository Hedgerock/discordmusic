import { describe, expect, it, vi } from "vitest";

import { PlaybackQueue } from "@discordmusic/core/model/playback-queue.js";
import { StartPlaylistPlayback } from "@discordmusic/core/use-case/start-playlist-playback.js";
import type { PlaybackAccess } from "@discordmusic/core/model/playback-session.js";
import { createWebPlayback } from "../support/web-playback.js";
import {
    deferred,
    sessionRequest as request,
    sessionTrack,
} from "../support/session-fixture.js";
import { youtubePlan } from "../support/youtube-plan.js";

const setup = () =>
    new PlaybackQueue({
        runtimeId: "runtime",
        sessionId: "session",
        guildId: "guild",
        voiceChannelId: "voice",
        first: { itemId: "first", trackReference: sessionTrack.trackReference },
        tracks: [sessionTrack],
    });

describe("atomic dynamic queue catalog", () => {
    it("should_add_new_cards_and_distinct_occurrences_when_a_trusted_batch_is_admitted", () => {
        //given
        const queue = setup();
        const plan = youtubePlan();
        const before = queue.snapshot();

        //when
        const added = queue.addMany(
            plan.tracks.map((track, index) => ({
                itemId: `new-${index}`,
                trackReference: track.trackReference,
            })),
            before.queueVersion,
            plan.tracks,
        );

        //then
        expect(added.status).toBe("applied");
        expect(queue.snapshot().tracks).toEqual([sessionTrack, ...plan.tracks]);
        expect(queue.snapshot().queueVersion).toBe(before.queueVersion + 1);
        expect(Object.isFrozen(queue.snapshot().tracks[1])).toBe(true);
    });
    it("should_not_change_catalog_when_a_new_batch_cannot_fit", () => {
        //given
        const queue = setup();
        const plan = youtubePlan();

        for (let index = 0; index < 150; index++) {
            queue.add(
                sessionTrack.trackReference,
                `old-${index}`,
                queue.snapshot().queueVersion,
            );
        }

        const before = queue.snapshot();
        const track = plan.tracks[0]!;

        //when
        const result = queue.addMany(
            [{ itemId: "rejected", trackReference: track.trackReference }],
            before.queueVersion,
            [track],
        );

        //then
        expect(result).toMatchObject({ code: "QUEUE_FULL" });
        expect(queue.snapshot()).toBe(before);
        queue.remove("old-0", queue.snapshot().queueVersion);
        expect(
            queue.add(
                track.trackReference,
                "unadmitted",
                queue.snapshot().queueVersion,
            ),
        ).toMatchObject({ code: "TRACK_NOT_ALLOWED" });
    });
    it("should_prune_later_cards_when_their_last_occurrence_is_removed", () => {
        //given
        const queue = setup();
        const track = youtubePlan().tracks[0]!;

        queue.addMany(
            [{ itemId: "temporary", trackReference: track.trackReference }],
            queue.snapshot().queueVersion,
            [track],
        );

        //when
        queue.remove("temporary", queue.snapshot().queueVersion);

        //then
        expect(queue.snapshot().tracks).toEqual([sessionTrack]);
        expect(
            queue.add(
                track.trackReference,
                "needs-admission",
                queue.snapshot().queueVersion,
            ),
        ).toMatchObject({ code: "TRACK_NOT_ALLOWED" });
    });
    it("should_reject_card_replacement_when_an_existing_reference_has_other_metadata", () => {
        //given
        const queue = setup();
        const before = queue.snapshot();

        //when
        const result = queue.addMany(
            [
                {
                    itemId: "replacement",
                    trackReference: sessionTrack.trackReference,
                },
            ],
            before.queueVersion,
            [{ ...sessionTrack, title: "Changed" }],
        );

        //then
        expect(result).toMatchObject({ code: "TRACK_NOT_ALLOWED" });
        expect(queue.snapshot()).toBe(before);
    });
    it("should_replay_accepted_append_after_preview_expiry_without_admitting_another_batch", async () => {
        //given
        const app = createWebPlayback();

        app.sessions.start(request);
        const snapshot = app.sessions.read(request.guildId)!;
        const plan = youtubePlan();
        const input = {
            ...request,
            sessionId: snapshot.sessionId!,
            requestId: "source-batch",
            action: "addMany" as const,
            batchKey: "a".repeat(64),
            expectedQueueVersion: snapshot.queueVersion,
            trackReferences: plan.tracks.map((track) => track.trackReference),
            admittedTracks: plan.tracks,
        };

        //when
        const accepted = app.sessions.mutateQueue(input);
        const replay = app.sessions.mutateQueue({
            ...input,
            admittedTracks: [],
        });
        const fresh = app.sessions.mutateQueue({
            ...input,
            requestId: "fresh-command",
            expectedQueueVersion: app.sessions.read(request.guildId)!
                .queueVersion,
            admittedTracks: [],
        });

        //then
        expect(accepted.status).toBe("applied");
        expect(replay).toBe(accepted);
        expect(fresh).toMatchObject({ code: "TRACK_NOT_ALLOWED" });
        expect(app.sessions.read(request.guildId)!.upcoming).toHaveLength(2);
        await app.sessions.close();
    });
    it("should_freeze_cards_before_permission_wait_when_caller_changes_metadata", async () => {
        //given
        const app = createWebPlayback();
        const gate = deferred<PlaybackAccess>();
        const useCase = new StartPlaylistPlayback(
            { check: () => gate.promise },
            app.sessions,
        );
        const track = { ...youtubePlan().tracks[0]! };
        const snapshot = app.sessions.read(request.guildId)!;
        const pending = useCase.execute({
            ...request,
            trackReferences: [track.trackReference],
            admittedTracks: [track],
            batchKey: "a".repeat(64),
            expectedRuntimeId: snapshot.runtimeId,
            expectedRevision: snapshot.revision,
        });

        //when
        track.title = "Mutated after request";
        gate.resolve({
            status: "available",
            canView: true,
            canConnect: true,
            actorVoiceChannelId: request.voiceChannelId,
            botCanPlay: true,
        });

        //then
        expect((await pending).status).toBe("accepted");
        expect(app.sessions.read(request.guildId)!.track!.title).toBe(
            "YouTube track 1",
        );
        await app.sessions.close();
    });
    it("should_restart_known_youtube_track_after_clean_stop_without_a_new_preview", async () => {
        //given
        const app = createWebPlayback();
        const plan = youtubePlan("track", ["abcdefghijk"]);
        const initial = app.sessions.read(request.guildId)!;

        app.controls.autoPlaying = true;
        const started = app.sessions.startPlaylist({
            ...request,
            trackReferences: [plan.tracks[0]!.trackReference],
            admittedTracks: plan.tracks,
            batchKey: "b".repeat(64),
            expectedRuntimeId: initial.runtimeId,
            expectedRevision: 0,
        });

        expect(started.status).toBe("accepted");
        await vi.waitFor(() =>
            expect(app.sessions.read(request.guildId)!.state).toBe("playing"),
        );
        const first = app.sessions.read(request.guildId)!;

        app.sessions.stop(request.guildId, first.sessionId!);
        await vi.waitFor(() =>
            expect(app.sessions.read(request.guildId)!.cleanupComplete).toBe(
                true,
            ),
        );

        //when
        const replay = app.sessions.start({
            ...request,
            requestId: "explicit-restart",
            trackReference: plan.tracks[0]!.trackReference,
        });

        //then
        expect(replay.status).toBe("accepted");
        expect(app.sessions.read(request.guildId)!.sessionId).not.toBe(
            first.sessionId,
        );
        expect(app.sessions.read(request.guildId)!.track).toEqual(
            plan.tracks[0],
        );
        await app.sessions.close();
    });
});
