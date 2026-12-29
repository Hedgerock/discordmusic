import { describe, expect, it } from "vitest";

import { PlaybackQueue } from "@discordmusic/core/model/playback-queue.js";
import { sessionTrack } from "../support/session-fixture.js";

const setup = () =>
    new PlaybackQueue({
        runtimeId: "runtime",
        sessionId: "session",
        guildId: "guild",
        voiceChannelId: "voice",
        first: { itemId: "a", trackReference: sessionTrack.trackReference },
        tracks: [sessionTrack],
    });
const transition = (queue: PlaybackQueue) => ({
    currentItemId: queue.snapshot().currentItemId,
    expectedQueueVersion: queue.snapshot().queueVersion,
    expectedControlVersion: queue.snapshot().controlVersion,
});
const add = (queue: PlaybackQueue, id: string) =>
    queue.add(sessionTrack.trackReference, id, queue.snapshot().queueVersion);

describe("pure bounded playback queue", () => {
    it("should_append_batch_once_and_preserve_pause_when_all_items_fit", () => {
        //given
        const queue = setup();

        queue.playing("a");
        queue.setPaused("a", queue.snapshot().controlVersion, true);
        const before = queue.snapshot();
        const items = [
            { itemId: "batch-1", trackReference: sessionTrack.trackReference },
            { itemId: "batch-2", trackReference: sessionTrack.trackReference },
        ];

        //when
        const result = queue.addMany(items, before.queueVersion);

        items[0]!.itemId = "changed-after-call";

        //then
        expect(result.status).toBe("applied");
        expect(queue.snapshot().revision).toBe(before.revision + 1);
        expect(queue.snapshot().queueVersion).toBe(before.queueVersion + 1);
        expect(queue.snapshot().controlVersion).toBe(before.controlVersion);
        expect(queue.snapshot().state).toBe("paused");
        expect(queue.snapshot().pauseRequested).toBe(true);
        expect(queue.snapshot().upcoming.map((item) => item.itemId)).toEqual([
            "batch-1",
            "batch-2",
        ]);
        expect(Object.isFrozen(queue.snapshot().upcoming[0])).toBe(true);
    });
    it("should_allow_new_counts_for_a_repeat_without_replacing_the_current_track", () => {
        //given
        const trackReference = `youtube:abcdefghijk:${"a".repeat(64)}`;
        const track = {
            ...sessionTrack,
            trackReference,
            viewCount: 12,
            likeCount: 2,
        };
        const queue = new PlaybackQueue({
            runtimeId: "runtime",
            sessionId: "session",
            guildId: "guild",
            voiceChannelId: "voice",
            first: { itemId: "a", trackReference },
            tracks: [track],
        });

        queue.playing("a");

        //when
        const result = queue.addMany(
            [{ itemId: "b", trackReference }],
            queue.snapshot().queueVersion,
            [{ ...track, viewCount: 15, likeCount: 3 }],
        );
        const rejected = queue.addMany(
            [{ itemId: "c", trackReference }],
            queue.snapshot().queueVersion,
            [{ ...track, title: "Different title" }],
        );

        //then
        expect(result.status).toBe("applied");
        expect(rejected).toMatchObject({
            status: "rejected",
            code: "TRACK_NOT_ALLOWED",
        });
        expect(queue.snapshot().track).toEqual(track);
        expect(queue.snapshot().tracks).toEqual([track]);
        expect(queue.snapshot().upcoming).toHaveLength(1);
    });
    it("should_reject_whole_batch_when_only_one_slot_remains", () => {
        //given
        const queue = setup();

        for (let index = 0; index < 149; index++) {
            add(queue, `existing-${index}`);
        }

        const before = queue.snapshot();

        //when
        const result = queue.addMany(
            [
                {
                    itemId: "first-new",
                    trackReference: sessionTrack.trackReference,
                },
                {
                    itemId: "second-new",
                    trackReference: sessionTrack.trackReference,
                },
            ],
            before.queueVersion,
        );

        //then
        expect(result).toMatchObject({ code: "QUEUE_FULL" });
        expect(queue.snapshot()).toBe(before);
    });
    it.each(["duplicate", "current", "unknown", "stale"])(
        "should_reject_without_prefix_when_batch_is_%s",
        (condition) => {
            //given
            const queue = setup();
            const before = queue.snapshot();
            const items = [
                { itemId: "new", trackReference: sessionTrack.trackReference },
                {
                    itemId:
                        condition === "current"
                            ? "a"
                            : condition === "duplicate"
                              ? "new"
                              : "other",
                    trackReference:
                        condition === "unknown"
                            ? "audius:unapproved"
                            : sessionTrack.trackReference,
                },
            ];

            //when
            const result = queue.addMany(
                items,
                before.queueVersion + Number(condition === "stale"),
            );

            //then
            expect(result.status).toBe("rejected");
            expect(queue.snapshot()).toBe(before);
        },
    );
    it("should_fill_150_slots_in_one_revision_when_empty_future_queue_accepts_batch", () => {
        //given
        const queue = setup();
        const before = queue.snapshot();

        //when
        const result = queue.addMany(
            Array.from({ length: 150 }, (_, index) => ({
                itemId: `batch-${index}`,
                trackReference: sessionTrack.trackReference,
            })),
            before.queueVersion,
        );

        //then
        expect(result.status).toBe("applied");
        expect(queue.snapshot().upcoming).toHaveLength(150);
        expect(queue.snapshot().queueVersion).toBe(before.queueVersion + 1);
    });
    it.each(["unicode", "escaped"])(
        "should_fit_full_snapshot_when_queue_history_and_metadata_reach_limits_with_%s",
        (encoding) => {
            //given
            const reference = "r".repeat(128);
            const track = {
                ...sessionTrack,
                trackReference: reference,
                title: (encoding === "unicode" ? "я" : "\u0001").repeat(256),
                artist: (encoding === "unicode" ? "界" : "\u0001").repeat(256),
                attribution: (encoding === "unicode" ? "界" : "\u0001").repeat(
                    4096,
                ),
            };
            const queue = new PlaybackQueue({
                runtimeId: "runtime",
                sessionId: "session",
                guildId: "guild",
                voiceChannelId: "voice",
                first: { itemId: "first", trackReference: reference },
                tracks: [track],
            });
            const id = (index: number) => ("item-" + index).padEnd(128, "x");

            for (let i = 0; i < 150; i++) {
                queue.add(reference, id(i), queue.snapshot().queueVersion);
            }

            queue.playing("first");

            //when
            for (let i = 0; i < 20; i++) {
                queue.complete(queue.snapshot().currentItemId);
                queue.playing(queue.snapshot().currentItemId);
            }

            for (let i = 150; i < 170; i++) {
                queue.add(reference, id(i), queue.snapshot().queueVersion);
            }

            //then
            expect(queue.snapshot().upcoming).toHaveLength(150);
            expect(queue.snapshot().history).toHaveLength(20);
            expect(
                Buffer.byteLength(JSON.stringify(queue.snapshot()), "utf8"),
            ).toBeGreaterThan(64 * 1024);
            expect(queue.snapshot().tracks).toHaveLength(1);
            expect(
                Buffer.byteLength(JSON.stringify(queue.snapshot()), "utf8"),
            ).toBeLessThanOrEqual(128 * 1024);
        },
    );

    it("should_keep_distinct_occurrences_and_immutable_snapshots_when_the_same_track_is_added", () => {
        //given
        const queue = setup();
        const previous = queue.snapshot();

        //when
        add(queue, "b");
        add(queue, "c");
        //then
        expect(previous.upcoming).toEqual([]);
        expect(queue.snapshot().upcoming.map((x) => x.itemId)).toEqual([
            "b",
            "c",
        ]);
        expect(queue.snapshot().tracks).toHaveLength(1);
        expect(Object.isFrozen(queue.snapshot().upcoming[0])).toBe(true);
        expect(Object.isFrozen(queue.snapshot().track)).toBe(true);
        expect(queue.add(sessionTrack.trackReference, "a", 3)).toMatchObject({
            code: "INVALID_REQUEST",
        });
    });
    it("should_reject_without_partial_change_when_future_capacity_is_full", () => {
        //given
        const queue = setup();

        for (let i = 0; i < 150; i++) {
            add(queue, "item-" + i);
        }

        const before = queue.snapshot();
        //when
        const result = add(queue, "overflow");

        //then
        expect(result).toMatchObject({ code: "QUEUE_FULL" });
        expect(queue.snapshot()).toBe(before);
    });
    it("should_allow_150_future_entries_in_addition_to_current_when_capacity_is_reached", () => {
        //given
        const queue = setup();

        //when
        for (let index = 0; index < 150; index++) {
            expect(add(queue, "future-" + index).status).toBe("applied");
        }

        //then
        expect(queue.snapshot().upcoming).toHaveLength(150);
        expect(queue.snapshot().currentItemId).toBe("a");
        expect(queue.snapshot().history).toHaveLength(0);
        expect(
            new Set(queue.snapshot().upcoming.map((item) => item.itemId)).size,
        ).toBe(150);
    });
    it("should_allow_one_more_entry_when_item_is_removed_from_full_queue", () => {
        //given
        const queue = setup();

        for (let index = 0; index < 150; index++) {
            add(queue, "future-" + index);
        }

        //when
        queue.remove("future-149", queue.snapshot().queueVersion);
        const result = add(queue, "replacement");

        //then
        expect(result.status).toBe("applied");
        expect(queue.snapshot().upcoming).toHaveLength(150);
        expect(queue.snapshot().upcoming.at(-1)?.itemId).toBe("replacement");
    });
    it("should_move_only_the_named_future_item_when_positions_change", () => {
        //given
        const queue = setup();

        add(queue, "b");
        add(queue, "c");
        add(queue, "d");
        //when
        queue.move("d", "b", 4);
        const reordered = queue.snapshot();

        //then
        expect(reordered.upcoming.map((x) => x.itemId)).toEqual([
            "d",
            "b",
            "c",
        ]);
        expect(queue.move("d", "b", 5).status).toBe("unchanged");
        expect(queue.snapshot()).toBe(reordered);
        expect(queue.move("a", null, 5)).toMatchObject({ code: "STALE_QUEUE" });
        expect(queue.move("b", "b", 5)).toMatchObject({
            code: "INVALID_REQUEST",
        });
        expect(queue.remove("d", 4)).toMatchObject({ code: "STALE_QUEUE" });
        expect(queue.remove("d", 5).status).toBe("applied");
        expect(queue.snapshot().upcoming.map((x) => x.itemId)).toEqual([
            "b",
            "c",
        ]);
    });
    it("should_separate_queue_and_control_versions_when_pause_races_with_a_move", () => {
        //given
        const queue = setup();

        add(queue, "b");
        add(queue, "c");
        queue.playing("a");
        const before = queue.snapshot();

        //when
        queue.setPaused("a", 0, true);
        const result = queue.move("c", "b", before.queueVersion);

        //then
        expect(result.status).toBe("applied");
        expect(queue.snapshot()).toMatchObject({
            state: "paused",
            pauseRequested: true,
            controlVersion: 1,
            queueVersion: 4,
        });
        expect(queue.setPaused("a", 0, true).status).toBe("unchanged");
        queue.setPaused("a", 1, false);
        expect(queue.setPaused("a", 0, true)).toMatchObject({
            code: "STALE_CONTROL",
        });
    });
    it("should_reject_late_events_when_next_already_reserved_a_different_item", () => {
        //given
        const queue = setup();

        add(queue, "b");
        add(queue, "c");
        queue.playing("a");
        queue.position("a", 5_000);
        const command = transition(queue);

        //when
        queue.next(command);
        //then
        expect(queue.snapshot()).toMatchObject({
            currentItemId: "b",
            state: "transitioning",
            positionMs: 0,
        });
        expect(queue.complete("a")).toBe(false);
        expect(queue.playing("a")).toBe(false);
        expect(queue.position("a", 190_000)).toBe(false);
        expect(queue.next(command)).toMatchObject({ code: "STALE_QUEUE" });
        expect(queue.snapshot().upcoming.map((x) => x.itemId)).toEqual(["c"]);
    });
    it("should_return_current_to_the_front_when_previous_consumes_history", () => {
        //given
        const queue = setup();

        add(queue, "b");
        add(queue, "c");
        queue.playing("a");
        queue.complete("a");
        queue.playing("b");
        //when
        const result = queue.previous(transition(queue), "a2", "b2");

        //then
        expect(result.status).toBe("applied");
        expect(queue.snapshot()).toMatchObject({
            currentItemId: "a2",
            positionMs: 0,
            history: [],
        });
        expect(queue.snapshot().upcoming.map((x) => x.itemId)).toEqual([
            "b2",
            "c",
        ]);
        expect(queue.position("b", 7_000)).toBe(false);
    });
    it.each(["next", "previous"] as const)(
        "should_start_selected_item_when_manual_%s_is_requested_on_pause",
        (action) => {
            //given
            const queue = setup();

            add(queue, "b");
            queue.playing("a");

            if (action === "previous") {
                queue.complete("a");
                queue.playing("b");
            }

            const oldItem = queue.snapshot().currentItemId;

            queue.position(oldItem, 8000);
            queue.setPaused(oldItem, queue.snapshot().controlVersion, true);
            const before = queue.snapshot();
            //when
            const result =
                action === "next"
                    ? queue.next(transition(queue))
                    : queue.previous(transition(queue), "replayed", "returned");
            const selected = queue.snapshot().currentItemId;

            //then
            expect(result.status).toBe("applied");
            expect(queue.snapshot()).toMatchObject({
                state: "transitioning",
                pauseRequested: false,
                positionMs: 0,
                controlVersion: before.controlVersion + 1,
                queueVersion: before.queueVersion + 1,
            });
            expect(selected).not.toBe(oldItem);
            expect(queue.prepared(selected)).toBe(true);
            expect(queue.playing(selected)).toBe(true);
            expect(queue.snapshot().state).toBe("playing");
            expect(
                queue.setPaused(oldItem, before.controlVersion, false),
            ).toMatchObject({
                code: "STALE_ITEM",
            });
            expect(
                queue.setPaused(selected, before.controlVersion, true),
            ).toMatchObject({
                code: "STALE_CONTROL",
            });
        },
    );
    it("should_preserve_pause_intent_when_natural_completion_races_with_pause", () => {
        //given
        const queue = setup();

        add(queue, "b");
        queue.playing("a");
        queue.setPaused("a", 0, true);
        //when
        expect(queue.complete("a")).toBe(true);
        queue.prepared("b");
        //then
        expect(queue.snapshot()).toMatchObject({
            state: "paused",
            pauseRequested: true,
            currentItemId: "b",
            positionMs: 0,
        });
        expect(queue.playing("b")).toBe(false);
    });
    it.each(["add", "remove", "move"] as const)(
        "should_keep_pause_and_control_version_when_future_edit_is_%s",
        (action) => {
            //given
            const queue = setup();

            add(queue, "b");
            add(queue, "c");
            queue.playing("a");
            queue.position("a", 4000);
            queue.setPaused("a", 0, true);
            const before = queue.snapshot();
            //when
            const result =
                action === "add"
                    ? add(queue, "d")
                    : action === "remove"
                      ? queue.remove("b", before.queueVersion)
                      : queue.move("c", "b", before.queueVersion);

            //then
            expect(result.status).toBe("applied");
            expect(queue.snapshot()).toMatchObject({
                state: "paused",
                pauseRequested: true,
                currentItemId: "a",
                positionMs: 4000,
                controlVersion: before.controlVersion,
                queueVersion: before.queueVersion + 1,
            });
        },
    );
    it("should_evict_only_oldest_history_when_more_than_twenty_items_advance", () => {
        //given
        const queue = setup();

        for (let i = 0; i < 25; i++) {
            add(queue, "next-" + i);
        }

        queue.playing("a");

        //when
        for (let i = 0; i < 25; i++) {
            queue.complete(queue.snapshot().currentItemId);
            queue.playing(queue.snapshot().currentItemId);
        }

        //then
        expect(queue.snapshot().history).toHaveLength(20);
        expect(queue.snapshot().history[0]?.itemId).toBe("next-4");
        expect(queue.snapshot().history.at(-1)?.itemId).toBe("next-23");
    });
    it("should_not_resurrect_empty_queue_when_completion_wins_late_addition", () => {
        //given
        const queue = setup();

        queue.playing("a");
        //when
        queue.complete("a");
        const result = add(queue, "late");

        queue.finish("completed", true);
        //then
        expect(result).toMatchObject({ code: "PLAYBACK_NOT_READY" });
        expect(queue.snapshot()).toMatchObject({
            state: "completed",
            positionMs: 190_000,
            upcoming: [],
        });
    });
    it("should_retain_unplayed_items_on_failure_and_clear_them_on_explicit_stop", () => {
        //given
        const failed = setup();

        add(failed, "b");
        const stopped = setup();

        add(stopped, "b");
        //when
        failed.stopping(false);
        failed.finish("failed", false, {
            code: "SOURCE_UNAVAILABLE",
            message: "Source unavailable.",
        });
        stopped.stopping(true);
        stopped.finish("stopped", true);
        //then
        expect(failed.snapshot().upcoming.map((x) => x.itemId)).toEqual(["b"]);
        expect(failed.snapshot().error?.code).toBe("SOURCE_UNAVAILABLE");
        expect(stopped.snapshot().upcoming).toEqual([]);
        expect(Object.isFrozen(failed.snapshot().error)).toBe(true);
    });
    it("should_bound_and_freeze_clock_without_revision_changes_when_samples_arrive", () => {
        //given
        const queue = setup();

        queue.playing("a");
        const revision = queue.snapshot().revision;

        //when
        queue.position("a", 4_000);
        queue.position("a", 3_000);
        queue.position("a", NaN);
        queue.setPaused("a", 0, true);
        queue.position("a", 30_000);
        //then
        expect(queue.snapshot().positionMs).toBe(4_000);
        expect(queue.snapshot().revision).toBe(revision + 1);
    });
    it.each([false, true])(
        "should_reject_unavailable_navigation_without_changing_state_when_paused_is_%s",
        (paused) => {
            //given
            const queue = setup();

            queue.playing("a");

            if (paused) {
                queue.setPaused("a", 0, true);
            }

            const before = queue.snapshot();

            //when & then
            expect(queue.next(transition(queue))).toMatchObject({
                code: "NO_NEXT_TRACK",
            });
            expect(
                queue.previous(transition(queue), "new", "returned"),
            ).toMatchObject({
                code: "NO_PREVIOUS_TRACK",
            });
            expect(queue.snapshot()).toBe(before);
        },
    );
    it.each([false, true])(
        "should_reject_previous_atomically_when_returned_current_does_not_fit_and_paused_is_%s",
        (paused) => {
            //given
            const queue = setup();

            add(queue, "b");
            queue.playing("a");
            queue.complete("a");
            queue.playing("b");

            for (let i = 0; i < 150; i++) {
                add(queue, "full-" + i);
            }

            if (paused) {
                queue.setPaused("b", queue.snapshot().controlVersion, true);
            }

            const before = queue.snapshot();
            //when
            const result = queue.previous(transition(queue), "a2", "b2");

            //then
            expect(result).toMatchObject({ code: "QUEUE_FULL" });
            expect(queue.snapshot()).toBe(before);
        },
    );
});

