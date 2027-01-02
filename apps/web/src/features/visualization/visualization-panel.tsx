"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { productName } from "@discordmusic/web/i18n/brand";
import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { visualMessages } from "@discordmusic/web/i18n/visual-messages";
import TooltipButton from "@discordmusic/web/ui/tooltip-button";
import { usePalette } from "@discordmusic/web/features/visualization/hooks/use-palette";
import type { VisualizationFeed } from "@discordmusic/web/features/visualization/visualization";
import { VisualizationLoop } from "@discordmusic/web/features/visualization/visualization-loop";
import type { VisualNotice } from "@discordmusic/web/features/visualization/visualization-loop";
import {
    spectrumRenderer,
    tunnelRenderer,
} from "@discordmusic/web/features/visualization/visualization-renderer";
import type { VisualRenderer } from "@discordmusic/web/features/visualization/visualization-renderer";
import {
    defaultVisualSettings,
    loadVisualSettings,
    saveVisualSettings,
} from "@discordmusic/web/features/visualization/visualization-settings";
import type { VisualSettings } from "@discordmusic/web/features/visualization/visualization-settings";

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
    const { locale } = useLocale();

    const [settings, setSettings] = useState(defaultVisualSettings);

    const { expanded, settingsId, panel, toggle } = usePalette();

    const [failed, setFailed] = useState<"tunnel" | "all" | null>(null);

    const [attempt, setAttempt] = useState(0);

    const [notice, setNotice] = useState<VisualNotice>("offline");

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
    const t = visualMessages[locale];
    const mode = settings.view === "tunnel" && !failed ? "tunnel" : "ordinary";

    const fail = useCallback(() => {
        setFailed(mode === "tunnel" ? "tunnel" : "all");
    }, [mode]);

    const changedNotice = useCallback(
        (value: VisualNotice) => setNotice(value),
        [],
    );

    return (
        <section className="visualization" aria-label={t.heading}>
            <div className="visualization-toolbar">
                <span className="visualization-label">{t.label}</span>
                <div
                    className="visualization-tools"
                    role="group"
                    aria-label={t.view}
                >
                    <TooltipButton
                        className="player-button"
                        label={t.tunnel}
                        aria-pressed={settings.view === "tunnel"}
                        onClick={() => choose("tunnel")}
                    >
                        <ViewIcon kind="tunnel" />
                    </TooltipButton>
                    <TooltipButton
                        className="player-button"
                        label={t.ordinary}
                        aria-pressed={settings.view === "ordinary"}
                        onClick={() => choose("ordinary")}
                    >
                        <ViewIcon kind="ordinary" />
                    </TooltipButton>
                    <TooltipButton
                        className="player-button"
                        label={t.color}
                        aria-expanded={expanded}
                        aria-controls={settingsId}
                        onClick={(event) => toggle(event.currentTarget)}
                    >
                        <ViewIcon kind="color" />
                    </TooltipButton>
                </div>
            </div>
            <fieldset
                ref={panel}
                className="visualization-settings"
                id={settingsId}
                hidden={!expanded}
            >
                <legend>{t.appearance}</legend>
                <label className="visualization-color">
                    {t.base}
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
                    {t.automatic}
                </label>
                <p>{t.hint}</p>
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
                    {productName.toUpperCase()} /{" "}
                    {mode === "tunnel" ? "TUNNEL" : "SPECTRUM"}
                </span>
            </div>
            <p
                className="visualization-notice"
                role="status"
                aria-live="polite"
            >
                {failed === "all"
                    ? t.unavailable
                    : failed === "tunnel"
                      ? t.fallback
                      : t.notices[notice]}
            </p>
            <p className="visualization-caption">{t.caption}</p>
        </section>
    );
}
