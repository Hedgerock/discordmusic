import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { playerMessages } from "@discordmusic/web/i18n/player-messages";
import ParticipantName from "@discordmusic/web/ui/participant-name";
import type { BrowserContributor } from "@discordmusic/web/api/playback";

export default function QueueContributor({
    contributor,
}: {
    readonly contributor: BrowserContributor | undefined;
}) {
    const { locale } = useLocale();

    const t = playerMessages[locale];
    const displayName =
        contributor && contributor.displayName !== contributor.userId
            ? contributor.displayName
            : t.participant;

    return (
        <p
            className="queue-contributor"
            lang={locale}
            data-contributor-id={contributor?.userId}
        >
            {contributor ? (
                <>
                    {t.by}{" "}
                    <ParticipantName
                        name={displayName}
                        avatarUrl={contributor.avatarUrl}
                    />
                </>
            ) : (
                t.unknown
            )}
        </p>
    );
}
