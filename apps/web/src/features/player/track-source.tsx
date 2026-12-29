import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { playerMessages } from "@discordmusic/web/i18n/player-messages";
import { TooltipLink } from "@discordmusic/web/ui/tooltip-button";
import type { BrowserTrack } from "@discordmusic/web/api/playback";

function ExternalIcon() {
    return (
        <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
        >
            <path
                d="M6 3H3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-3M8 8l6-6m-5 0h5v5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

export function TrackArtist({
    track,
    className,
}: {
    readonly track: BrowserTrack;
    readonly className: string;
}) {
    const { locale } = useLocale();

    const t = playerMessages[locale];
    const id = track.sourceChannelId;

    if (
        !track.trackReference.startsWith("youtube:") ||
        !id ||
        !/^UC[\w-]{22}$/.test(id)
    ) {
        return (
            <p className={className} title={track.artist}>
                {track.artist}
            </p>
        );
    }

    const label = `${track.artist} · ${t.channel} (${t.newTab})`;

    return (
        <a
            className={`${className} artist-link`}
            href={`https://www.youtube.com/channel/${id}`}
            target="_blank"
            rel="noopener noreferrer"
            title={label}
            aria-label={label}
        >
            <span>{track.artist}</span>
            <ExternalIcon />
        </a>
    );
}

export function TrackSource({
    track,
    details,
    preferLeft = false,
}: {
    readonly track: BrowserTrack;
    readonly details?: string;
    readonly preferLeft?: boolean;
}) {
    const { locale } = useLocale();

    const t = playerMessages[locale];
    const videoId = /^youtube:([\w-]{11}):[a-f0-9]{64}$/.exec(
        track.trackReference,
    )?.[1];

    if (!videoId) {
        return (
            <details className={details ? undefined : "track-attribution"}>
                <summary>{details ?? t.attribution}</summary>
                <p>{track.attribution}</p>
            </details>
        );
    }

    return (
        <TooltipLink
            className="video-link"
            preferLeft={preferLeft}
            href={`https://www.youtube.com/watch?v=${videoId}`}
            label={`${t.video} · ${track.title} (${t.newTab})`}
            tooltip={t.video}
        >
            <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                <path
                    fill="currentColor"
                    fillRule="evenodd"
                    d="M12 4.5c-2.9 0-6.2.1-8 .6A3.2 3.2 0 0 0 1.8 7.4 23 23 0 0 0 1.3 12c0 1.8.2 3.3.5 4.6A3.2 3.2 0 0 0 4 18.9c1.8.5 5.1.6 8 .6s6.2-.1 8-.6a3.2 3.2 0 0 0 2.2-2.3c.3-1.3.5-2.8.5-4.6s-.2-3.3-.5-4.6A3.2 3.2 0 0 0 20 5.1c-1.8-.5-5.1-.6-8-.6Zm-2.2 4v7l6-3.5z"
                />
            </svg>
        </TooltipLink>
    );
}
