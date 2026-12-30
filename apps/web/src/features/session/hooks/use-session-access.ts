"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useRoomDirectory } from "@discordmusic/web/features/room/hooks/use-room-directory";
import {
    sessionCheckWarning,
    useSessionFocus,
} from "@discordmusic/web/features/session/hooks/use-session-focus";
import type { View } from "@discordmusic/web/features/session/hooks/use-session-focus";
import {
    accessErrorCode,
    ApiFailure,
    logoutSession,
    readGuilds,
    readSession,
} from "@discordmusic/web/api/auth";
import type { BrowserSession } from "@discordmusic/web/api/auth";
import type { SessionMessage } from "@discordmusic/web/i18n/shell-messages";
import { useVoiceRoom } from "@discordmusic/web/features/room/hooks/use-voice-room";

export function useSessionAccess() {
    const [view, setView] = useState<View>({ kind: "loading" });

    const [refresh, setRefresh] = useState(0);

    const [message, setMessage] = useState<SessionMessage>("");

    const active = useRef<AbortController | null>(null);

    const logout = useRef<AbortController | null>(null);

    const ending = useRef(false);

    const confirmedSession = useRef<BrowserSession | null>(null);

    const focusRead = useRef<AbortController | null>(null);

    const fullRead = useRef(false);

    const accessVersion = useRef(0);

    const requestRefresh = useCallback(
        () => setRefresh((value) => value + 1),
        [],
    );

    const directory = useRoomDirectory(refresh, requestRefresh);

    const peers = useVoiceRoom(
        view.kind === "authenticated" ? view.session.voiceRevision : undefined,
        () => {
            if (!ending.current && confirmedSession.current) {
                setRefresh((value) => value + 1);
            }
        },
    );

    const clearAccess = () => {
        accessVersion.current++;
        active.current?.abort();
        focusRead.current?.abort();
        fullRead.current = false;
        confirmedSession.current = null;

        directory.reset();
        setView({ kind: "anonymous" });
        setMessage((current) =>
            current === sessionCheckWarning ? "" : current,
        );
    };

    useSessionFocus({
        ending,
        fullRead,
        focusRead,
        confirmedSession,
        accessVersion,
        setView,
        setMessage,
        clearAccess,
        requestRefresh,
    });

    useEffect(() => () => logout.current?.abort(), []);

    const expiresAt =
        view.kind === "authenticated" || view.kind === "ending"
            ? view.session.expiresAt
            : null;

    useEffect(() => {
        if (expiresAt === null) {
            return;
        }

        const expiry = setTimeout(
            () => {
                clearAccess();
                setMessage("expired");
            },
            Math.max(0, expiresAt - Date.now()),
        );

        return () => clearTimeout(expiry);
    }, [expiresAt]);

    useEffect(() => {
        const controller = new AbortController();

        accessVersion.current++;
        focusRead.current?.abort();
        fullRead.current = true;
        active.current = controller;
        let current = true;
        let signedIn = false;
        const anonymous = () => clearAccess();

        directory.begin();
        setView((previous) =>
            previous.kind === "authenticated" ? previous : { kind: "loading" },
        );
        void (async () => {
            const session = await readSession(controller.signal);

            if (!current || controller.signal.aborted) {
                return;
            }

            if (!session || session.expiresAt <= Date.now()) {
                anonymous();

                return;
            }

            confirmedSession.current = session;
            setMessage((current) =>
                current === sessionCheckWarning ? "" : current,
            );
            setView({ kind: "authenticated", session });
            signedIn = true;
            const available = await readGuilds(controller.signal);

            if (!current || controller.signal.aborted) {
                return;
            }

            directory.accept(available);
        })()
            .catch((cause: unknown) => {
                if (!current || controller.signal.aborted) {
                    return;
                }

                if (cause instanceof ApiFailure && cause.status === 401) {
                    anonymous();
                } else {
                    directory.setAccessError(accessErrorCode(cause));

                    if (signedIn) {
                        directory.failed();
                    } else {
                        confirmedSession.current = null;
                        setView({ kind: "unavailable" });
                    }
                }
            })
            .finally(() => {
                if (active.current === controller) {
                    fullRead.current = false;
                }
            });

        return () => {
            current = false;
            controller.abort();

            if (active.current === controller) {
                fullRead.current = false;
            }
        };
    }, [refresh]);

    const leave = async () => {
        if (view.kind !== "authenticated" || ending.current) {
            return;
        }

        ending.current = true;
        accessVersion.current++;
        focusRead.current?.abort();
        confirmedSession.current = null;
        active.current?.abort();

        directory.selectGuild("");
        const controller = new AbortController();

        logout.current = controller;
        const deadline = setTimeout(() => {
            controller.abort();
            ending.current = false;
            setMessage("checkingLogout");
            setRefresh((value) => value + 1);
        }, 5_000);

        setView({ kind: "ending", session: view.session });

        try {
            await logoutSession(view.session.csrfToken, controller.signal);
            setMessage("signedOut");
        } catch {
            if (!controller.signal.aborted) {
                setMessage("logoutFailed");
            }
        } finally {
            clearTimeout(deadline);
            ending.current = false;

            if (!controller.signal.aborted) {
                setRefresh((value) => value + 1);
            }
        }
    };

    return { view, message, requestRefresh, directory, leave, peers };
}
