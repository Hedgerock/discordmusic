import { describe, expect, it } from "vitest";

import { resolveLocale } from "@discordmusic/web/lib/locale.js";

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
