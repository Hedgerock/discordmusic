"use client";

import { useContext, useEffect, useRef, useState } from "react";

import { BackendOffline } from "@discordmusic/web/features/session/backend-offline";
import { pollImport } from "@discordmusic/web/features/playlist/import-polling";
import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { importMessages } from "@discordmusic/web/i18n/import-messages";
import { playlistImportError } from "@discordmusic/web/i18n/playlist-errors";
import {
    cancelPlaylistImport,
    importRunning,
    readPlaylistImport,
    startPlaylistImport,
} from "@discordmusic/web/api/playlist-import";
import type { BrowserPlaylistImport } from "@discordmusic/web/api/playlist-import";
import { PlaylistPreviewFailure } from "@discordmusic/web/api/playlist-preview";
import type { SourceMode } from "@discordmusic/web/api/playlist-preview";
import type { BrowserPlayback } from "@discordmusic/web/api/playback";

function importFailureCode(cause: unknown) {
    return cause instanceof PlaylistPreviewFailure
        ? cause.code
        : "IMPORT_UNCERTAIN";
}

function progressChanged(
    previous: BrowserPlaylistImport | null,
    next: BrowserPlaylistImport | null,
) {
    return (
        previous?.id !== next?.id ||
        previous?.updatedAt !== next?.updatedAt ||
        previous?.state !== next?.state ||
        previous?.checked !== next?.checked ||
        previous?.total !== next?.total ||
        previous?.addedPositions.length !== next?.addedPositions.length ||
        previous?.excluded.length !== next?.excluded.length
    );
}

