import type { BrowserPlaylistImport } from "@discordmusic/web/api/playlist-import";
import type { BrowserPlaylistPreview } from "@discordmusic/web/api/playlist-preview";
import type { Locale } from "@discordmusic/web/i18n/locale";
import { importMessages } from "@discordmusic/web/i18n/import-messages";
import {
    importExclusionReason,
    playlistImportError,
} from "@discordmusic/web/i18n/playlist-errors";

export interface ImportHistory {
    readonly state?: BrowserPlaylistImport["state"];
    readonly summary: string;
    readonly excluded: readonly {
        readonly position: number;
        readonly title: string;
        readonly reason: string;
    }[];
}

export function backgroundImportSummary(
    operation: BrowserPlaylistImport,
    locale: Locale,
): string {
    const t = importMessages[locale];

    if (operation.state === "cancelling") {
        return t.stopping;
    }

    if (operation.state === "failed" || operation.state === "cancelled") {
        return playlistImportError(
            operation.errorCode ??
                (operation.state === "cancelled"
                    ? "IMPORT_CANCELLED"
                    : "IMPORT_FAILED"),
            locale,
        );
    }

    const added = operation.addedPositions.length;

    if (operation.state === "completed") {
        return t.complete(added, operation.excluded.length);
    }

    return operation.total
        ? t.progress(operation.checked, operation.total, added)
        : t.reading;
}

export function importHistory(
    operation: BrowserPlaylistImport,
    locale: Locale,
): ImportHistory {
    return {
        state: operation.state,
        summary: backgroundImportSummary(operation, locale),
        excluded: operation.excluded.map((entry) => ({
            position: entry.position,
            title: entry.title,
            reason: importExclusionReason(entry.code, locale),
        })),
    };
}

export function previewHistory(
    result: BrowserPlaylistPreview,
    excluded: BrowserPlaylistPreview["items"],
    importMessage: string,
    locale: Locale,
): ImportHistory {
    return {
        summary:
            importMessage || importMessages[locale].read(result.items.length),
        excluded: [
            ...result.items.flatMap((item) =>
                item.status === "unavailable"
                    ? [
                          {
                              position: item.position,
                              title: item.title,
                              reason: importExclusionReason(item.code, locale),
                          },
                      ]
                    : [],
            ),
            ...excluded.map((item) => ({
                position: item.position,
                title: item.title,
                reason: importExclusionReason("QUEUE_FULL", locale),
            })),
        ].sort((a, b) => a.position - b.position),
    };
}
