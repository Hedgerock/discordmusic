"use client";

import { useEffect, useRef, useState } from "react";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { importMessages } from "@discordmusic/web/i18n/import-messages";
import type { ImportFeedback } from "@discordmusic/web/i18n/import-messages";
import type { Locale } from "@discordmusic/web/i18n/locale";
import {
    automaticImport,
    canStartPlaylist,
    importCapacity,
    sameImportContext,
    selectedPlaylistItems,
} from "@discordmusic/web/features/playlist/automatic-import";
import { hasActiveQueue } from "@discordmusic/web/features/queue/active-queue";
import { samePlaylistPrefix } from "@discordmusic/web/api/playlist-preview";
import type { BrowserPlaylistPreview } from "@discordmusic/web/api/playlist-preview";
import {
    addPlaylistItems,
    PlaybackApiFailure,
    playbackError,
    startPlaylistItems,
    upcomingQueueLimit,
} from "@discordmusic/web/api/playback";
import type { BrowserPlayback } from "@discordmusic/web/api/playback";

export interface SelectionContext {
    readonly channelId: string;
    readonly onStartResult: (
        origin: BrowserPlayback,
        receipt: {
            readonly sessionId: string;
            readonly revision: number;
        } | null,
        signal: AbortSignal,
    ) => Promise<boolean>;
    readonly csrfToken: string;
    readonly onAuthRequired: () => void;
    readonly playback: BrowserPlayback | null;
    readonly online: boolean;
    readonly onQueueResult: (
        origin: BrowserPlayback,
        revision: number | null,
        signal: AbortSignal,
    ) => Promise<boolean>;
}

function feedbackText(message: ImportFeedback, locale: Locale) {
    const t = importMessages[locale];

    if (typeof message === "string") {
        return message && t.feedback[message];
    }

    return "error" in message
        ? playbackError(message.error, locale)
        : t[message.kind](message.count);
}

