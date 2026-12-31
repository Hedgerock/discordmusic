"use client";

import { useContext, useEffect, useEffectEvent, useState } from "react";

import { BackendOffline } from "@discordmusic/web/features/session/backend-offline";
import { ApiFailure, waitForVoiceRoom } from "@discordmusic/web/api/auth";
import type { BrowserVoicePeers } from "@discordmusic/web/api/auth";

export function useVoiceRoom(
    revision: string | undefined,
    onChange: () => void,
) {
    const offline = useContext(BackendOffline);

    const refresh = useEffectEvent(onChange);

    const [members, setMembers] = useState<{
        revision: string;
        peers: BrowserVoicePeers;
    }>();

    useEffect(() => {
        if (!revision || offline) {
            return;
        }

        const controller = new AbortController();
        const { signal } = controller;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let cursor: string | undefined = revision;
        let peersRevision: string | undefined;
        let delay = 1_000;

        const listen = async () => {
            try {
                const next = await waitForVoiceRoom(
                    cursor,
                    signal,
                    peersRevision,
                );

                if (signal.aborted) {
                    return;
                }

                peersRevision = next.peersRevision;

                if (next.voiceRevision !== cursor) {
                    cursor = next.voiceRevision;
                    setMembers(undefined);
                    refresh();
                } else {
                    // The heartbeat can also carry a changed nickname or avatar.
                    const peers = next.peers;

                    setMembers((previous) => {
                        if (!peers) {
                            return undefined;
                        }

                        return previous?.revision === revision &&
                            JSON.stringify(previous.peers) ===
                                JSON.stringify(peers)
                            ? previous
                            : { revision, peers };
                    });
                }

                delay = 1_000;
                void listen();
            } catch (cause: unknown) {
                if (signal.aborted) {
                    return;
                }

                setMembers(undefined);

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
    }, [revision, offline]);

    return !offline && members?.revision === revision
        ? members?.peers
        : undefined;
}
