"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import { useEffect } from "react";

import { readSession } from "@discordmusic/web/lib/auth";
import type { BrowserSession } from "@discordmusic/web/lib/auth";

export const sessionCheckWarning =
    "Не удалось перепроверить вход. Повторите проверку, когда связь восстановится.";
export type View =
    | { readonly kind: "loading" | "anonymous" | "unavailable" }
    | {
          readonly kind: "authenticated" | "ending";
          readonly session: BrowserSession;
      };

interface FocusOptions {
    readonly ending: RefObject<boolean>;
    readonly fullRead: RefObject<boolean>;
    readonly focusRead: RefObject<AbortController | null>;
    readonly confirmedSession: RefObject<BrowserSession | null>;
    readonly accessVersion: RefObject<number>;
    readonly setView: Dispatch<SetStateAction<View>>;
    readonly setMessage: Dispatch<SetStateAction<string>>;
    readonly clearAccess: () => void;
    readonly requestRefresh: () => void;
}

export function useSessionFocus({
    ending,
    fullRead,
    focusRead,
    confirmedSession,
    accessVersion,
    setView,
    setMessage,
    clearAccess,
    requestRefresh,
}: FocusOptions) {
    useEffect(() => {
        const reason = new URL(window.location.href).searchParams.get("auth");

        if (reason) {
            setMessage(
                reason === "denied"
                    ? "Вход отменён. Его можно начать снова."
                    : reason === "failed"
                      ? "Не удалось завершить вход. Попробуйте ещё раз."
                      : "Вход временно недоступен. Попробуйте позже.",
            );
            window.history.replaceState(
                window.history.state,
                "",
                window.location.pathname,
            );
        }

        const focus = () => {
            if (
                ending.current ||
                fullRead.current ||
                focusRead.current ||
                document.visibilityState !== "visible"
            ) {
                return;
            }

            const controller = new AbortController();

            focusRead.current = controller;
            const version = accessVersion.current;

            void readSession(controller.signal)
                .then((session) => {
                    if (
                        controller.signal.aborted ||
                        version !== accessVersion.current ||
                        ending.current
                    ) {
                        return;
                    }

                    const previous = confirmedSession.current;

                    if (!session || session.expiresAt <= Date.now()) {
                        clearAccess();

                        if (previous) {
                            setMessage(
                                "Сессия больше не действует. Войдите снова.",
                            );
                        }

                        return;
                    }

                    if (
                        !previous ||
                        previous.csrfToken !== session.csrfToken ||
                        previous.user.id !== session.user.id
                    ) {
                        clearAccess();
                        setView({ kind: "loading" });
                        requestRefresh();

                        return;
                    }

                    confirmedSession.current = session;
                    setView((current) =>
                        current.kind !== "authenticated"
                            ? current
                            : current.session.csrfToken === session.csrfToken &&
                                current.session.user.id === session.user.id &&
                                current.session.user.displayName ===
                                    session.user.displayName &&
                                current.session.user.avatarUrl ===
                                    session.user.avatarUrl &&
                                current.session.expiresAt === session.expiresAt
                              ? current
                              : { kind: "authenticated", session },
                    );
                    setMessage((current) =>
                        current === sessionCheckWarning ? "" : current,
                    );
                })
                .catch(() => {
                    if (
                        !controller.signal.aborted &&
                        version === accessVersion.current &&
                        !ending.current
                    ) {
                        setMessage(sessionCheckWarning);
                    }
                })
                .finally(() => {
                    if (focusRead.current === controller) {
                        focusRead.current = null;
                    }
                });
        };
        const visible = () => {
            if (document.visibilityState === "visible") {
                focus();
            }
        };
        const restored = (event: PageTransitionEvent) => {
            if (event.persisted) {
                focus();
            }
        };

        window.addEventListener("focus", focus);
        window.addEventListener("pageshow", restored);
        document.addEventListener("visibilitychange", visible);

        return () => {
            window.removeEventListener("focus", focus);
            window.removeEventListener("pageshow", restored);
            document.removeEventListener("visibilitychange", visible);
            focusRead.current?.abort();
        };
    }, []);
}
