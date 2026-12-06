import { describe, expect, it } from "vitest";

import {
    assessAndRankCandidates,
    probeSearchPlan,
} from "@discordmusic/adapters/catalog/probe-search.js";
import { youtubeDurationSeconds } from "@discordmusic/adapters/catalog/youtube-playlist.js";
import type { AudiusCandidate } from "@discordmusic/adapters/catalog/audius-candidates.js";

describe("bounded recording search plan", () => {
    it("should_use_topic_hint_and_one_fallback_when_topic_suffix_is_present", () => {
        //given
        const title = "Голос [Official Audio]";

        //when
        const result = probeSearchPlan(title, "Filipp Kirkorov - Topic");

        //then
        expect(result).toEqual({
            artistHint: "Filipp Kirkorov",
            queries: ["Filipp Kirkorov Голос", "Голос"],
        });
    });

    it.each(["Vivziepop", "Artist - Topic Fan", null])(
        "should_keep_artist_unknown_when_channel_is_%s",
        (channel) => {
            //given
            const title = "ADDICT (Music Video) - HAZBIN HOTEL";

            //when
            const result = probeSearchPlan(title, channel);

            //then
            expect(result).toEqual({
                artistHint: null,
                queries: ["ADDICT - HAZBIN HOTEL", title],
            });
        },
    );

    it("should_avoid_repeated_queries_when_normalization_leaves_the_title_unchanged", () => {
        //given
        const title = "Song (Remix)";

        //when
        const result = probeSearchPlan(title, "A channel");

        //then
        expect(result.queries).toEqual([title]);
    });

    it("should_preserve_a_search_when_title_has_no_letters_or_digits", () => {
        //given
        const title = "...";

        //when
        const result = probeSearchPlan(title, null);

        //then
        expect(result.queries).toEqual(["..."]);
    });

    it("should_rank_aligned_metadata_first_without_removing_review_requirement", () => {
        //given
        const expected = {
            title: "Голос",
            artist: "Filipp Kirkorov",
            durationSeconds: 190,
        };
        const candidate = (
            id: string,
            artist: string,
            durationSeconds: number,
        ): AudiusCandidate => ({
            id,
            title: "Голос",
            artist,
            durationSeconds,
            page: `https://audius.co/artist/${id}`,
            license: null,
            isrc: null,
            apiStreamable: true,
            reviewRequired: true,
        });
        const candidates = [
            candidate("wrong", "Turbo prod.", 190),
            candidate("late", expected.artist, 240),
            candidate("aligned", expected.artist, 190),
        ];

        //when
        const result = assessAndRankCandidates(expected, candidates);

        //then
        expect(result[0]).toMatchObject({
            id: "aligned",
            reviewRequired: true,
            assessment: { status: "metadata_aligned" },
        });
        expect(result.every((item) => item.reviewRequired)).toBe(true);
        expect(candidates.map((item) => item.id)).toEqual([
            "wrong",
            "late",
            "aligned",
        ]);
    });
});

describe("YouTube ISO duration", () => {
    it.each([
        ["PT3M10S", 190],
        ["PT190S", 190],
        ["PT1H2M3S", 3723],
        ["P1DT2H3M4S", 93784],
        ["P1D", 86400],
        ["PT1.5S", 1.5],
    ])("should_read_duration_when_iso_value_is_%s", (value, seconds) => {
        //given
        //when
        const result = youtubeDurationSeconds(value);

        //then
        expect(result).toBe(seconds);
    });

    it.each([
        undefined,
        null,
        "",
        "P",
        "PT",
        "P1DT",
        "PT0S",
        "PT-3S",
        "P1Y",
        "3:10",
        190,
    ])("should_keep_duration_unknown_when_value_is_%s", (value) => {
        //given
        //when
        const result = youtubeDurationSeconds(value);

        //then
        expect(result).toBeNull();
    });
});
