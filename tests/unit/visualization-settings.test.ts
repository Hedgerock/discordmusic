import { describe, expect, it } from "vitest";

import {
    defaultVisualSettings,
    loadVisualSettings,
    parseVisualSettings,
    saveVisualSettings,
    visualCanvasSize,
} from "@discordmusic/web/features/visualization/visualization-settings.js";

describe("local visualization settings and Canvas budget", () => {
    it.each([
        null,
        "broken",
        "null",
        "[]",
        "{}",
        '{"view":"other"}',
        JSON.stringify({ view: "tunnel", color: "red", autoColor: true }),
        "x".repeat(257),
    ])("should_use_safe_defaults_when_storage_value_is_%s", (value) => {
        //given & when
        const settings = parseVisualSettings(value);

        //then
        expect(settings).toEqual(defaultVisualSettings);
    });
    it("should_save_only_display_preferences_when_storage_is_available", () => {
        //given
        let stored = "";
        const storage = {
            getItem: () => stored,
            setItem: (_key: string, value: string) => {
                stored = value;
            },
        };

        //when
        saveVisualSettings(storage, {
            view: "ordinary",
            color: "#AABBCC",
            autoColor: true,
        });
        //then
        expect(loadVisualSettings(storage)).toEqual({
            view: "ordinary",
            color: "#aabbcc",
            autoColor: true,
        });
        expect(Object.keys(JSON.parse(stored) as object).sort()).toEqual([
            "autoColor",
            "color",
            "view",
        ]);
    });
    it("should_keep_memory_defaults_and_allow_user_actions_when_storage_access_throws", () => {
        //given
        const storage = {
            getItem: () => {
                throw new Error("blocked");
            },
            setItem: () => {
                throw new Error("quota");
            },
        };

        //when & then
        expect(loadVisualSettings(storage)).toEqual(defaultVisualSettings);
        expect(() =>
            saveVisualSettings(storage, {
                ...defaultVisualSettings,
                autoColor: true,
            }),
        ).not.toThrow();
    });
    it.each([
        [1920, 1080, 3],
        [320, 200, 2],
        [500, 500, 2],
        [400, 200, 1],
    ])(
        "should_bound_pixels_and_preserve_aspect_when_css_size_is_%j",
        (width, height, dpr) => {
            //given & when
            const size = visualCanvasSize(width!, height!, dpr!);

            //then
            expect(size.width).toBeLessThanOrEqual(1280);
            expect(size.height).toBeLessThanOrEqual(720);
            expect(size.width / width!).toBeLessThanOrEqual(1.5);
            expect(
                Math.abs(size.width / size.height - width! / height!),
            ).toBeLessThan(0.01);
        },
    );
    it.each([
        [0, 0],
        [Infinity, 500],
    ])(
        "should_use_minimum_buffer_when_layout_size_is_invalid_%j",
        (width, height) => {
            //given & when
            const size = visualCanvasSize(width!, height!, 1);

            //then
            expect(size).toEqual({ width: 1, height: 1 });
        },
    );
});
