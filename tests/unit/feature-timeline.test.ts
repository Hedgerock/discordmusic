import { describe, expect, it } from "vitest";

import { FeatureTimeline } from "@discordmusic/adapters/audio/feature-timeline.js";

const level = { rms: 30, peak: 90, bands: Array<number>(16).fill(40) };

describe("bounded audio feature timeline", () => {
    it("should_select_only_consumed_audio_when_analysis_is_ahead", () => {
        //given
        const timeline = new FeatureTimeline();

        timeline.append(1, level);
        timeline.append(2, level);
        timeline.append(10, level);
        //when
        const future = timeline.select(99);
        const current = timeline.select(237);

        //then
        expect(future).toBeNull();
        expect(current).toEqual({
            sequence: 2,
            positionMs: 200,
            playbackPositionMs: 237,
            ...level,
        });
        expect(timeline.select(451)).toBeNull();
        expect(timeline.select(1000)?.sequence).toBe(10);
    });

    it("should_retain_last_frame_at_inclusive_age_boundary", () => {
        //given
        const timeline = new FeatureTimeline();

        timeline.append(1, level);
        //when & then
        expect(timeline.select(350)?.sequence).toBe(1);
        expect(timeline.select(351)).toBeNull();
    });

    it("should_bound_storage_when_last_supported_frame_is_written", () => {
        //given
        const timeline = new FeatureTimeline();

        //when
        timeline.append(6000, level);
        //then
        expect(timeline.byteLength).toBe(192000);
        expect(timeline.select(600000)?.sequence).toBe(6000);
        expect(() => timeline.append(6001, level)).toThrow();
    });

    it("should_reject_bad_worker_results_without_overwriting_a_valid_frame", () => {
        //given
        const timeline = new FeatureTimeline();

        timeline.append(1, level);
        //when & then
        expect(() => timeline.append(2, { ...level, bands: [900] })).toThrow();
        expect(() =>
            timeline.append(2, { ...level, bands: Array<number>(16) }),
        ).toThrow();
        expect(() => timeline.append(1, level)).toThrow();
        expect(timeline.select(200)?.sequence).toBe(1);
    });
});
