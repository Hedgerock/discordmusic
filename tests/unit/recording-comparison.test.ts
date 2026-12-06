import { describe, expect, it } from "vitest";

import {
    assessRecording,
    normalizeRecordingText,
    recordingTitle,
} from "@discordmusic/core/model/recording-comparison.js";

const expected = {
    title: "Secret of the Forest",
    artist: "Purrple Cat",
    durationSeconds: 190,
};

describe("recording metadata comparison", () => {
    it("should_align_metadata_when_cosmetic_labels_and_matching_artist_prefix_are_removed", () => {
        //given
        const candidate = {
            ...expected,
            title: "Purrple Cat – SECRET OF THE FOREST [Official Audio]",
            durationSeconds: 191,
        };

        //when
        const result = assessRecording(expected, candidate);

        //then
        expect(result).toEqual({
            status: "metadata_aligned",
            titleMatches: true,
            artistMatches: true,
            durationDifferenceSeconds: 1,
            reasons: [],
        });
    });

    it.each([
        "Live",
        "Remix",
        "Cover",
        "Acoustic",
        "Instrumental",
        "Remastered",
        "Extended",
        "Sped Up",
    ])("should_preserve_version_difference_when_candidate_is_%s", (version) => {
        //given
        const candidate = {
            ...expected,
            title: `${expected.title} (${version})`,
        };

        //when
        const result = assessRecording(expected, candidate);

        //then
        expect(result).toMatchObject({
            status: "metadata_mismatch",
            titleMatches: false,
            reasons: ["title_differs"],
        });
    });

    it("should_reject_artist_equality_when_only_the_song_title_matches", () => {
        //given
        const source = {
            title: "Голос",
            artist: "Filipp Kirkorov",
            durationSeconds: 116,
        };
        const candidate = { ...source, artist: "Turbo prod." };

        //when
        const result = assessRecording(source, candidate);

        //then
        expect(result).toMatchObject({
            status: "metadata_mismatch",
            titleMatches: true,
            artistMatches: false,
            reasons: ["artist_differs"],
        });
    });

    it("should_retain_review_when_source_artist_is_not_known", () => {
        //given
        const source = { ...expected, artist: null };

        //when
        const result = assessRecording(source, expected);

        //then
        expect(result).toMatchObject({
            status: "needs_review",
            artistMatches: null,
            reasons: ["artist_unknown"],
        });
    });

    it.each([null, NaN, Infinity, 0])(
        "should_retain_review_when_duration_is_%s",
        (durationSeconds) => {
            //given
            const source = { ...expected, durationSeconds };

            //when
            const result = assessRecording(source, expected);

            //then
            expect(result).toMatchObject({
                status: "needs_review",
                durationDifferenceSeconds: null,
                reasons: ["duration_unknown"],
            });
        },
    );

    it.each([187, 193])(
        "should_allow_metadata_tolerance_when_candidate_duration_is_%s",
        (durationSeconds) => {
            //given
            const candidate = { ...expected, durationSeconds };

            //when
            const result = assessRecording(expected, candidate);

            //then
            expect(result.status).toBe("metadata_aligned");
        },
    );

    it.each([186, 194])(
        "should_report_duration_difference_when_candidate_duration_is_%s",
        (durationSeconds) => {
            //given
            const candidate = { ...expected, durationSeconds };

            //when
            const result = assessRecording(expected, candidate);

            //then
            expect(result).toMatchObject({
                status: "metadata_mismatch",
                reasons: ["duration_differs"],
            });
        },
    );

    it("should_normalize_unicode_composition_when_display_forms_differ", () => {
        //given
        const values = ["Голосуй", "Голосуй"];

        //when
        const result = values.map(normalizeRecordingText);

        //then
        expect(result[0]).toBe(result[1]);
    });

    it("should_preserve_meaningful_suffix_when_the_uploader_is_not_the_claimed_artist", () => {
        //given
        const title = "Galibri & Mavik - Федерико Феллини";

        //when
        const result = recordingTitle(title, "Vlad");

        //then
        expect(result).toBe(title);
        expect(
            recordingTitle("ADDICT (Music Video) - HAZBIN HOTEL", null),
        ).toBe("ADDICT - HAZBIN HOTEL");
    });
});
