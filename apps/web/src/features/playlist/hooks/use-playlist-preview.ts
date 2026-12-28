"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { importMessages } from "@discordmusic/web/i18n/import-messages";
import { playlistPreviewError } from "@discordmusic/web/i18n/playlist-errors";
import {
    musicLinkCaption,
    readMusicLink,
} from "@discordmusic/web/features/playlist/music-link";
import { usePlaylistSelection } from "@discordmusic/web/features/playlist/hooks/use-playlist-selection";
import { usePlaylistImport } from "@discordmusic/web/features/playlist/hooks/use-playlist-import";
import {
    importHistory,
    previewHistory,
} from "@discordmusic/web/features/queue/import-history";
import type { SelectionContext } from "@discordmusic/web/features/playlist/hooks/use-playlist-selection";
import {
    playlistPageSize,
    PlaylistPreviewFailure,
    playlistPreviewLimit,
    readPlaylistPreview,
} from "@discordmusic/web/api/playlist-preview";
import type { SourceMode } from "@discordmusic/web/api/playlist-preview";

export interface PlaylistContext extends SelectionContext {
    readonly guildId: string;
}

export function usePlaylistPreview(context: PlaylistContext) {
    const { guildId, csrfToken, onAuthRequired, playback, channelId, online } =
        context;

    const { locale } = useLocale();

    const serverImport = usePlaylistImport(guildId, csrfToken, onAuthRequired);

    const [url, setUrl] = useState("");

    const [regularAutoAdd, setRegularAutoAdd] = useState(true);

    const [radioAutoAdd, setRadioAutoAdd] = useState(false);

    const [mode, setMode] = useState<SourceMode>("playlist");

    const link = useMemo(() => readMusicLink(url.trim(), mode), [url, mode]);

    const autoAdd = mode === "radio" ? radioAutoAdd : regularAutoAdd;

    const [message, setMessage] = useState<
        "" | "changed" | "cancelled" | { error: string }
    >("");

    const [loading, setLoading] = useState(false);

    const [progress, setProgress] = useState<{
        checked: number;
        total: number;
    } | null>(null);

    const active = useRef<AbortController | null>(null);

    const selection = usePlaylistSelection(context, url, loading, () =>
        setMessage(""),
    );

    const {
        result,
        excluded,
        importMessage,
        importing,
        chosen,
        remaining,
        canAppend,
        canStart,
    } = selection;

    useEffect(
        () => () => {
            active.current?.abort();
            active.current = null;
        },
        [],
    );

    const t = importMessages[locale];
    const operation = serverImport.operation;
    const report = result
        ? previewHistory(result, excluded, importMessage, locale)
        : operation
          ? importHistory(operation, locale)
          : null;

    const cancel = () => {
        active.current?.abort();
        active.current = null;
        setLoading(false);
    };

    function reset() {
        cancel();
        serverImport.clearLinkPreview();
        selection.reset();
        setMessage("");
    }

    function changeMode(value: SourceMode) {
        if (mode === value || selection.isSubmitting()) {
            return;
        }

        reset();
        setMode(value);
    }
    function changeUrl(value: string) {
        reset();
        setUrl(value);
    }

    const preview = async (extend = false) => {
        if (
            selection.isSubmitting() ||
            active.current ||
            serverImport.running ||
            serverImport.mutating
        ) {
            return;
        }

        const sourceUrl = url.trim();
        const searchMode = link.mode;
        const addImmediately =
            searchMode === "radio" ? radioAutoAdd : regularAutoAdd;

        setMode(searchMode);
        serverImport.clearLinkPreview();

        if (addImmediately && !extend && playback && online && channelId) {
            selection.reset();
            setMessage("");
            // Edits invalidate the local fallback, never the server import.
            const attempt = new AbortController();

            active.current = attempt;
            const outcome = await serverImport.start(
                playback,
                channelId,
                sourceUrl,
                searchMode,
            );

            if (active.current !== attempt) {
                return;
            }

            active.current = null;

            if (outcome !== "unsupported") {
                return;
            }
        }

        const previous = extend ? result : null;
        const limit =
            searchMode === "track"
                ? 1
                : searchMode === "radio"
                  ? 25
                  : previous
                    ? Math.min(
                          previous.limit + playlistPageSize,
                          playlistPreviewLimit,
                      )
                    : addImmediately
                      ? playlistPreviewLimit
                      : playlistPageSize;

        if (
            extend &&
            (!previous ||
                !previous.hasMore ||
                previous.limit >= playlistPreviewLimit)
        ) {
            return;
        }

        cancel();
        const controller = new AbortController();

        active.current = controller;

        if (!previous) {
            selection.reset();
        }

        setMessage("");
        selection.clearFeedback();
        setLoading(true);
        setProgress(null);

        try {
            const next = await readPlaylistPreview(
                guildId,
                sourceUrl,
                csrfToken,
                controller.signal,
                limit,
                searchMode,
                (checked, total) => {
                    if (
                        active.current === controller &&
                        !controller.signal.aborted
                    ) {
                        setProgress({ checked, total });
                    }
                },
            );

            if (active.current === controller && !controller.signal.aborted) {
                if (addImmediately && !extend) {
                    active.current = null;
                    setLoading(false);
                }

                if (
                    !(await selection.accept(
                        next,
                        previous,
                        addImmediately,
                        playback,
                        channelId,
                    ))
                ) {
                    setMessage("changed");
                }
            }
        } catch (cause: unknown) {
            if (active.current !== controller || controller.signal.aborted) {
                return;
            }

            if (
                cause instanceof PlaylistPreviewFailure &&
                cause.status === 401
            ) {
                onAuthRequired();
            } else {
                setMessage({
                    error:
                        cause instanceof PlaylistPreviewFailure
                            ? cause.code
                            : "REQUEST_FAILED",
                });
            }
        } finally {
            if (active.current === controller) {
                active.current = null;
                setLoading(false);
            }
        }
    };
    const serverBusy = serverImport.running || serverImport.mutating;
    const busy = loading || importing || serverBusy;
    const selectionNotice =
        chosen.length > remaining
            ? t.tooMany
            : !canAppend && !canStart && result
              ? t.wait
              : "";
    const notice = message
        ? typeof message === "string"
            ? t[message]
            : playlistPreviewError(message.error, locale)
        : importMessage || selectionNotice;
    const showServerStatus =
        serverBusy ||
        (!result && !notice && (serverImport.operation || serverImport.error));

    return {
        report,
        caption: musicLinkCaption(
            link,
            result ?? serverImport.linkPreview,
            locale,
        ),
        selection,
        mode,
        url,
        autoAdd,
        loading,
        progress: progress
            ? t.checking(progress.checked, progress.total)
            : null,
        busy,
        notice,
        serverImport,
        showServerStatus,
        changeMode,
        changeUrl,
        setAutoAdd: mode === "radio" ? setRadioAutoAdd : setRegularAutoAdd,
        preview,
        cancelSearch: () => {
            cancel();
            setMessage("cancelled");
        },
    };
}
