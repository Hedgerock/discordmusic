import type { RefObject } from "react";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { playerMessages } from "@discordmusic/web/i18n/player-messages";
import MusicMascot from "@discordmusic/web/ui/music-mascot";
import TooltipButton from "@discordmusic/web/ui/tooltip-button";

export default function EmptyPlayer({
    linkInput,
    online,
}: {
    readonly linkInput: RefObject<HTMLInputElement | null>;
    readonly online: boolean;
}) {
    const { locale } = useLocale();

    const t = playerMessages[locale];
    const focusLink = () => {
        const input = linkInput.current;

        input?.scrollIntoView({ block: "nearest", inline: "nearest" });
        input?.focus({ preventScroll: true });
    };

    return (
        <div className="empty-player" data-playback-state="idle">
            <span className="sr-only" role="status">
                {online ? t.states.idle : null}
            </span>
            <MusicMascot mood={online ? "curious" : "quiet"} />
            <div>
                <h4>{t.welcome}</h4>
                <p>{online ? t.welcomeHint : t.offline}</p>
                <TooltipButton
                    label={t.addMusic}
                    onClick={focusLink}
                    disabled={!online}
                >
                    <svg
                        width="22"
                        height="22"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                    >
                        <path d="M9 15l6-6m-5-3 2-2a5.66 5.66 0 0 1 8 8l-2 2M6 10l-2 2a5.66 5.66 0 0 0 8 8l2-2" />
                    </svg>
                </TooltipButton>
            </div>
        </div>
    );
}
