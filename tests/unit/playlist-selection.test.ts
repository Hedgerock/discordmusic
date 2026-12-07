import { describe, expect, it } from "vitest";

import {
    parsePlaylistSelection,
    selectPlaylistItems,
} from "@discordmusic/adapters/catalog/playlist-selection.js";
import { playlistPlan, playlistSelection } from "../support/playlist-plan.js";

describe("selected playlist occurrences", () => {
    it.each([
        null,
        [],
        Array(6).fill(playlistSelection[0]),
        [playlistSelection[0], playlistSelection[0]],
        [{ position: -1, videoId: "jE0zl_cQnQY" }],
        [{ position: 0, videoId: null }],
        [{ position: 0, videoId: "bad" }],
        [{ position: 0, videoId: "jE0zl_cQnQY", trackReference: "untrusted" }],
    ])("should_reject_before_selection_when_input_is_invalid_%#", (input) => {
        //given & when
        const parse = () => parsePlaylistSelection(input);

        //then
        expect(parse).toThrow("INVALID_REQUEST");
    });
    it("should_copy_and_freeze_selection_when_caller_changes_input", () => {
        //given
        const input = playlistSelection.map((item) => ({ ...item }));

        //when
        const selected = parsePlaylistSelection(input);

        input[0]!.position = 99;
        input.length = 0;

        //then
        expect(selected).toEqual(playlistSelection);
        expect(Object.isFrozen(selected)).toBe(true);
        expect(Object.isFrozen(selected[0])).toBe(true);
    });
    it("should_use_source_order_and_distinct_occurrences_when_client_order_is_reversed", () => {
        //given
        const plan = {
            ...playlistPlan,
            items: playlistPlan.items.map((item) =>
                item.status === "admitted"
                    ? {
                          ...item,
                          trackReference: `audius:position${item.position}`,
                      }
                    : item,
            ),
        };

        //when
        const selected = selectPlaylistItems(
            plan,
            [...playlistSelection].reverse(),
        );

        //then
        expect(selected.trackReferences).toEqual([
            "audius:position0",
            "audius:position2",
        ]);
        expect(selected.batchKey).toBe(
            selectPlaylistItems(plan, playlistSelection).batchKey,
        );
        expect(selected.batchKey).not.toBe(
            selectPlaylistItems(
                { ...plan, playlistId: "PLanother12345" },
                playlistSelection,
            ).batchKey,
        );
    });
    it("should_reject_whole_selection_when_source_position_changed", () => {
        //given
        const plan = {
            ...playlistPlan,
            items: playlistPlan.items.map((item) =>
                item.position === 2
                    ? { ...item, videoId: "different01" }
                    : item,
            ),
        };

        //when
        const selected = () => selectPlaylistItems(plan, playlistSelection);

        //then
        expect(selected).toThrow("PLAYLIST_CHANGED");
    });
    it("should_reject_whole_selection_when_one_item_is_unavailable", () => {
        //given
        const selected = [
            ...playlistSelection,
            { position: 1, videoId: "unknown0001" },
        ];

        //when
        const select = () => selectPlaylistItems(playlistPlan, selected);

        //then
        expect(select).toThrow("PLAYLIST_ITEM_UNAVAILABLE");
    });
    it("should_reject_ambiguous_positions_when_fresh_plan_has_duplicates", () => {
        //given
        const plan = {
            ...playlistPlan,
            items: [...playlistPlan.items, playlistPlan.items[0]!],
        };

        //when
        const select = () => selectPlaylistItems(plan, playlistSelection);

        //then
        expect(select).toThrow("PLAYLIST_CHANGED");
    });
});
