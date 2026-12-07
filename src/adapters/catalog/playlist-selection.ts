import { createHash } from "node:crypto";

import type { PlaylistPreview } from "@discordmusic/adapters/catalog/playlist-preview.js";
import {
    playlistPageSize,
    playlistPreviewLimit,
} from "@discordmusic/adapters/catalog/youtube-playlist.js";

export interface SelectedPlaylistItem {
    readonly position: number;
    readonly videoId: string;
}
export class PlaylistSelectionFailure extends Error {
    constructor(
        readonly code:
            | "INVALID_REQUEST"
            | "PLAYLIST_CHANGED"
            | "PLAYLIST_ITEM_UNAVAILABLE",
    ) {
        super(code);
    }
}

export function parsePlaylistSelection(
    value: unknown,
): readonly SelectedPlaylistItem[] {
    if (
        !Array.isArray(value) ||
        !value.length ||
        value.length > playlistPreviewLimit ||
        value.some(
            (item: unknown) =>
                !item ||
                typeof item !== "object" ||
                Array.isArray(item) ||
                Object.keys(item).length !== 2 ||
                !Number.isSafeInteger(
                    (item as SelectedPlaylistItem).position,
                ) ||
                (item as SelectedPlaylistItem).position < 0 ||
                (item as SelectedPlaylistItem).position >=
                    playlistPreviewLimit ||
                typeof (item as SelectedPlaylistItem).videoId !== "string" ||
                !/^[\w-]{11}$/.test((item as SelectedPlaylistItem).videoId),
        ) ||
        new Set(value.map((item: SelectedPlaylistItem) => item.position))
            .size !== value.length
    ) {
        throw new PlaylistSelectionFailure("INVALID_REQUEST");
    }

    return Object.freeze(
        value.map((item: SelectedPlaylistItem) =>
            Object.freeze({ position: item.position, videoId: item.videoId }),
        ),
    );
}

export function selectPlaylistItems(
    plan: PlaylistPreview,
    input: readonly SelectedPlaylistItem[],
) {
    const selection = parsePlaylistSelection(input);

    if (
        new Set(plan.items.map((item) => item.position)).size !==
            plan.items.length ||
        selection.some(
            (selected) =>
                !plan.items.some(
                    (item) =>
                        item.position === selected.position &&
                        item.videoId === selected.videoId,
                ),
        )
    ) {
        throw new PlaylistSelectionFailure("PLAYLIST_CHANGED");
    }

    const chosen = plan.items
        .filter((item) =>
            selection.some((selected) => selected.position === item.position),
        )
        .sort((first, second) => first.position - second.position);
    const references = chosen.map((item) => {
        if (item.status !== "admitted") {
            throw new PlaylistSelectionFailure("PLAYLIST_ITEM_UNAVAILABLE");
        }

        return item.trackReference;
    });
    const identity = [...selection].sort(
        (first, second) => first.position - second.position,
    );

    return {
        batchKey: createHash("sha256")
            .update(JSON.stringify([plan.provider, plan.playlistId, identity]))
            .digest("hex"),
        trackReferences: Object.freeze(references),
    };
}

export function selectionWindowLimit(
    selection: readonly SelectedPlaylistItem[],
): number {
    const maximum = Math.max(...selection.map((item) => item.position));

    return Math.ceil((maximum + 1) / playlistPageSize) * playlistPageSize;
}
