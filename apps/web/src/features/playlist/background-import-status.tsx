"use client";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { importMessages } from "@discordmusic/web/i18n/import-messages";
import type { BrowserPlaylistImport } from "@discordmusic/web/api/playlist-import";
import { backgroundImportSummary } from "@discordmusic/web/features/queue/import-history";
import ActionButton from "@discordmusic/web/ui/action-button";

export default function BackgroundImportStatus({
    operation,
    error,
    mutating,
    running,
    onCancel,
}: {
    readonly operation: BrowserPlaylistImport | null;
    readonly error: string;
    readonly mutating: boolean;
    readonly running: boolean;
    readonly onCancel: () => void;
}) {
    const { locale } = useLocale();

    const t = importMessages[locale];

    if (mutating && !running) {
        return <p>{t.starting}</p>;
    }

    const status = mutating
        ? t.stopping
        : error || (operation && backgroundImportSummary(operation, locale));

    return (
        <>
            <p data-import-state={operation?.state}>{status}</p>
            {running && (
                <ActionButton
                    label={t.stop}
                    kind="cancel"
                    disabled={mutating || operation?.state === "cancelling"}
                    onClick={onCancel}
                />
            )}
        </>
    );
}
