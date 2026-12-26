"use client";

import { useEffect, useRef, useState } from "react";

import {
    ApiFailure,
    authErrorDescription,
    authMessage,
    logoutSession,
    playableGuild,
    readChannels,
    readGuilds,
    readSession,
} from "@discordmusic/web/lib/auth";
import type {
    BrowserChannel,
    BrowserGuild,
    BrowserSession,
} from "@discordmusic/web/lib/auth";
import ActionButton from "@discordmusic/web/app/action-button";
import ParticipantName from "@discordmusic/web/app/participant-name";
import AccountAvatar from "@discordmusic/web/app/account-avatar";
import RoomPicker from "@discordmusic/web/app/room-picker";
import { useVoiceRoom } from "@discordmusic/web/hooks/use-voice-room";
import PlaybackPanel from "@discordmusic/web/app/playback-panel";
import {
    WorkspaceOpening,
    WorkspaceWelcome,
} from "@discordmusic/web/app/workspace-state";

const sessionCheckWarning =
    "Не удалось перепроверить вход. Повторите проверку, когда связь восстановится.";

function uniqueId(matches: readonly { readonly id: string }[]) {
    return matches.length === 1 ? matches[0]!.id : "";
}

type View =
    | { readonly kind: "loading" | "anonymous" | "unavailable" }
    | {
          readonly kind: "authenticated" | "ending";
          readonly session: BrowserSession;
      };
