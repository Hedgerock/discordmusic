"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import type { VisualizationFeed } from "@discordmusic/web/lib/visualization";
import { VisualizationLoop } from "@discordmusic/web/lib/visualization-loop";
import type { VisualNotice } from "@discordmusic/web/lib/visualization-loop";
import {
    spectrumRenderer,
    tunnelRenderer,
} from "@discordmusic/web/lib/visualization-renderer";
import type { VisualRenderer } from "@discordmusic/web/lib/visualization-renderer";
import {
    defaultVisualSettings,
    loadVisualSettings,
    saveVisualSettings,
} from "@discordmusic/web/lib/visualization-settings";
import type { VisualSettings } from "@discordmusic/web/lib/visualization-settings";

const notices: Record<VisualNotice, string> = {
    waiting: "Включите трек, чтобы увидеть визуализацию.",
    offline: "Визуализация ожидает подтверждения связи.",
    warming: "Готовим аудиовизуализацию…",
    ready: "Визуализация по звуку бота",
    paused: "Пауза · изображение зафиксировано",
    reduced: "Уменьшенное движение · неподвижный вид",
    stale: "Нет свежих аудиоданных. Изображение приостановлено.",
    unavailable: "Аудиоанализ недоступен. Изображение приостановлено.",
    invalid: "Данные визуализации некорректны. Изображение приостановлено.",
};

