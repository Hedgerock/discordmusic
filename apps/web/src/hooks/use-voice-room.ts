"use client";

import { useEffect, useEffectEvent } from "react";

import { ApiFailure, waitForVoiceRoom } from "@discordmusic/web/lib/auth";

export function useVoiceRoom(
    revision: string | undefined,
    onChange: () => void,
) {
    const refresh = useEffectEvent(onChange);

    useEffect(() => {
        if (!revision) {
            return;
        }

        const controller = new AbortController();
        const { signal } = controller;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let cursor: string | undefined = revision;
        let delay = 1_000;

        const listen = async () => {
            try {
                const next = await waitForVoiceRoom(cursor, signal);

                if (signal.aborted) {
                    return;
                }

                if (next !== cursor) {
                    cursor = next;
                    refresh();
                }

                delay = 1_000;
                void listen();
            } catch (cause: unknown) {
                if (signal.aborted) {
                    return;
                }

                if (cause instanceof ApiFailure && cause.status === 401) {
                    refresh();

                    return;
                }

                // Ask for an immediate revision on reconnect, even if unchanged.
                cursor = undefined;
                timer = setTimeout(() => void listen(), delay);
                delay = Math.min(delay * 2, 15_000);
            }
        };

        void listen();

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [revision]);
}
