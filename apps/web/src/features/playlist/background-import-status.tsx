"use client";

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
    if (mutating && !running) {
        return <p>Запускаем добавление…</p>;
    }

    const status = mutating
        ? "Останавливаем дальнейшее добавление…"
        : error || (operation && backgroundImportSummary(operation));

    return (
        <>
            <p data-import-state={operation?.state}>{status}</p>
            {running && (
                <ActionButton
                    label="Остановить добавление"
                    kind="cancel"
                    disabled={mutating || operation?.state === "cancelling"}
                    onClick={onCancel}
                />
            )}
        </>
    );
}
