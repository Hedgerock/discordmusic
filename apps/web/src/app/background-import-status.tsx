"use client";

import type { BrowserPlaylistImport } from "@discordmusic/web/lib/playlist-import";
import { backgroundImportSummary } from "@discordmusic/web/lib/import-history";
import ActionButton from "@discordmusic/web/app/action-button";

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
    if (!operation && !error && !mutating) {
        return null;
    }

    return (
        <div className="background-import-status">
            {operation && (
                <p data-import-state={operation.state}>
                    {backgroundImportSummary(operation)}
                </p>
            )}
            {mutating && !operation && <p>Запускаем добавление…</p>}
            {error && <p>{error}</p>}
            {running && (
                <ActionButton
                    label="Остановить добавление"
                    kind="cancel"
                    disabled={mutating || operation?.state === "cancelling"}
                    onClick={onCancel}
                />
            )}
        </div>
    );
}
