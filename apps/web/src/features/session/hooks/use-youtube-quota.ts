"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { ApiFailure } from "@discordmusic/web/api/auth";
import type { BrowserSession } from "@discordmusic/web/api/auth";
import { readYoutubeQuota } from "@discordmusic/web/api/youtube-quota";
import type { QuotaReading } from "@discordmusic/web/api/youtube-quota";

interface View {
    readonly reading: QuotaReading | "loading" | "failed" | "stale";
    readonly failed: boolean;
}

export function useYoutubeQuota(session: BrowserSession, recheck: () => void) {
    const [view, setView] = useState<View | null>(null);

    const [refreshing, setRefreshing] = useState(false);

    const active = useRef<AbortController | null>(null);

    const timer = useRef<number | undefined>(undefined);

    const stop = useCallback(() => {
        window.clearTimeout(timer.current);
        active.current?.abort();
        active.current = null;
    }, []);

    const close = useCallback(() => {
        stop();
        setView(null);
        setRefreshing(false);
    }, [stop]);

    const open = view !== null;
    const reading = view?.reading;

    useEffect(() => stop, [stop]);

    useEffect(() => {
        if (!open) {
            return;
        }

        const hide = () => {
            if (document.hidden) {
                close();
            }
        };

        document.addEventListener("visibilitychange", hide);
        window.addEventListener("pagehide", close);

        return () => {
            document.removeEventListener("visibilitychange", hide);
            window.removeEventListener("pagehide", close);
        };
    }, [open, close]);

    useEffect(() => {
        if (!reading || typeof reading === "string") {
            return;
        }

        // A failed refresh may keep the last observation, but never across quota days.
        const timeout = setTimeout(() => {
            setView((current) =>
                current?.reading === reading
                    ? { ...current, reading: "stale" }
                    : current,
            );
        }, reading.reset - reading.measured);

        return () => clearTimeout(timeout);
    }, [reading]);

    const load = useCallback(async () => {
        if (active.current || document.hidden) {
            return;
        }

        window.clearTimeout(timer.current);
        const request = new AbortController();

        active.current = request;
        setView((current) => current ?? { reading: "loading", failed: false });
        setRefreshing(true);

        try {
            const next = await readYoutubeQuota(
                session.csrfToken,
                request.signal,
            );

            if (!request.signal.aborted) {
                setView({ reading: next, failed: false });
            }
        } catch (cause) {
            if (request.signal.aborted) {
                return;
            }

            if (
                cause instanceof ApiFailure &&
                (cause.status === 401 || cause.status === 403)
            ) {
                close();
                recheck();

                return;
            }

            setView((current) => ({
                reading:
                    current && typeof current.reading !== "string"
                        ? current.reading
                        : "failed",
                failed: true,
            }));
        } finally {
            if (active.current === request) {
                active.current = null;
                setRefreshing(false);
            }
        }
    }, [close, recheck, session.csrfToken]);

    useEffect(() => {
        if (!view || refreshing || view.reading === "unavailable") {
            return;
        }

        // Schedule after completion so a slow response never races the next read.
        timer.current = window.setTimeout(load, view.failed ? 15_000 : 5_000);

        return () => window.clearTimeout(timer.current);
    }, [load, refreshing, view]);

    return { open, reading, failed: view?.failed, refreshing, close, load };
}
