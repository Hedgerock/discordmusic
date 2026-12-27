export type Locale = "ru" | "en";

export const localeKey = "discord-music:locale:v1";

export function resolveLocale(
    preference: unknown,
    languages: readonly string[],
): Locale {
    if (preference === "ru" || preference === "en") {
        return preference;
    }

    for (const tag of languages) {
        try {
            const { language } = new Intl.Locale(tag);

            if (language === "ru" || language === "en") {
                return language;
            }
        } catch {
            // Ignore malformed preferences and try the next language.
        }
    }

    return "ru";
}
