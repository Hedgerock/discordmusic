import { describe, expect, it } from "vitest";

import {
    automaticImport,
    canStartPlaylist,
    importCapacity,
    sameImportContext,
    selectedPlaylistItems,
} from "@discordmusic/web/features/playlist/automatic-import.js";
import type { BrowserPlayback } from "@discordmusic/web/api/playback.js";
import type { BrowserPlaylistPreview } from "@discordmusic/web/api/playlist-preview.js";
import { sessionTrack } from "../support/session-fixture.js";

const preview: BrowserPlaylistPreview = {
    schema: 2,
    provider: "youtube",
    playlistId: "PLtest123456",
    limit: 50,
    hasMore: false,
    items: [
        {
            position: 0,
            videoId: "abcdefghijk",
            title: "First",
            status: "admitted",
            trackReference: sessionTrack.trackReference,
        },
        {
            position: 1,
            videoId: null,
            title: "Unavailable",
            status: "unavailable",
            code: "YOUTUBE_VIDEO_UNAVAILABLE",
        },
        {
            position: 2,
            videoId: "lmnopqrstuv",
            title: "Repeat",
            status: "admitted",
            trackReference: sessionTrack.trackReference,
        },
        {
            position: 3,
            videoId: "12345678901",
            title: "Third",
            status: "admitted",
            trackReference: sessionTrack.trackReference,
        },
    ],
};
const playback = (
    count: number,
    state: BrowserPlayback["state"] = "playing",
): BrowserPlayback => ({
    runtimeId: "runtime",
    guildId: "guild",
    revision: 1,
    controlVersion: 0,
    currentItemId: "first",
    queueVersion: 1,
    pauseRequested: state === "paused",
    upcoming: Array.from({ length: count }, (_, index) => ({
        itemId: `item-${index}`,
        trackReference: sessionTrack.trackReference,
    })),
    history: [],
    tracks: [sessionTrack],
    positionMs: 0,
    state,
    sessionId: "session",
    voiceChannelId: "voice",
    track: sessionTrack,
    error: null,
    cleanupComplete: null,
});

describe("automatic import capacity and context", () => {
    it("should_share_start_and_capacity_rules_with_manual_selection", () => {
        //given
        const stopped = { ...playback(0, "stopped"), cleanupComplete: true };

        //when & then
        expect(canStartPlaylist(stopped, "voice")).toBe(true);
        expect(canStartPlaylist(stopped, "")).toBe(false);
        expect(
            canStartPlaylist({ ...stopped, cleanupComplete: false }, "voice"),
        ).toBe(false);
        expect(importCapacity(stopped, 150)).toBe(151);
        expect(importCapacity(playback(148, "paused"), 150)).toBe(2);
    });
    it("should_keep_source_order_and_admitted_references_when_selection_is_unordered", () => {
        //given / when
        const items = selectedPlaylistItems(
            { ...preview, previewId: "preview" },
            [2, 1, 0, 2],
        );

        //then
        expect(items).toEqual([
            {
                position: 0,
                videoId: "abcdefghijk",
                trackReference: sessionTrack.trackReference,
            },
            {
                position: 2,
                videoId: "lmnopqrstuv",
                trackReference: sessionTrack.trackReference,
            },
        ]);
        expect(selectedPlaylistItems(preview, [0])[0]).not.toHaveProperty(
            "trackReference",
        );
    });
    it("should_select_ordered_available_prefix_and_report_remainder_when_only_two_slots_remain", () => {
        //given
        const current = playback(148);
        //when
        const plan = automaticImport(preview, current, 150);

        //then
        expect(plan.selected).toEqual([0, 2]);
        expect(plan.excluded.map((item) => item.title)).toEqual(["Third"]);
        expect(current.upcoming).toHaveLength(148);
    });
    it("should_preserve_intentional_duplicates_when_all_available_items_fit", () => {
        //given / when
        const plan = automaticImport(preview, playback(0, "paused"), 150);

        //then
        expect(plan.selected).toEqual([0, 2, 3]);
        expect(plan.excluded).toEqual([]);
    });
    it("should_report_every_available_item_without_selecting_when_queue_is_full", () => {
        //given / when
        const plan = automaticImport(preview, playback(150), 150);

        //then
        expect(plan.selected).toEqual([]);
        expect(plan.excluded.map((item) => item.position)).toEqual([0, 2, 3]);
    });
    it("should_reject_automatic_continuation_when_search_outlives_queue_or_runtime", () => {
        //given
        const origin = playback(0);

        //when / then
        expect(sameImportContext(origin, { ...origin, state: "stopped" })).toBe(
            false,
        );
        expect(
            sameImportContext(origin, { ...origin, runtimeId: "other" }),
        ).toBe(false);
        expect(
            sameImportContext(origin, { ...origin, sessionId: "other" }),
        ).toBe(false);
        expect(
            sameImportContext(origin, {
                ...origin,
                state: "paused",
                revision: 20,
            }),
        ).toBe(true);
        expect(sameImportContext(null, origin)).toBe(false);
    });
});
