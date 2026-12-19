"use client";

import { useCallback, useEffect, useState } from "react";

import { readHealth } from "@discordmusic/web/lib/health";
import type { HealthStatus } from "@discordmusic/web/lib/health";
import ActionButton from "@discordmusic/web/app/action-button";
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
                    <span className="brand-name">
                        discord<span className="brand-light">music</span>
                    </span>
                </a>
                <h1 className="sr-only">
                    Discord Music — музыка для вашей комнаты
                </h1>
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
                    <ActionButton
                        label="Проверить снова"
                        kind="refresh"
                        className="service-refresh"
                        disabled={connection === "loading"}
                        onClick={checkService}
                    />
                </section>
            </header>
            <main aria-label="Музыкальная комната">
                <AuthPanel onCheckService={checkService} />
            </main>
            <footer className="app-footer">
                <span>Музыка объединяет.</span>
                <span>Звук остаётся в Discord.</span>
            </footer>
        </div>
    );
}
