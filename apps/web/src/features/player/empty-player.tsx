import type { RefObject } from "react";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { playerMessages } from "@discordmusic/web/i18n/player-messages";
import MusicMascot from "@discordmusic/web/ui/music-mascot";

export default function EmptyPlayer({
    linkInput,
}: {
    readonly linkInput: RefObject<HTMLInputElement | null>;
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
                {t.states.idle}
            </span>
            <MusicMascot mood="curious" />
            <div>
                <h4>{t.welcome}</h4>
                <p>{t.welcomeHint}</p>
                <button type="button" onClick={focusLink}>
                    <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                    >
                        <path d="M9 15l6-6m-5-3 2-2a5.66 5.66 0 0 1 8 8l-2 2M6 10l-2 2a5.66 5.66 0 0 0 8 8l2-2" />
                    </svg>
                    {t.addMusic}
                </button>
            </div>
        </div>
    );
}
