import type { BrowserContributor } from "@discordmusic/web/lib/playback";

export default function QueueContributor({
    contributor,
}: {
    readonly contributor: BrowserContributor | undefined;
}) {
    const displayName =
        contributor && contributor.displayName !== contributor.userId
            ? contributor.displayName
            : "Участник Discord";

    return (
        <p
            className="queue-contributor"
            data-contributor-id={contributor?.userId}
            title={contributor ? displayName : undefined}
        >
            {contributor ? (
                <>
                    Добавил: <bdi>{displayName}</bdi>
                </>
            ) : (
                "Участник не указан"
            )}
        </p>
    );
}
