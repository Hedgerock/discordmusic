import type { BrowserPlaylistImport } from "@discordmusic/web/lib/playlist-import";
import { playlistImportError } from "@discordmusic/web/lib/playlist-import";
import type { BrowserPlaylistPreview } from "@discordmusic/web/lib/playlist-preview";
import {
    PlaylistPreviewFailure,
    unavailableReasons,
} from "@discordmusic/web/lib/playlist-preview";

export interface ImportHistory {
    readonly state?: BrowserPlaylistImport["state"];
    readonly summary: string;
    readonly excluded: readonly {
        readonly position: number;
        readonly title: string;
        readonly reason: string;
    }[];
}
export function importExclusionReason(code: string): string {
    return code === "QUEUE_FULL"
        ? "Не добавлено: очередь заполнена"
        : (unavailableReasons[code as keyof typeof unavailableReasons] ??
              "Запись не добавлена");
}
export function backgroundImportSummary(
    operation: BrowserPlaylistImport,
): string {
    if (operation.state === "cancelling") {
        return "Останавливаем дальнейшее добавление…";
    }

    if (operation.state === "failed" || operation.state === "cancelled") {
        return playlistImportError(
            new PlaylistPreviewFailure(
                409,
                operation.errorCode ?? "IMPORT_FAILED",
            ),
        );
    }

    if (operation.state === "completed") {
        return `Добавлено: ${operation.addedPositions.length}. Не добавлено: ${operation.excluded.length}.`;
    }

    return operation.total
        ? `Проверено: ${operation.checked}/${operation.total}. Добавлено: ${operation.addedPositions.length}.`
        : "Читаем источник и готовим добавление…";
}
export function importHistory(operation: BrowserPlaylistImport): ImportHistory {
    return {
        state: operation.state,
        summary: backgroundImportSummary(operation),
        excluded: operation.excluded.map((entry) => ({
            position: entry.position,
            title: entry.title,
            reason: importExclusionReason(entry.code),
        })),
    };
}

export function previewHistory(
    result: BrowserPlaylistPreview,
    excluded: BrowserPlaylistPreview["items"],
    importMessage: string,
): ImportHistory {
    return {
        summary: importMessage || `Прочитано позиций: ${result.items.length}.`,
        excluded: [
            ...result.items.flatMap((item) =>
                item.status === "unavailable"
                    ? [
                          {
                              position: item.position,
                              title: item.title,
                              reason: importExclusionReason(item.code),
                          },
                      ]
                    : [],
            ),
            ...excluded.map((item) => ({
                position: item.position,
                title: item.title,
                reason: importExclusionReason("QUEUE_FULL"),
            })),
        ].sort((a, b) => a.position - b.position),
    };
}
