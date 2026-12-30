import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { PlaybackQueue } from "@discordmusic/core/model/playback-queue.js";
import { publicSnapshot } from "@discordmusic/adapters/http/playback-streams.js";
import {
    parsePlayback,
    playbackError,
} from "@discordmusic/web/api/playback.js";
import { youtubeMetadataFailure } from "@discordmusic/adapters/youtube/metadata-failure.js";
import { sessionRequest, sessionTrack } from "../support/session-fixture.js";

const videoId = "hIkeKUVzjdI";
const terminal = `ERROR: [youtube] ${videoId}: Video unavailable. This video is not available`;

function setup(count = 3) {
    return new PlaybackQueue({
        runtimeId: randomUUID(),
        sessionId: randomUUID(),
        guildId: sessionRequest.guildId,
        voiceChannelId: sessionRequest.voiceChannelId,
        first: {
            itemId: randomUUID(),
            trackReference: sessionTrack.trackReference,
            addedBy: {
                userId: sessionRequest.actorId,
                displayName: "Contributor",
            },
        },
        upcoming: Array.from({ length: count - 1 }, () => ({
            itemId: randomUUID(),
            trackReference: sessionTrack.trackReference,
        })),
        tracks: [sessionTrack],
    });
}

describe("confirmed unavailable queue entries", () => {
    it("should_preserve_order_identity_and_contributor_when_preparation_rejects_one_entry", () => {
        //given
        const queue = setup();
        const before = queue.snapshot();

        //when
        expect(queue.unavailable(before.currentItemId)).toBe(true);
        const after = parsePlayback(publicSnapshot(queue.snapshot()));

        //then
        expect(after).toMatchObject({
            state: "transitioning",
            currentItemId: before.upcoming[0]!.itemId,
            positionMs: 0,
            pauseRequested: false,
            queueVersion: before.queueVersion + 1,
            controlVersion: before.controlVersion + 1,
            history: [
                {
                    itemId: before.currentItemId,
                    outcome: "unavailable",
                    positionMs: 0,
                    addedBy: before.currentAddedBy,
                },
            ],
        });
        expect(after.upcoming.map((x) => x.itemId)).toEqual([
            before.upcoming[1]!.itemId,
        ]);
        expect(Object.isFrozen(queue.snapshot().history[0])).toBe(true);
    });
    it("should_finish_finitely_without_duplicate_current_id_when_all_151_entries_are_unavailable", () => {
        //given
        const queue = setup(151);

        //when
        for (let i = 0; i < 151; i++) {
            expect(queue.unavailable(queue.snapshot().currentItemId)).toBe(
                true,
            );
        }

        queue.finish("failed", true, {
            code: "NO_PLAYABLE_TRACKS",
            message: "No playable tracks remain.",
        });
        const result = parsePlayback(publicSnapshot(queue.snapshot()));

        //then
        expect(result.state).toBe("failed");
        expect(result.history).toHaveLength(20);
        expect(result.upcoming).toEqual([]);
        expect(result.history.every((x) => x.outcome === "unavailable")).toBe(
            true,
        );
        expect(
            result.history.some((x) => x.itemId === result.currentItemId),
        ).toBe(false);
        expect(result.cleanupComplete).toBe(true);
        expect(playbackError(result.error!.code)).toContain(
            "не осталось доступных",
        );
    });
    it("should_keep_remaining_queue_when_consecutive_failure_budget_is_exhausted", () => {
        //given
        const queue = setup();
        const before = queue.snapshot();

        //when
        queue.unavailable(before.currentItemId, false);
        //then
        expect(queue.snapshot()).toMatchObject({
            state: "stopping",
            currentItemId: before.currentItemId,
            upcoming: before.upcoming,
            history: [],
        });
    });
    it.each(["playing", "stale", "stopping"])(
        "should_ignore_unavailable_result_when_state_is_%s",
        (condition) => {
            //given
            const queue = setup();

            if (condition === "playing") {
                queue.playing(queue.snapshot().currentItemId);
            }

            if (condition === "stopping") {
                queue.stopping(false);
            }

            const before = queue.snapshot();
            //when
            const accepted = queue.unavailable(
                condition === "stale" ? randomUUID() : before.currentItemId,
            );

            //then
            expect(accepted).toBe(false);
            expect(queue.snapshot()).toBe(before);
        },
    );
    it("should_classify_terminal_provider_message_when_matching_video_is_explicitly_unavailable", () => {
        //given / when / then
        expect(youtubeMetadataFailure(terminal + "\n", videoId)).toBe(
            "SOURCE_VIDEO_UNAVAILABLE",
        );
    });
    it("should_identify_only_matching_unambiguous_age_restrictions", () => {
        //given
        const age = `ERROR: [youtube] ${videoId}: Sign in to confirm your age. This video may be inappropriate for some users.`;

        //when & then
        expect(youtubeMetadataFailure(age, videoId)).toBe(
            "YOUTUBE_AGE_RESTRICTED",
        );
        expect(youtubeMetadataFailure(age, "abcdefghijk")).toBe(
            "SOURCE_PROCESS_FAILED",
        );
        expect(youtubeMetadataFailure(age + "\n" + terminal, videoId)).toBe(
            "SOURCE_PROCESS_FAILED",
        );
        expect(
            youtubeMetadataFailure(age + "\nERROR: HTTP Error 429", videoId),
        ).toBe("SOURCE_PROCESS_FAILED");
    });
    it.each([
        terminal.replace(videoId, "abcdefghijk"),
        terminal + "\nERROR: HTTP Error 429: Too Many Requests",
        "WARNING: " + terminal,
        `ERROR: [youtube] ${videoId}: Sign in to confirm you are not a bot`,
        `ERROR: [youtube] ${videoId}: Video unavailable. Sign in to confirm you are not a bot`,
        `ERROR: [youtube] ${videoId}: Requested format is not available`,
        `ERROR: [youtube] ${videoId}: Connection timed out`,
        `ERROR: [youtube] ${videoId}: Video unavailable. This video is not available; token=secret`,
    ])(
        "should_keep_unknown_or_conflicting_failure_fatal_when_stderr_is_%s",
        (stderr) => {
            //given / when / then
            expect(youtubeMetadataFailure(stderr, videoId)).toBe(
                "SOURCE_PROCESS_FAILED",
            );
        },
    );
    it("should_preserve_pause_intent_when_automatic_preparation_skips_unavailable_entry", () => {
        //given
        const queue = setup();
        const first = queue.snapshot().currentItemId;

        queue.playing(first);
        queue.setPaused(first, queue.snapshot().controlVersion, true);
        queue.complete(first);
        //when
        queue.unavailable(queue.snapshot().currentItemId);
        //then
        expect(queue.snapshot()).toMatchObject({
            state: "transitioning",
            pauseRequested: true,
        });
    });
    it("should_return_to_last_available_history_entry_when_previous_follows_unavailable_record", () => {
        //given
        const queue = setup();
        const first = queue.snapshot();

        queue.playing(first.currentItemId);
        queue.complete(first.currentItemId);
        const unavailable = queue.snapshot().currentItemId;

        queue.unavailable(unavailable);
        queue.playing(queue.snapshot().currentItemId);
        const before = queue.snapshot();
        const returned = randomUUID();
        //when
        const result = queue.previous(
            {
                currentItemId: before.currentItemId,
                expectedQueueVersion: before.queueVersion,
                expectedControlVersion: before.controlVersion,
            },
            randomUUID(),
            returned,
        );

        //then
        expect(result.status).toBe("applied");
        expect(queue.snapshot().currentAddedBy).toEqual(first.currentAddedBy);
        expect(queue.snapshot().history).toMatchObject([
            { itemId: unavailable, outcome: "unavailable" },
        ]);
        expect(queue.snapshot().upcoming[0]!.itemId).toBe(returned);
    });
    it("should_reject_previous_without_mutation_when_history_contains_only_unavailable_entries", () => {
        //given
        const queue = setup(2);

        queue.unavailable(queue.snapshot().currentItemId);
        queue.playing(queue.snapshot().currentItemId);
        const before = queue.snapshot();
        //when
        const result = queue.previous(
            {
                currentItemId: before.currentItemId,
                expectedQueueVersion: before.queueVersion,
                expectedControlVersion: before.controlVersion,
            },
            randomUUID(),
            randomUUID(),
        );

        //then
        expect(result).toEqual({
            status: "rejected",
            code: "NO_PREVIOUS_TRACK",
        });
        expect(queue.snapshot()).toBe(before);
    });
});
