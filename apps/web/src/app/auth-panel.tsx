"use client";

import { useEffect, useRef, useState } from "react";

import {
    ApiFailure,
    authErrorDescription,
    logoutSession,
    readChannels,
    readGuilds,
    readSession,
} from "@discordmusic/web/lib/auth";
import type {
    BrowserChannel,
    BrowserGuild,
    BrowserSession,
} from "@discordmusic/web/lib/auth";
import PlaybackPanel from "@discordmusic/web/app/playback-panel";

const sessionCheckWarning =
    "Не удалось перепроверить вход. Повторите проверку, когда связь восстановится.";

type View =
    | { readonly kind: "loading" | "anonymous" | "unavailable" }
    | {
          readonly kind: "authenticated" | "ending";
          readonly session: BrowserSession;
      };
export default function AuthPanel() {
    const [view, setView] = useState<View>({ kind: "loading" });

    const [refresh, setRefresh] = useState(0);

    const [guilds, setGuilds] = useState<readonly BrowserGuild[]>([]);

    const [guildsState, setGuildsState] = useState<
        "loading" | "ready" | "failed"
    >("ready");

    const [guildId, setGuildId] = useState("");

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

    const [channelReload, setChannelReload] = useState(0);

    const [message, setMessage] = useState("");

    const active = useRef<AbortController | null>(null);

    const logout = useRef<AbortController | null>(null);

    const ending = useRef(false);

    const confirmedSession = useRef<BrowserSession | null>(null);

    const focusRead = useRef<AbortController | null>(null);

    const fullRead = useRef(false);

    const accessVersion = useRef(0);

    const clearAccess = () => {
        accessVersion.current++;
        active.current?.abort();
        focusRead.current?.abort();
        fullRead.current = false;
        confirmedSession.current = null;
        setGuilds([]);
        setGuildId("");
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

            setGuilds(available);
            setGuildId((previous) =>
                available.some((guild) => guild.id === previous)
                    ? previous
                    : "",
            );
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

        const controller = new AbortController();
        let current = true;

        setChannelsState("loading");
        void readChannels(guildId, controller.signal)
            .then((available) => {
                if (!current || controller.signal.aborted) {
                    return;
                }

                setChannels(available);
                setChannelId((previous) =>
                    available.some((channel) => channel.id === previous)
                        ? previous
                        : "",
                );
                setChannelsState("ready");
                setChannelsError("");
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
    }, [guildId, refresh, validatedRefresh, channelReload]);

    const leave = async () => {
        if (view.kind !== "authenticated" || ending.current) {
            return;
        }

        ending.current = true;
        accessVersion.current++;
        focusRead.current?.abort();
        confirmedSession.current = null;
        active.current?.abort();
        setGuildId("");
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

    return (
        <section
            className="connection-card auth-card"
            aria-labelledby="account-heading"
        >
            <h2 id="account-heading">Ваш Discord</h2>
            {message && (
                <p className="account-message" aria-live="polite">
                    {message}
                </p>
            )}
            {view.kind === "loading" && (
                <p aria-live="polite">Проверяем вход…</p>
            )}
            {view.kind === "unavailable" && (
                <>
                    <p>Вход временно недоступен. Попробуйте позже.</p>
                    {accessError && <p>{accessError}</p>}
                    <button onClick={() => setRefresh((value) => value + 1)}>
                        Повторить проверку входа
                    </button>
                </>
            )}
            {view.kind === "anonymous" && (
                <>
                    <p>
                        Войдите, чтобы увидеть доступные серверы и голосовые
                        каналы.
                    </p>
                    <a className="account-link" href="/auth/discord">
                        Войти через Discord <span aria-hidden="true">↗</span>
                    </a>
                </>
            )}
            {(view.kind === "authenticated" || view.kind === "ending") && (
                <>
                    <p className="account-name">
                        {view.session.user.displayName}
                    </p>
                    {guildsState === "loading" ? (
                        <p aria-live="polite">Получаем доступные серверы…</p>
                    ) : guildsState === "failed" ? (
                        <div aria-live="polite">
                            <p>
                                Не удалось обновить доступ. Попробуйте ещё раз.
                            </p>
                            {accessError && <p>{accessError}</p>}
                        </div>
                    ) : guilds.length === 0 ? (
                        <p>Доступных серверов пока нет.</p>
                    ) : (
                        <>
                            <label className="account-label" htmlFor="guild">
                                Сервер
                            </label>
                            <select
                                id="guild"
                                value={guildId}
                                disabled={view.kind === "ending"}
                                onChange={(event) =>
                                    setGuildId(event.target.value)
                                }
                            >
                                <option value="">Выберите сервер</option>
                                {guilds.map((guild) => (
                                    <option key={guild.id} value={guild.id}>
                                        {guild.name}
                                    </option>
                                ))}
                            </select>
                            {channelsState === "loading" && (
                                <p aria-live="polite">
                                    Получаем голосовые каналы…
                                </p>
                            )}
                            {channelsState === "failed" && (
                                <div aria-live="polite">
                                    <p>
                                        Не удалось получить каналы. Обновите
                                        доступ.
                                    </p>
                                    {channelsError && <p>{channelsError}</p>}
                                    <button
                                        disabled={
                                            view.kind === "ending" ||
                                            validatedRefresh !== refresh
                                        }
                                        onClick={() =>
                                            setChannelReload(
                                                (value) => value + 1,
                                            )
                                        }
                                    >
                                        Повторить загрузку каналов
                                    </button>
                                </div>
                            )}
                            {channelsState === "ready" &&
                                (channels.length === 0 ? (
                                    <p>Доступных голосовых каналов нет.</p>
                                ) : (
                                    <>
                                        <label
                                            className="account-label"
                                            htmlFor="channel"
                                        >
                                            Голосовой канал
                                        </label>
                                        <select
                                            id="channel"
                                            value={channelId}
                                            disabled={view.kind === "ending"}
                                            onChange={(event) =>
                                                setChannelId(event.target.value)
                                            }
                                        >
                                            <option value="">
                                                Выберите канал
                                            </option>
                                            {channels.map((channel) => (
                                                <option
                                                    key={channel.id}
                                                    value={channel.id}
                                                >
                                                    {channel.name}
                                                    {channel.isCurrent
                                                        ? " (вы здесь)"
                                                        : ""}
                                                </option>
                                            ))}
                                        </select>
                                        <p>
                                            После смены канала в Discord
                                            обновите доступ.
                                        </p>
                                    </>
                                ))}
                        </>
                    )}
                    {view.kind === "authenticated" && guildId && (
                        <PlaybackPanel
                            key={`${view.session.csrfToken}:${guildId}`}
                            session={view.session}
                            guildId={guildId}
                            channelId={
                                channelsState === "ready" ? channelId : ""
                            }
                            onAuthRequired={() =>
                                setRefresh((value) => value + 1)
                            }
                        />
                    )}
                    <button
                        disabled={view.kind === "ending"}
                        onClick={() => setRefresh((value) => value + 1)}
                    >
                        Обновить доступ
                    </button>
                    <button
                        disabled={view.kind === "ending"}
                        onClick={() => {
                            void leave();
                        }}
                    >
                        {view.kind === "ending" ? "Выходим…" : "Выйти"}
                    </button>
                </>
            )}
        </section>
    );
}
