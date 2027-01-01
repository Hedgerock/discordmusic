import type { Locale } from "@discordmusic/web/i18n/locale";

export function quotaShare(units: number, limit: number, locale: Locale) {
    const ratio = units / limit;
    const percent = new Intl.NumberFormat(locale, {
        style: "percent",
        maximumFractionDigits: 2,
    });

    // Preserve the difference between a tiny charge and zero, and the 100% boundary.
    if (units > 0 && ratio < 0.0001) {
        return "<" + percent.format(0.0001);
    }

    if (ratio !== 1 && percent.format(ratio) === percent.format(1)) {
        return (ratio < 1 ? "<" : ">") + percent.format(1);
    }

    return percent.format(ratio);
}