export default function AuthPanel({
    onCheckService,
}: {
    readonly onCheckService: () => void;
}) {
    const [view, setView] = useState<View>({ kind: "loading" });

    const [refresh, setRefresh] = useState(0);

    const [guilds, setGuilds] = useState<readonly BrowserGuild[]>([]);

    const [guildsState, setGuildsState] = useState<
        "loading" | "ready" | "failed"
    >("ready");

    const [selection, setSelection] = useState<
        Pick<BrowserGuild, "id" | "voice" | "hasCurrentVoice">
    >({ id: "" });

    const guildId = selection.id;

    const [validatedRefresh, setValidatedRefresh] = useState<number | null>(
        null,
    );

    const [accessError, setAccessError] = useState("");

    const [channelsError, setChannelsError] = useState("");

    const [channels, setChannels] = useState<readonly BrowserChannel[]>([]);

    const [channelsState, setChannelsState] = useState<
        "idle" | "loading" | "ready" | "failed"
    >("idle");

    const [channelId, setChannelId] = useState("");

    const [message, setMessage] = useState("");

    const active = useRef<AbortController | null>(null);

    const logout = useRef<AbortController | null>(null);

    const ending = useRef(false);

    const confirmedSession = useRef<BrowserSession | null>(null);

    const focusRead = useRef<AbortController | null>(null);

    const fullRead = useRef(false);

    const accessVersion = useRef(0);

    useVoiceRoom(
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
        setGuilds([]);
        setSelection({ id: "" });
        setChannels([]);
        setChannelId("");
        setChannelsState("idle");
        setValidatedRefresh(null);
        setAccessError("");
        setChannelsError("");
        setView({ kind: "anonymous" });
        setMessage((current) =>
            current === sessionCheckWarning ? "" : current,
        );
    };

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
                        setRefresh((value) => value + 1);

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
            logout.current?.abort();
        };
    }, []);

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
                setMessage("Срок входа истёк. Войдите снова.");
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

        setGuildsState("loading");
        setAccessError("");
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

            const candidates = available.filter(
                (guild) => guild.hasCurrentVoice,
            );

            setGuilds(available);
            setSelection((previous) => {
                if (candidates.length === 1) {
                    return candidates[0]!;
                }

                return {
                    id: available.some(
                        (guild) =>
                            playableGuild(guild) && guild.id === previous.id,
                    )
                        ? previous.id
                        : "",
                };
            });
            setGuildsState("ready");
            setAccessError("");
            setValidatedRefresh(refresh);
        })()
            .catch((cause: unknown) => {
                if (!current || controller.signal.aborted) {
                    return;
                }

                if (cause instanceof ApiFailure && cause.status === 401) {
                    anonymous();
                } else {
                    setAccessError(authErrorDescription(cause));

                    if (signedIn) {
                        setGuildsState("failed");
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

    useEffect(() => {
        setChannels([]);
        setChannelsError("");

        if (!guildId || validatedRefresh !== refresh) {
            if (!guildId) {
                setChannelId("");
            }

            setChannelsState("idle");

            return;
        }

        const showChannels = (available: readonly BrowserChannel[]) => {
            setChannels(available);
            setChannelId(
                uniqueId(available.filter((channel) => channel.isCurrent)),
            );
            setChannelsState("ready");
            setChannelsError("");
        };

        if (selection.voice) {
            if ("error" in selection.voice) {
                setChannelsError(authMessage(selection.voice.error));
                setChannelsState("failed");
            } else {
                showChannels(selection.voice.channels);
            }

            return;
        }

        const controller = new AbortController();
        let current = true;

        setChannelsState("loading");
        void readChannels(guildId, controller.signal)
            .then((available) => {
                if (!current || controller.signal.aborted) {
                    return;
                }

                showChannels(available);
            })
            .catch((cause: unknown) => {
                if (!current || controller.signal.aborted) {
                    return;
                }

                if (cause instanceof ApiFailure && cause.status === 401) {
                    setRefresh((value) => value + 1);
                } else {
                    setChannelsError(authErrorDescription(cause));
                    setChannelsState("failed");
                }
            });

        return () => {
            current = false;
            controller.abort();
        };
    }, [guildId, refresh, validatedRefresh, selection]);

    const leave = async () => {
        if (view.kind !== "authenticated" || ending.current) {
            return;
        }

        ending.current = true;
        accessVersion.current++;
        focusRead.current?.abort();
        confirmedSession.current = null;
        active.current?.abort();
        setSelection({ id: "" });
        setChannels([]);
        setChannelId("");
        const controller = new AbortController();

        logout.current = controller;
        const deadline = setTimeout(() => {
            controller.abort();
            ending.current = false;
            setMessage("Проверяем результат выхода.");
            setRefresh((value) => value + 1);
        }, 5_000);

        setView({ kind: "ending", session: view.session });

        try {
            await logoutSession(view.session.csrfToken, controller.signal);
            setMessage("Вы вышли из аккаунта.");
        } catch {
            if (!controller.signal.aborted) {
                setMessage(
                    "Не удалось выйти. Проверьте соединение и попробуйте снова.",
                );
            }
        } finally {
            clearTimeout(deadline);
            ending.current = false;

            if (!controller.signal.aborted) {
                setRefresh((value) => value + 1);
            }
        }
    };

    const opening =
        view.kind === "loading" ||
        (view.kind === "authenticated" &&
            !guildId &&
            guildsState === "loading" &&
            validatedRefresh === null);
    const unavailable =
        view.kind === "unavailable" ||
        (view.kind === "authenticated" && guildsState === "failed");
    const verifiedChannels =
        validatedRefresh === refresh && channelsState === "ready"
            ? channels
            : [];

    return (
        <section
            className="auth-card workspace"
            data-auth={view.kind}
            data-manual-room={
                guildId && !selection.hasCurrentVoice ? true : undefined
            }
            aria-label="Плеер Discord"
        >
            <aside className="room-panel" aria-label="Комната Discord">
                <div className="room-panel-heading">
                    <span className="section-kicker">ПРОСЛУШИВАНИЕ</span>
                    <h2 id="account-heading">Ваша комната</h2>
                </div>
                {(view.kind === "authenticated" || view.kind === "ending") && (
                    <div className="account-profile">
                        <AccountAvatar
                            name={view.session.user.displayName}
                            url={view.session.user.avatarUrl}
                        />
                        <ParticipantName
                            name={view.session.user.displayName}
                            avatarUrl={view.session.user.avatarUrl}
                            className="account-name"
                        />
                    </div>
                )}
                <div
                    className="account-feedback"
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                >
                    {message && <p className="account-message">{message}</p>}
                    {view.kind === "unavailable" && (
                        <>
                            <p>Вход временно недоступен. Попробуйте позже.</p>
                            {accessError && <p>{accessError}</p>}
                        </>
                    )}
                    {view.kind === "anonymous" && !message && (
                        <p>
                            Войдите, чтобы увидеть доступные серверы и голосовые
                            каналы.
                        </p>
                    )}
                </div>
                {view.kind === "authenticated" || view.kind === "ending" ? (
                    <RoomPicker
                        guilds={guilds}
                        channels={channels}
                        guildId={guildId}
                        channelId={channelId}
                        guildsState={guildsState}
                        channelsState={channelsState}
                        accessError={accessError}
                        channelsError={channelsError}
                        disabled={view.kind === "ending"}
                        retryDisabled={
                            view.kind === "ending" ||
                            validatedRefresh !== refresh
                        }
                        onGuild={(id) => {
                            setChannelId("");
                            setChannels([]);
                            setChannelsState("idle");
                            setSelection({ id });
                        }}
                        onChannel={setChannelId}
                        onRetry={() => setSelection({ id: guildId })}
                    />
                ) : (
                    <div className="room-access-placeholder" />
                )}
                <div
                    className="account-controls"
                    aria-label="Действия аккаунта"
                >
                    {(view.kind === "authenticated" ||
                        view.kind === "ending") && (
                        <>
                            <ActionButton
                                label="Обновить доступ"
                                kind="refresh"
                                disabled={view.kind === "ending"}
                                onClick={() => setRefresh((value) => value + 1)}
                            />
                            <ActionButton
                                label={
                                    view.kind === "ending"
                                        ? "Выходим…"
                                        : "Выйти"
                                }
                                kind="logout"
                                disabled={view.kind === "ending"}
                                onClick={() => {
                                    void leave();
                                }}
                            />
                        </>
                    )}
                    {view.kind === "unavailable" && (
                        <ActionButton
                            label="Повторить проверку входа"
                            kind="refresh"
                            onClick={() => setRefresh((value) => value + 1)}
                        />
                    )}
                    {view.kind === "anonymous" && (
                        <a className="account-link" href="/auth/discord">
                            Войти через Discord{" "}
                            <span aria-hidden="true">↗</span>
                        </a>
                    )}
                </div>
            </aside>
            {view.kind === "authenticated" && guildId ? (
                <PlaybackPanel
                    key={`${view.session.csrfToken}:${guildId}`}
                    session={view.session}
                    guildId={guildId}
                    channels={verifiedChannels}
                    channelId={
                        verifiedChannels.some(
                            (channel) =>
                                channel.id === channelId && channel.isCurrent,
                        )
                            ? channelId
                            : ""
                    }
                    onAuthRequired={() => setRefresh((value) => value + 1)}
                    onCheckService={onCheckService}
                />
            ) : opening || view.kind === "ending" ? (
                <WorkspaceOpening />
            ) : (
                <WorkspaceWelcome
                    anonymous={view.kind === "anonymous"}
                    unavailable={unavailable}
                    guilds={guilds}
                />
            )}
        </section>
    );
}