export function usePlaylistSelection(
    context: SelectionContext,
    url: string,
    loading: boolean,
    clearMessage: () => void,
) {
    const {
        playback,
        online,
        channelId,
        csrfToken,
        onQueueResult,
        onStartResult,
        onAuthRequired,
    } = context;

    const { locale } = useLocale();

    const [manualOpen, setManualOpen] = useState(false);

    const [excluded, setExcluded] = useState<BrowserPlaylistPreview["items"]>(
        [],
    );

    const latest = useRef({ playback, online, channelId });

    latest.current = { playback, online, channelId };

    const [result, setResult] = useState<BrowserPlaylistPreview | null>(null);

    const [chosen, setChosen] = useState<readonly number[]>([]);

    const [importing, setImporting] = useState(false);

    const [importMessage, setImportMessage] = useState<ImportFeedback>("");

    const activeImport = useRef<AbortController | null>(null);

    useEffect(
        () => () => {
            activeImport.current?.abort();
            activeImport.current = null;
        },
        [],
    );

    const canAppend = hasActiveQueue(playback);
    const canStart = canStartPlaylist(playback, channelId);
    const remaining = importCapacity(playback, upcomingQueueLimit);

    function reset() {
        setResult(null);
        setChosen([]);
        setExcluded([]);
        setImportMessage("");
    }

    function toggle(position: number, checked: boolean) {
        setChosen((current) =>
            checked
                ? [...new Set([...current, position])]
                : current.filter((value) => value !== position),
        );
        setImportMessage("");
    }

    const append = async (
        selection = result,
        positions = chosen,
        automatic = false,
    ) => {
        const {
            playback: current,
            online: connected,
            channelId: channel,
        } = latest.current;
        const adding = hasActiveQueue(current);
        const starting = canStartPlaylist(current, channel);

        if (
            !selection ||
            (!automatic && loading) ||
            !current ||
            (!adding && !starting) ||
            !connected ||
            activeImport.current
        ) {
            if (automatic) {
                setImportMessage("access");
            }

            return;
        }

        const origin = current;
        const plan = automatic
            ? automaticImport(selection, current, upcomingQueueLimit)
            : null;
        const selected = plan?.selected ?? positions;
        const capacity = importCapacity(current, upcomingQueueLimit);

        if (plan) {
            setExcluded(plan.excluded);
            setChosen(plan.selected);
        }

        if (!selected.length || selected.length > capacity) {
            setImportMessage(
                plan?.excluded.length
                    ? { kind: "full", count: plan.excluded.length }
                    : "empty",
            );

            return;
        }

        const items = selectedPlaylistItems(selection, selected);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25_000);

        activeImport.current = controller;
        setImporting(true);
        clearMessage();
        setImportMessage(!adding && starting ? "start" : "append");

        try {
            const receipt =
                !adding && starting
                    ? await startPlaylistItems(
                          origin,
                          channel,
                          url.trim(),
                          items,
                          csrfToken,
                          controller.signal,
                          selection.previewId,
                      )
                    : await addPlaylistItems(
                          origin,
                          url.trim(),
                          items,
                          csrfToken,
                          controller.signal,
                          selection.previewId,
                      );

            if (activeImport.current !== controller) {
                return;
            }

            setChosen([]);
            setManualOpen(false);
            const confirmed = await (
                !adding && starting && "sessionId" in receipt
                    ? onStartResult(
                          origin,
                          receipt as { sessionId: string; revision: number },
                          controller.signal,
                      )
                    : onQueueResult(origin, receipt.revision, controller.signal)
            ).catch(() => false);

            if (activeImport.current === controller) {
                setImportMessage(
                    confirmed
                        ? !adding && starting
                            ? { kind: "started", count: receipt.itemIds.length }
                            : { kind: "added", count: receipt.itemIds.length }
                        : "accepted",
                );
            }
        } catch (cause: unknown) {
            if (activeImport.current !== controller) {
                return;
            }

            if (cause instanceof PlaybackApiFailure && cause.status === 401) {
                onAuthRequired();

                return;
            }

            const uncertain =
                !(cause instanceof PlaybackApiFailure) ||
                [
                    "INVALID_RESPONSE",
                    "REQUEST_FAILED",
                    "AUTH_UNAVAILABLE",
                ].includes(cause.code);

            if (uncertain) {
                setChosen([]);
            }

            setImportMessage(
                uncertain
                    ? "uncertain"
                    : { error: (cause as PlaybackApiFailure).code },
            );
            const recovered = await (
                !adding && starting
                    ? onStartResult(origin, null, controller.signal)
                    : onQueueResult(origin, null, controller.signal)
            ).catch(() => false);

            if (uncertain && recovered && activeImport.current === controller) {
                setImportMessage("recovered");
            }
        } finally {
            clearTimeout(timer);

            if (activeImport.current === controller) {
                activeImport.current = null;
                setImporting(false);
            }
        }
    };

    async function accept(
        next: BrowserPlaylistPreview,
        previous: BrowserPlaylistPreview | null,
        addImmediately: boolean,
        origin: BrowserPlayback | null,
        channel: string,
    ) {
        setResult(next);

        if (!addImmediately) {
            setManualOpen(true);
        }

        if (previous && !samePlaylistPrefix(previous, next)) {
            setChosen([]);

            return false;
        }

        const added = next.items
            .filter(
                (item) =>
                    item.status === "admitted" &&
                    (!previous || item.position >= previous.items.length),
            )
            .map((item) => item.position);

        setChosen((current) => (previous ? [...current, ...added] : added));

        if (addImmediately && !previous) {
            if (
                !sameImportContext(origin, latest.current.playback) ||
                channel !== latest.current.channelId
            ) {
                setImportMessage("context");
            } else {
                await append(next, added, true);
            }
        }

        return true;
    }

    return {
        result,
        chosen,
        excluded,
        importMessage: feedbackText(importMessage, locale),
        importing,
        manualOpen,
        canAppend,
        canStart,
        remaining,
        reset,
        toggle,
        accept,
        submit: () => append(),
        close: () => setManualOpen(false),
        clearFeedback: () => setImportMessage(""),
        isSubmitting: () => Boolean(activeImport.current),
    };
}