export function usePlaylistImport(
    guildId: string,
    csrfToken: string,
    onAuthRequired: () => void,
) {
    const { locale } = useLocale();

    const offline = useContext(BackendOffline);

    const [operation, setOperation] = useState<BrowserPlaylistImport | null>(
        null,
    );

    const [linkRequestId, setLinkRequestId] = useState<string | null>(null);

    const [available, setAvailable] = useState<boolean | null>(null);

    const [error, setError] = useState("");

    const [connectionError, setConnectionError] = useState(false);

    const [mutating, setMutating] = useState(false);

    const [refresh, setRefresh] = useState(0);

    const current = useRef<BrowserPlaylistImport | null>(null);

    const availability = useRef<boolean | null>(null);

    const mutation = useRef<AbortController | null>(null);

    const epoch = useRef(0);

    const uncertainRequest = useRef<string | null>(null);

    const mounted = useRef(true);

    const auth = useRef(onAuthRequired);

    auth.current = onAuthRequired;
    const accept = (
        result: { available: boolean; operation: BrowserPlaylistImport | null },
        clearError = true,
    ) => {
        availability.current = result.available;
        setAvailable(result.available);
        const previous = current.current;
        const next = result.operation;

        if (progressChanged(previous, next)) {
            current.current = next;
            setOperation(next);
        }

        setConnectionError(false);

        if (
            clearError ||
            (uncertainRequest.current &&
                next?.requestId === uncertainRequest.current)
        ) {
            uncertainRequest.current = null;
            setError("");
        }
    };

    useEffect(() => {
        mounted.current = true;

        return () => {
            mounted.current = false;
            mutation.current?.abort();
        };
    }, []);

    useEffect(() => {
        if (offline) {
            return;
        }

        let backoff = 2_000;

        return pollImport(async (signal) => {
            if (mutation.current || availability.current === false) {
                return null;
            }

            const version = epoch.current;

            try {
                const result = await readPlaylistImport(
                    guildId,
                    AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
                );

                if (
                    !signal.aborted &&
                    version === epoch.current &&
                    !mutation.current
                ) {
                    accept(result, false);
                }

                backoff = 2_000;

                return !result.available
                    ? null
                    : importRunning(current.current)
                      ? 2_000
                      : 10_000;
            } catch (cause: unknown) {
                if (
                    !signal.aborted &&
                    !mutation.current &&
                    version === epoch.current
                ) {
                    if (
                        cause instanceof PlaylistPreviewFailure &&
                        cause.status === 401
                    ) {
                        auth.current();

                        return null;
                    }

                    setConnectionError(true);
                }

                backoff = Math.min(backoff * 2, 30_000);

                return importRunning(current.current)
                    ? backoff
                    : Math.max(backoff, 10_000);
            }
        });
    }, [guildId, csrfToken, refresh, offline]);

    const start = async (
        snapshot: BrowserPlayback,
        channelId: string,
        url: string,
        mode: SourceMode,
    ): Promise<"started" | "unsupported" | "failed"> => {
        if (availability.current === false) {
            return "unsupported";
        }

        if (mutation.current || importRunning(current.current)) {
            setError("IMPORT_BUSY");

            return "failed";
        }

        const controller = new AbortController();
        const signal = AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(25_000),
        ]);
        const requestId = crypto.randomUUID();

        mutation.current = controller;
        epoch.current++;
        setMutating(true);
        setLinkRequestId(requestId);
        setError("");
        uncertainRequest.current = null;

        try {
            const result = await startPlaylistImport(
                snapshot,
                channelId,
                url,
                mode,
                requestId,
                csrfToken,
                signal,
            );

            if (mounted.current) {
                accept(result);
            }

            return "started";
        } catch (cause: unknown) {
            if (!mounted.current) {
                return "failed";
            }

            if (
                cause instanceof PlaylistPreviewFailure &&
                cause.code === "PROGRESSIVE_IMPORT_UNAVAILABLE" &&
                cause.status === 501
            ) {
                availability.current = false;
                setAvailable(false);

                return "unsupported";
            }

            if (
                cause instanceof PlaylistPreviewFailure &&
                cause.status === 401
            ) {
                auth.current();
            }

            try {
                const recovered = await readPlaylistImport(
                    guildId,
                    AbortSignal.any([
                        controller.signal,
                        AbortSignal.timeout(10_000),
                    ]),
                );

                if (
                    recovered.operation?.requestId === requestId &&
                    mounted.current
                ) {
                    accept(recovered);

                    return "started";
                }
            } catch {
                /* The poll reconciles uncertain outcomes without resending. */
            }

            if (mounted.current) {
                if (
                    !(cause instanceof PlaylistPreviewFailure) ||
                    ["INVALID_RESPONSE", "REQUEST_FAILED"].includes(cause.code)
                ) {
                    uncertainRequest.current = requestId;
                }

                setError(importFailureCode(cause));
            }

            return "failed";
        } finally {
            if (mutation.current === controller) {
                mutation.current = null;
            }

            if (mounted.current) {
                setMutating(false);
                setRefresh((value) => value + 1);
            }
        }
    };
    const cancel = async () => {
        const report = current.current;

        if (!report || !importRunning(report) || mutation.current) {
            return;
        }

        const controller = new AbortController();

        mutation.current = controller;
        epoch.current++;
        setMutating(true);

        try {
            const result = await cancelPlaylistImport(
                report,
                csrfToken,
                AbortSignal.any([
                    controller.signal,
                    AbortSignal.timeout(10_000),
                ]),
            );

            if (mounted.current) {
                accept(result);
            }
        } catch (cause: unknown) {
            if (mounted.current) {
                setError(importFailureCode(cause));
            }
        } finally {
            mutation.current = null;

            if (mounted.current) {
                setMutating(false);
                setRefresh((value) => value + 1);
            }
        }
    };

    return {
        operation,
        hasLinkRequest: linkRequestId !== null,
        linkPreview:
            operation?.requestId === linkRequestId ? operation.preview : null,
        clearLinkPreview: () => setLinkRequestId(null),
        available,
        error: error
            ? playlistImportError(error, locale)
            : connectionError
              ? importMessages[locale].connection
              : "",
        mutating,
        running: importRunning(operation),
        start,
        cancel,
    };
}
