import { describe, expect, it, vi } from "vitest";

import {
    counterDelta,
    distribution,
    setting,
} from "../../profiles/support/report.js";
import { processSample } from "../../profiles/support/process-sampler.js";

describe("profile observations", () => {
    it("should_preserve_zero_and_missing_samples_when_summarizing_raw_values", () => {
        //given
        const input = [100, 0, 20, 10];
        //when
        const summary = distribution(input);

        //then
        expect(summary).toEqual({
            count: 4,
            minimum: 0,
            median: 10,
            p95: 100,
            maximum: 100,
        });
        expect(input).toEqual([100, 0, 20, 10]);
        expect(distribution([])).toEqual({
            count: 0,
            minimum: null,
            median: null,
            p95: null,
            maximum: null,
        });
    });
    it("should_report_core_equivalent_cpu_when_more_than_one_thread_is_active", () => {
        //given
        const before = 40;
        //when
        const cpu = counterDelta(before, 290, 100);

        //then
        expect(cpu).toEqual({ usedMs: 250, oneCorePercent: 250 });
        expect(() => counterDelta(100, 20, 100)).toThrow();
        expect(() => counterDelta(0, 10, 0)).toThrow();
        expect(() => distribution([NaN])).toThrow();
    });
    it("should_reject_unbounded_or_malformed_settings_when_profiling_is_requested", () => {
        //given
        vi.stubEnv("PROFILE_REPEATS", "3");

        try {
            //when
            expect(setting("PROFILE_REPEATS", 3, 2, 5)).toBe(3);

            //then
            for (const value of [
                "0",
                "6",
                "2.5",
                "2seconds",
                "Infinity",
                "-3",
                "",
            ]) {
                vi.stubEnv("PROFILE_REPEATS", value);
                expect(() => setting("PROFILE_REPEATS", 3, 2, 5)).toThrow(
                    "PROFILE_REPEATS",
                );
            }
        } finally {
            vi.unstubAllEnvs();
        }
    });
    it("should_strip_extra_fields_and_reject_invalid_counters_when_reading_os_samples", () => {
        //given
        const sample = {
            kind: "sample",
            ended: true,
            cpuMs: 31.25,
            workingSetBytes: null,
            privateBytes: null,
        };
        //when
        const accepted = processSample({
            ...sample,
            commandLine: "not retained",
        });

        //then
        expect(accepted).toEqual(sample);

        for (const value of [
            null,
            {},
            { ...sample, cpuMs: -1 },
            { ...sample, ended: 1 },
            { ...sample, privateBytes: "1" },
        ]) {
            expect(() => processSample(value)).toThrow();
        }
    });
});
