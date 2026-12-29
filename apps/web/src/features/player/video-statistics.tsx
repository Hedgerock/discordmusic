import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { playerMessages } from "@discordmusic/web/i18n/player-messages";
import type { BrowserTrack } from "@discordmusic/web/api/playback";

function numberFormat(language: string) {
    return {
        short: new Intl.NumberFormat(language, {
            notation: "compact",
            maximumFractionDigits: 1,
        }),
        full: new Intl.NumberFormat(language),
    };
}

const formats = { ru: numberFormat("ru-RU"), en: numberFormat("en-US") };

export default function VideoStatistics({
    track,
}: {
    readonly track: BrowserTrack;
}) {
    const { locale } = useLocale();

    if (
        !track.trackReference.startsWith("youtube:") ||
        (track.viewCount === undefined && track.likeCount === undefined)
    ) {
        return null;
    }

    const t = playerMessages[locale];
    const format = formats[locale];

    return (
        <div className="video-stats" lang={locale}>
            {(["views", "likes"] as const).map((kind) => {
                const count =
                    kind === "views" ? track.viewCount : track.likeCount;

                if (count === undefined) {
                    return null;
                }

                const label = `${t[kind]}: ${format.full.format(count)}`;

                return (
                    <span
                        key={kind}
                        title={label}
                        role="img"
                        aria-label={label}
                    >
                        <svg
                            width="18"
                            height="18"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.7"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                        >
                            {kind === "views" ? (
                                <>
                                    <path d="M1.5 12S5 5 12 5s10.5 7 10.5 7S19 19 12 19 1.5 12 1.5 12Z" />
                                    <circle cx="12" cy="12" r="3" />
                                </>
                            ) : (
                                <path d="M7 10H3v11h4zM7 10c3-2 4-4 5-8 2 0 3 1 3 3l-1 4h5a2 2 0 0 1 2 2.5l-1.7 7.8A2.2 2.2 0 0 1 17 21H7" />
                            )}
                        </svg>
                        {format.short.format(count)}
                    </span>
                );
            })}
        </div>
    );
}