describe("selected occurrence activation", () => {
    it("should_replay_a_completed_occurrence_from_pause_without_consuming_the_future_queue", () => {
        //given
        const queue = setup();

        ["b", "c", "d"].forEach((id) => add(queue, id));
        queue.playing("a");
        queue.complete("a");
        queue.playing("b");
        queue.setPaused("b", queue.snapshot().controlVersion, true);
        const before = queue.snapshot();

        //when
        const result = queue.activate(
            { ...transition(queue), itemId: "a" },
            "a-replay",
        );

        //then
        const after = queue.snapshot();

        expect(result.status).toBe("applied");
        expect(after.currentItemId).toBe("a-replay");
        expect(after.upcoming).toEqual(before.upcoming);
        expect(after.positionMs).toBe(0);
        expect(after.pauseRequested).toBe(false);
        expect(
            after.history.map(({ itemId, outcome }) => [itemId, outcome]),
        ).toEqual([
            ["a", "completed"],
            ["b", "skipped"],
        ]);
        expect(queue.playing("a-replay")).toBe(true);
    });
    it("should_play_only_the_selected_occurrence_from_pause_and_keep_other_items_in_order", () => {
        //given
        const queue = setup();

        ["b", "c", "d"].forEach((id) => add(queue, id));
        queue.playing("a");
        queue.setPaused("a", queue.snapshot().controlVersion, true);
        const before = transition(queue);

        //when
        const result = queue.activate({ ...before, itemId: "c" });

        //then
        expect(result.status).toBe("applied");
        expect(queue.snapshot().currentItemId).toBe("c");
        expect(queue.snapshot().upcoming.map((item) => item.itemId)).toEqual([
            "b",
            "d",
        ]);
        expect(queue.snapshot().pauseRequested).toBe(false);
        expect(
            queue.snapshot().history.map((item) => [item.itemId, item.outcome]),
        ).toEqual([["a", "skipped"]]);
        expect(queue.playing("c")).toBe(true);
        expect(queue.snapshot().state).toBe("playing");
    });
    it("should_reject_stale_activation_without_mutating_the_queue", () => {
        //given
        const queue = setup();

        add(queue, "b");
        queue.playing("a");
        const stale = transition(queue);

        add(queue, "c");
        const before = queue.snapshot();

        //when
        const result = queue.activate({ ...stale, itemId: "b" });

        //then
        expect(result).toMatchObject({ code: "STALE_QUEUE" });
        expect(queue.snapshot()).toEqual(before);
    });
});
