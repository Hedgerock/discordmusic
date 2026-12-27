import { describe, expect, it } from "vitest";

import { roomError } from "@discordmusic/web/i18n/room-messages.js";
import {
    playbackError,
    upcomingQueueLimit,
} from "@discordmusic/web/api/playback.js";
import { resolveLocale } from "@discordmusic/web/i18n/locale.js";

describe("browser locale", () => {
    it.each([
        ["ru", ["en-GB"], "ru"],
        ["en", ["ru-RU"], "en"],
        [null, ["uk-UA", "EN-us", "ru"], "en"],
        ["invalid", ["ru-KZ", "en-GB"], "ru"],
        ["en-US", ["ru"], "ru"],
        [null, ["en_invalid", "fr"], "ru"],
        [null, [], "ru"],
    ] as const)(
        "should_resolve_locale_with_preference_%s_and_languages_%j",
        (preference, languages, expected) => {
            //when
            const result = resolveLocale(preference, languages);

            //then
            expect(result).toBe(expected);
        },
    );
});

describe("localized room and playback feedback", () => {
    it.each(["PRIVATE_UNKNOWN", "constructor", "__proto__"])(
        "should_fall_back_to_safe_text_for_unknown_error_%s",
        (code) => {
            for (const locale of ["ru", "en"] as const) {
                expect(roomError(code, locale, true)).toBe(
                    roomError("REQUEST_FAILED", locale),
                );
                expect(playbackError(code, locale)).toBe(
                    playbackError("REQUEST_FAILED", locale),
                );
            }
        },
    );
    it("should_use_the_same_queue_limit_and_translate_errors_in_both_languages", () => {
        expect(playbackError("QUEUE_FULL", "ru")).toContain(
            String(upcomingQueueLimit),
        );
        expect(playbackError("QUEUE_FULL", "en")).toContain(
            String(upcomingQueueLimit),
        );
        expect(playbackError("SOURCE_UNAVAILABLE", "en")).toBe(
            "The track source is temporarily unavailable.",
        );
        expect(playbackError("SOURCE_UNAVAILABLE", "ru")).toBe(
            "Источник трека временно недоступен.",
        );
    });
});
