"use client";

import { useEffect, useRef, useState } from "react";

import {
    PlaybackApiFailure,
    readCatalog,
} from "@discordmusic/web/lib/playback";
import type { BrowserTrack } from "@discordmusic/web/lib/playback";

export function useTrackCatalog(onAuthRequired: () => void) {
    const [catalog, setCatalog] = useState<BrowserTrack | null>(null);

    const [catalogFailed, setCatalogFailed] = useState(false);

    const auth = useRef(onAuthRequired);

    useEffect(() => {
        auth.current = onAuthRequired;
    }, [onAuthRequired]);

    useEffect(() => {
        let active = true;
        const catalogRequest = new AbortController();
        const catalogDeadline = setTimeout(() => {
            catalogRequest.abort();

            if (active) {
                setCatalogFailed(true);
            }
        }, 8_000);

        void readCatalog(catalogRequest.signal)
            .then((track) => {
                if (active && !catalogRequest.signal.aborted) {
                    setCatalog(track);
                }
            })
            .catch((cause: unknown) => {
                if (active && !catalogRequest.signal.aborted) {
                    if (
                        cause instanceof PlaybackApiFailure &&
                        cause.status === 401
                    ) {
                        auth.current();
                    } else {
                        setCatalogFailed(true);
                    }
                }
            })
            .finally(() => clearTimeout(catalogDeadline));

        return () => {
            active = false;
            catalogRequest.abort();
            clearTimeout(catalogDeadline);
        };
    }, []);

    return { catalog, catalogFailed };
}
