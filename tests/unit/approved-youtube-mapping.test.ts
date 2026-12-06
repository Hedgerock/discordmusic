import { describe, expect, it } from "vitest";

import {
    approvedYoutubeMapping,
    mapApprovedYoutubeItem,
} from "@discordmusic/adapters/catalog/approved-youtube-mapping.js";
import type { YoutubeProbeItem } from "@discordmusic/adapters/catalog/youtube-playlist.js";

const item: YoutubeProbeItem = {
    position: 0,
    videoId: "jE0zl_cQnQY",
    title: "Secret of the Forest",
    channel: "Purrple Cat - Topic",
    available: true,
    durationSeconds: 191,
};

describe("explicit YouTube to approved Audius binding", () => {
    it("should_admit_the_pinned_reference_when_reviewed_video_and_metadata_agree", () => {
        //given
        //when
        const result = mapApprovedYoutubeItem(item);

        //then
        expect(result).toEqual({
            position: 0,
            videoId: item.videoId,
            title: item.title,
            status: "admitted",
            trackReference: "audius:B0aN9",
        });
        expect(Object.isFrozen(approvedYoutubeMapping)).toBe(true);
    });

    it("should_reject_another_video_when_all_recording_metadata_is_identical", () => {
        //given
        const unreviewed = { ...item, videoId: "abcdefghijk" };

        //when
        const result = mapApprovedYoutubeItem(unreviewed);

        //then
        expect(result).toMatchObject({
            status: "unavailable",
            code: "UNMAPPED_VIDEO",
        });
    });

    it("should_use_explicit_video_binding_when_mutable_channel_display_name_changes", () => {
        //given
        const renamed = { ...item, channel: "Purrple Cat" };

        //when
        const result = mapApprovedYoutubeItem(renamed);

        //then
        expect(result.status).toBe("admitted");
    });

    it("should_reject_known_video_when_youtube_metadata_is_unavailable", () => {
        //given
        const hidden = { ...item, available: false };

        //when
        const result = mapApprovedYoutubeItem(hidden);

        //then
        expect(result).toMatchObject({ code: "YOUTUBE_VIDEO_UNAVAILABLE" });
    });

    it.each([
        "Other song",
        "Secret of the Forest (Remix)",
        "Secret of the Forest (Live)",
    ])("should_reject_mapped_title_drift_when_title_is_%s", (title) => {
        //given
        //when
        const result = mapApprovedYoutubeItem({ ...item, title });

        //then
        expect(result).toMatchObject({ code: "MAPPED_TITLE_CHANGED" });
    });

    it.each([null, 0, NaN, Infinity])(
        "should_reject_unknown_mapped_duration_when_value_is_%s",
        (durationSeconds) => {
            //given
            //when
            const result = mapApprovedYoutubeItem({ ...item, durationSeconds });

            //then
            expect(result).toMatchObject({ code: "MAPPED_DURATION_UNKNOWN" });
        },
    );

    it.each([186, 194])(
        "should_reject_duration_drift_when_seconds_are_%s",
        (durationSeconds) => {
            //given
            //when
            const result = mapApprovedYoutubeItem({ ...item, durationSeconds });

            //then
            expect(result).toMatchObject({ code: "MAPPED_DURATION_CHANGED" });
        },
    );

    it.each([187, 193])(
        "should_keep_documented_tolerance_when_seconds_are_%s",
        (durationSeconds) => {
            //given
            //when
            const result = mapApprovedYoutubeItem({ ...item, durationSeconds });

            //then
            expect(result.status).toBe("admitted");
        },
    );
});
