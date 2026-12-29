import { describe, expect, it } from "vitest";

import { createDragScroll } from "@discordmusic/web/features/queue/drag-scroll.js";

describe("queue drag scroll", () => {
    it("should_limit_pending_wheel_motion_even_after_a_burst_or_a_slow_frame", () => {
        //given
        const scroll = createDragScroll(0);

        //when
        for (let i = 0; i < 5; i++) {
            scroll.wheel(120, 200, 400);
        }

        const first = scroll.step(500, 200, 400, 2000);
        const samples = Array.from({ length: 32 }, () =>
            scroll.step(16, 200, 400, 2000),
        );

        //then
        expect(first).toBeGreaterThan(0);
        expect(first).toBeLessThan(22);
        expect(samples).toEqual([...samples].sort((a, b) => a - b));
        expect(samples.at(-1)).toBeCloseTo(88);
    });

    it("should_reverse_immediately_and_stop_with_the_new_delta", () => {
        //given
        const scroll = createDragScroll(100);

        scroll.wheel(600, 200, 400);
        const before = scroll.step(16, 200, 400, 2000);

        //when
        scroll.wheel(-3.5, 200, 400);
        const after = scroll.step(16, 200, 400, 2000);

        //then
        expect(after).toBeLessThan(before);
        expect(scroll.step(16, 200, 400, 2000)).toBeLessThan(after);

        for (let i = 0; i < 20; i++) {
            scroll.step(16, 200, 400, 2000);
        }

        expect(scroll.step(16, 200, 400, 2000)).toBeCloseTo(before - 3.5);
    });

    it("should_resume_edge_motion_only_after_leaving_the_edge_after_wheel_input", () => {
        //given
        const scroll = createDragScroll(100);
        const start = scroll.step(16, 399, 400, 2000);

        //when
        scroll.wheel(-40, 399, 400);

        for (let i = 0; i < 30; i++) {
            scroll.step(16, 399, 400, 2000);
        }

        //then
        expect(start).toBeGreaterThan(100);
        expect(scroll.step(16, 399, 400, 2000)).toBeCloseTo(start - 40);
        expect(scroll.step(16, 200, 400, 2000)).toBeCloseTo(start - 40);
        expect(scroll.step(16, 399, 400, 2000)).toBeGreaterThan(start - 40);
    });

    it("should_discard_remaining_motion_at_both_boundaries", () => {
        //given
        const scroll = createDragScroll(5);

        //when
        scroll.wheel(-120, 60, 120);

        //then
        expect(scroll.step(16, 60, 120, 100)).toBe(0);
        scroll.wheel(120, 60, 120);
        expect(scroll.step(16, 60, 120, 5)).toBe(5);
        expect(scroll.step(16, 60, 120, 100)).toBe(5);
    });
});
