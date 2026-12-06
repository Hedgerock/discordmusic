"use client";

import { useEffect, useState } from "react";

import { readHealth } from "@discordmusic/web/lib/health";
import type { HealthStatus } from "@discordmusic/web/lib/health";
import AuthPanel from "@discordmusic/web/app/auth-panel";

type ConnectionState = HealthStatus | "loading" | "failed";
const labels: Record<ConnectionState, string> = {
    loading: "Проверяем доступность…",
    ready: "Сервис готов",
    unavailable: "Сервис пока не готов",
    failed: "Не удалось подключиться",
};
const descriptions: Record<ConnectionState, string> = {
    loading: "Устанавливаем соединение с музыкальным сервисом.",
    ready: "Соединение установлено.",
    unavailable: "Соединение установлено. Воспроизведение пока недоступно.",
    failed: "Проверьте соединение и попробуйте ещё раз.",
};

export default function HomePage() {
    const [connection, setConnection] = useState<ConnectionState>("loading");

    const [attempt, setAttempt] = useState(0);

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
        <div className="shell">
            <header className="topbar">
                <a
                    className="brand"
                    href="/"
                    aria-label="Discord Music — главная"
                >
                    <span className="brand-mark" aria-hidden="true">
                        ♫
                    </span>
                    <span>
                        discord<span className="brand-light">music</span>
                    </span>
                </a>
                <span className="version">Ранняя версия</span>
            </header>
            <main>
                <div className="eyebrow">
                    <span aria-hidden="true" /> В одном ритме
                </div>
                <h1>
                    Слушайте.
                    <br />
                    <span>Вместе.</span>
                </h1>
                <p className="intro">
                    Ваше пространство для совместного прослушивания музыки в
                    Discord.
                </p>
                <section
                    className="connection-card"
                    aria-labelledby="connection-heading"
                >
                    <div className="card-topline">
                        <span className="card-icon" aria-hidden="true">
                            ⌁
                        </span>
                        <h2 id="connection-heading">Подключение к сервису</h2>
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
                            <strong>{labels[connection]}</strong>
                            <p>{descriptions[connection]}</p>
                        </div>
                    </div>
                    <button
                        disabled={connection === "loading"}
                        onClick={() => {
                            setConnection("loading");
                            setAttempt((value) => value + 1);
                        }}
                    >
                        Проверить снова <span aria-hidden="true">↗</span>
                    </button>
                </section>
                <AuthPanel />
                <p className="coming-next">
                    Войдите и выберите сервер, чтобы управлять музыкой в
                    Discord.
                </p>
            </main>
            <footer>
                <span>Музыка объединяет.</span>
                <span>Звук остаётся в Discord.</span>
            </footer>
        </div>
    );
}
