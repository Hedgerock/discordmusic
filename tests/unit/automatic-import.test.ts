import { describe, expect, it } from "vitest";

import {
    automaticImport,
    sameImportContext,
} from "@discordmusic/web/lib/automatic-import.js";
import type { BrowserPlayback } from "@discordmusic/web/lib/playback.js";
import type { BrowserPlaylistPreview } from "@discordmusic/web/lib/playlist-preview.js";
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
