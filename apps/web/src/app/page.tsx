"use client";

import { useCallback, useEffect, useState } from "react";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { readHealth } from "@discordmusic/web/api/health";
import type { HealthStatus } from "@discordmusic/web/api/health";
import ActionButton from "@discordmusic/web/ui/action-button";
import TooltipButton from "@discordmusic/web/ui/tooltip-button";
import AuthPanel from "@discordmusic/web/features/session/auth-panel";

type ConnectionState = HealthStatus | "loading" | "failed";

function LanguageSwitch() {
    const { locale, ready, messages, selectLocale } = useLocale();

    return (
        <div
            className="locale-switch"
            role="group"
            aria-label={messages.language}
        >
            <TooltipButton
                lang="ru"
                label="Русский"
                aria-pressed={ready && locale === "ru"}
                onClick={() => selectLocale("ru")}
            >
                RU
            </TooltipButton>
            <TooltipButton
                lang="en"
                label="English"
                aria-pressed={ready && locale === "en"}
                onClick={() => selectLocale("en")}
            >
                EN
            </TooltipButton>
        </div>
    );
}

export default function HomePage() {
    const { messages, ready, locale } = useLocale();

    const [connection, setConnection] = useState<ConnectionState>("loading");

    const [attempt, setAttempt] = useState(0);

    const checkService = useCallback(() => {
        setConnection("loading");
        setAttempt((value) => value + 1);
    }, []);

    useEffect(() => {
        let active = true;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5_000);

        void readHealth(controller.signal)
            .then(
                (status) => {
                    if (active) {
                        setConnection(status);
                    }
                },
                () => {
                    if (active) {
                        setConnection("failed");
                    }
                },
            )
            .finally(() => clearTimeout(timeout));

        return () => {
            active = false;
            clearTimeout(timeout);
            controller.abort();
        };
    }, [attempt]);

    return (
        <div className="shell" data-locale-ready={ready}>
            <title>{messages.title}</title>
            <meta name="description" content={messages.description} />
            <link rel="canonical" href="/" />
            <meta property="og:type" content="website" />
            <meta property="og:site_name" content="Discord Music" />
            <meta property="og:title" content={messages.title} />
            <meta property="og:description" content={messages.description} />
            <meta
                property="og:locale"
                content={locale === "ru" ? "ru_RU" : "en_US"}
            />
            <meta name="twitter:card" content="summary" />
            <meta name="twitter:title" content={messages.title} />
            <meta name="twitter:description" content={messages.description} />
            <header className="topbar">
                <a className="brand" href="/" aria-label={messages.home}>
                    <span className="brand-mark" aria-hidden="true" />
                    <span className="brand-name">
                        discord<span className="brand-light">music</span>
                    </span>
                </a>
                <h1 className="sr-only">{messages.heading}</h1>
                <section
                    className="connection-card"
                    aria-labelledby="connection-heading"
                >
                    <div className="card-topline">
                        <span className="card-icon" aria-hidden="true">
                            ⌁
                        </span>
                        <h2 id="connection-heading">{messages.connection}</h2>
                    </div>
                    <div
                        className="connection-status"
                        role="status"
                        aria-live="polite"
                        aria-atomic="true"
                    >
                        <span
                            className={`status-dot ${connection}`}
                            aria-hidden="true"
                        />
                        <div>
                            <strong>{messages.health[connection].label}</strong>
                            <p>{messages.health[connection].description}</p>
                        </div>
                    </div>
                    <ActionButton
                        label={messages.refresh}
                        kind="refresh"
                        className="service-refresh"
                        disabled={connection === "loading"}
                        onClick={checkService}
                    />
                </section>
                <LanguageSwitch />
            </header>
            <main aria-label={messages.room}>
                <AuthPanel onCheckService={checkService} />
            </main>
            <footer className="app-footer">
                <span>{messages.together}</span>
                <span>{messages.audio}</span>
            </footer>
        </div>
    );
}