function ViewIcon({
    kind,
}: {
    readonly kind: "tunnel" | "ordinary" | "color";
}) {
    return (
        <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
            focusable="false"
        >
            {kind === "tunnel" ? (
                <>
                    <ellipse
                        cx="12"
                        cy="12"
                        rx="9"
                        ry="5"
                        transform="rotate(-35 12 12)"
                    />
                    <ellipse
                        cx="12"
                        cy="12"
                        rx="6"
                        ry="9"
                        transform="rotate(35 12 12)"
                    />
                    <circle cx="12" cy="12" r="2" />
                </>
            ) : kind === "ordinary" ? (
                <path
                    strokeLinecap="round"
                    d="M4 10v4m4-8v12m4-15v18m4-15v12m4-8v4"
                />
            ) : (
                <>
                    <path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.5-3.3c-.6-.7-.2-1.7.7-1.7H17a4 4 0 0 0 4-4c0-5-4-9-9-9Z" />
                    <circle cx="7.5" cy="10" r=".7" />
                    <circle cx="11" cy="6.5" r=".7" />
                    <circle cx="16" cy="8.5" r=".7" />
                </>
            )}
        </svg>
    );
}
function VisualCanvas({
    mode,
    feed,
    settings,
    onFailure,
    onNotice,
}: {
    readonly mode: "tunnel" | "ordinary";
    readonly feed: VisualizationFeed;
    readonly settings: VisualSettings;
    readonly onFailure: () => void;
    readonly onNotice: (notice: VisualNotice) => void;
}) {
    const host = useRef<HTMLDivElement>(null);

    const loop = useRef<VisualizationLoop | null>(null);

    const latestSettings = useRef(settings);

    useEffect(() => {
        latestSettings.current = settings;
        loop.current?.configure(settings);
    }, [settings]);

    useEffect(() => {
        // Strict Mode repeats effects without replacing React-owned DOM. Each setup owns a fresh Canvas.
        const canvas = document.createElement("canvas");

        canvas.className = "visualization-canvas";
        canvas.dataset.renderer = mode;
        canvas.setAttribute("aria-hidden", "true");
        host.current!.replaceChildren(canvas);
        let renderer: VisualRenderer | undefined;
        let ownedLoop: VisualizationLoop | undefined;

        try {
            renderer =
                mode === "tunnel"
                    ? tunnelRenderer(canvas)
                    : spectrumRenderer(canvas);
            ownedLoop = new VisualizationLoop(
                canvas,
                renderer,
                feed,
                latestSettings.current,
                onNotice,
                onFailure,
            );
            loop.current = ownedLoop;
        } catch {
            renderer?.dispose();
            canvas.remove();
            onFailure();
        }

        return () => {
            ownedLoop?.dispose();

            if (!ownedLoop) {
                renderer?.dispose();
            }

            canvas.remove();

            if (loop.current === ownedLoop) {
                loop.current = null;
            }
        };
    }, [mode, feed, onNotice, onFailure]);

    return (
        <div
            ref={host}
            className="visualization-canvas-host"
            aria-hidden="true"
        />
    );
}
export default function VisualizationPanel({
    feed,
}: {
    readonly feed: VisualizationFeed;
}) {
    const [settings, setSettings] = useState(defaultVisualSettings);

    const [expanded, setExpanded] = useState(false);

    const [failed, setFailed] = useState<"tunnel" | "all" | null>(null);

    const [attempt, setAttempt] = useState(0);

    const [notice, setNotice] = useState<VisualNotice>("offline");

    const settingsId = useId();

    useEffect(() => {
        try {
            setSettings(loadVisualSettings(window.localStorage));
        } catch {
            /* Memory defaults remain usable. */
        }
    }, []);

    const update = (value: VisualSettings) => {
        setSettings(value);

        try {
            saveVisualSettings(window.localStorage, value);
        } catch {
            /* Storage access itself may be blocked. */
        }
    };
    const choose = (view: VisualSettings["view"]) => {
        setFailed(null);
        setAttempt((value) => value + 1);
        update({ ...settings, view });
    };
    const mode = settings.view === "tunnel" && !failed ? "tunnel" : "ordinary";

    const fail = useCallback(() => {
        setFailed(mode === "tunnel" ? "tunnel" : "all");
    }, [mode]);

    const changedNotice = useCallback(
        (value: VisualNotice) => setNotice(value),
        [],
    );

    return (
        <section className="visualization" aria-label="Визуализация">
            <div className="visualization-toolbar">
                <span className="visualization-label">Аудиовизуализация</span>
                <div
                    className="visualization-tools"
                    role="group"
                    aria-label="Вид визуализации"
                >
                    <button
                        className="player-button"
                        aria-label="Туннель"
                        aria-pressed={settings.view === "tunnel"}
                        onClick={() => choose("tunnel")}
                    >
                        <ViewIcon kind="tunnel" />
                        <span className="control-tooltip" aria-hidden="true">
                            Туннель
                        </span>
                    </button>
                    <button
                        className="player-button"
                        aria-label="Обычный плеер"
                        aria-pressed={settings.view === "ordinary"}
                        onClick={() => choose("ordinary")}
                    >
                        <ViewIcon kind="ordinary" />
                        <span className="control-tooltip" aria-hidden="true">
                            Обычный плеер
                        </span>
                    </button>
                    <button
                        className="player-button"
                        aria-label="Цвет визуализации"
                        aria-expanded={expanded}
                        aria-controls={settingsId}
                        onClick={() => setExpanded(!expanded)}
                    >
                        <ViewIcon kind="color" />
                        <span className="control-tooltip" aria-hidden="true">
                            Цвет визуализации
                        </span>
                    </button>
                </div>
            </div>
            <fieldset
                className="visualization-settings"
                id={settingsId}
                hidden={!expanded}
            >
                <legend>Оформление</legend>
                <label className="visualization-color">
                    Базовый цвет
                    <input
                        type="color"
                        value={settings.color}
                        onChange={(event) =>
                            update({ ...settings, color: event.target.value })
                        }
                    />
                </label>
                <label className="visualization-auto">
                    <input
                        type="checkbox"
                        checked={settings.autoColor}
                        onChange={(event) =>
                            update({
                                ...settings,
                                autoColor: event.target.checked,
                            })
                        }
                    />
                    Плавная смена цвета
                </label>
                <p>
                    Смена цвета действует во время воспроизведения. Настройки
                    сохраняются в этом браузере.
                </p>
            </fieldset>
            <div
                className="visualization-stage"
                data-visual-status={notice}
                data-visual-view={failed === "all" ? "static" : mode}
            >
                {failed !== "all" && (
                    <VisualCanvas
                        key={`${mode}:${attempt}`}
                        mode={mode}
                        feed={feed}
                        settings={settings}
                        onFailure={fail}
                        onNotice={changedNotice}
                    />
                )}
                <span className="visualization-mark" aria-hidden="true">
                    DISCORD MUSIC / {mode === "tunnel" ? "TUNNEL" : "SPECTRUM"}
                </span>
            </div>
            <p
                className="visualization-notice"
                role="status"
                aria-live="polite"
            >
                {failed === "all"
                    ? "Графика недоступна."
                    : failed === "tunnel"
                      ? "Туннель недоступен. Включён обычный вид."
                      : notices[notice]}
            </p>
            <p className="visualization-caption">
                Звук воспроизводится в Discord. Визуализация следует позиции
                бота.
            </p>
        </section>
    );
}
