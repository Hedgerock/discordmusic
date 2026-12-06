import { describe, expect, it } from "vitest";

import {
    analyzeSamples,
    featureLimits,
} from "@discordmusic/adapters/audio/audio-features.js";

describe("audio feature calculation", () => {
    it("should_measure_level_and_expected_band_when_bin_aligned_sine_is_analyzed", () => {
        //given
        const samples = Float32Array.from(
            { length: 4800 },
            (_, i) => 0.5 * Math.sin((2 * Math.PI * 468.75 * i) / 48000),
        );
        //when
        const result = analyzeSamples(samples);

        //then
        expect(result.rms).toBe(90);
        expect(result.peak).toBe(128);
        expect(result.bands.indexOf(Math.max(...result.bands))).toBe(6);
        expect(result.bands[6]).toBe(234);
        expect(result.bands).toHaveLength(16);
    });

    it("should_return_zero_features_when_signal_is_silent", () => {
        //given
        const samples = new Float32Array(featureLimits.samples);
        //when
        const result = analyzeSamples(samples);

        //then
        expect(result).toEqual({
            rms: 0,
            peak: 0,
            bands: Array<number>(16).fill(0),
        });
    });

    it("should_exclude_dc_from_spectrum_without_removing_its_level", () => {
        //given
        const samples = new Float32Array(4800).fill(0.25);
        //when
        const result = analyzeSamples(samples);

        //then
        expect(result).toEqual({
            rms: 64,
            peak: 64,
            bands: Array<number>(16).fill(0),
        });
    });

    it.each([NaN, Infinity, -Infinity])(
        "should_reject_nonfinite_pcm_when_value_is_%s",
        (value) => {
            //given
            const samples = new Float32Array(4800);

            samples[0] = value;
            //when & then
            expect(() => analyzeSamples(samples)).toThrow();
        },
    );

    it("should_reject_wrong_block_size_before_analysis", () => {
        //given
        const samples = new Float32Array(4799);

        //when & then
        expect(() => analyzeSamples(samples)).toThrow();
    });
});
