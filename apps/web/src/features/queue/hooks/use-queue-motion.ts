"use client";

import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";

import type { MoveNotice } from "@discordmusic/web/i18n/queue-messages";

export function useQueueHighlight(
    container: RefObject<HTMLDivElement | null>,
    identity: string,
    itemId: string | undefined,
    notice: MoveNotice,
) {
    const pending = useRef<{ identity: string; itemId: string } | null>(null);

    useLayoutEffect(() => {
        if (itemId) {
            pending.current = { identity, itemId };

            return;
        }

        if (notice === "waiting") {
            return;
        }

        const last = pending.current;

        pending.current = null;

        if (
            last?.identity !== identity ||
            notice === "changed" ||
            notice === "unconfirmed"
        ) {
            return;
        }

        const row = container.current?.querySelector<HTMLElement>(
            `[data-item-id="${last.itemId}"]`,
        );

        if (!row) {
            return;
        }

        // Cancelling a long move can put the original row outside the viewport.
        // Wait for it to come into view without moving focus or scrolling.
        let timer: number | undefined;
        const clear = () => row.removeAttribute("data-recent-move");
        const observer = new IntersectionObserver(([entry]) => {
            if (entry?.isIntersecting) {
                observer.disconnect();
                row.dataset.recentMove = "true";
                timer = window.setTimeout(clear, 2500);
            }
        });

        observer.observe(row);

        return () => {
            observer.disconnect();
            observer.takeRecords();
            window.clearTimeout(timer);
            clear();
        };
    }, [container, identity, itemId, notice]);
}

interface Row {
    readonly node: HTMLElement;
    readonly rect: DOMRect;
    readonly top: number;
    readonly moving: boolean;
}

export function useQueueMotion(
    container: RefObject<HTMLDivElement | null>,
    identity: string,
    version: number | string,
) {
    const previous = useRef<{
        identity: string;
        rows: Map<string, Row>;
    } | null>(null);

    const running = useRef<(() => void)[]>([]);

    useLayoutEffect(() => {
        const clear = () => {
            for (const dispose of running.current.splice(0)) {
                dispose();
            }
        };

        clear();
        const rows = new Map<string, Row>();

        for (const node of container.current?.querySelectorAll<HTMLElement>(
            "[data-queue-motion-id]",
        ) ?? []) {
            rows.set(node.dataset.queueMotionId!, {
                node,
                rect: node.getBoundingClientRect(),
                top: node.offsetTop,
                moving: node.matches(".queue-drag-slot, .queue-keyboard-slot"),
            });
        }

        const before = previous.current;
        const viewport = container.current
            ?.querySelector(".queue-scroll")
            ?.getBoundingClientRect();

        previous.current = { identity, rows };

        if (
            !before ||
            before.identity !== identity ||
            window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
            return clear;
        }

        const membershipChanged =
            rows.size !== before.rows.size ||
            [...rows.keys()].some((id) => !before.rows.has(id));

        let budget = 24;
        const animate = (node: HTMLElement, frames: Keyframe[]) => {
            const animation = node.animate(frames, {
                duration: 180,
                easing: "ease-out",
            });

            running.current.push(() => animation.cancel());
        };

        for (const [id, row] of rows) {
            if (budget-- <= 0) {
                break;
            }

            const old = before.rows.get(id);

            if (
                row.moving ||
                old?.moving ||
                row.node.matches(":focus-within")
            ) {
                budget++;
                continue;
            }

            if (!old) {
                animate(row.node, [{ opacity: 0 }, { opacity: 1 }]);
            } else if (
                Math.abs(old.top - row.top) > 1 ||
                Math.abs(old.rect.left - row.rect.left) > 1
            ) {
                animate(row.node, [
                    {
                        transform: `translate(${old.rect.left - row.rect.left}px, ${old.top - row.top}px)`,
                    },
                    { transform: "translate(0,0)" },
                ]);
            } else {
                budget++;
            }
        }

        if (!membershipChanged) {
            return clear;
        }

        for (const [id, old] of before.rows) {
            if (
                rows.has(id) ||
                budget <= 0 ||
                (viewport &&
                    (old.rect.bottom <= viewport.top ||
                        old.rect.top >= viewport.bottom))
            ) {
                continue;
            }

            budget--;
            const layer = document.createElement("div");

            layer.className = "queue-panel queue-motion-layer";
            layer.inert = true;
            layer.setAttribute("aria-hidden", "true");
            Object.assign(layer.style, {
                top: `${old.rect.top}px`,
                left: `${old.rect.left}px`,
                width: `${old.rect.width}px`,
                ...(viewport
                    ? {
                          clipPath: `inset(${Math.max(0, viewport.top - old.rect.top)}px 0 ${Math.max(0, old.rect.bottom - viewport.bottom)}px 0)`,
                      }
                    : {}),
            });
            const ghost = old.node.cloneNode(true) as HTMLElement;

            ghost.removeAttribute("data-queue-motion-id");
            ghost.removeAttribute("data-item-id");
            layer.append(ghost);
            document.body.append(layer);
            const animation = layer.animate(
                [{ opacity: 1 }, { opacity: 0, transform: "translateX(8px)" }],
                { duration: 160, easing: "ease-out" },
            );

            animation.onfinish = () => layer.remove();
            running.current.push(() => {
                animation.cancel();
                layer.remove();
            });
        }

        return clear;
    }, [container, identity, version]);

    useLayoutEffect(() => {
        const reset = () => {
            previous.current = null;

            for (const dispose of running.current.splice(0)) {
                dispose();
            }
        };
        const media = window.matchMedia("(prefers-reduced-motion: reduce)");
        const node = container.current;
        const onScroll = () => {
            // During a drag, offsets are relative to the list, not the viewport.
            if (!node?.querySelector(".queue-drag-slot")) {
                reset();
            }
        };

        node?.addEventListener("scroll", onScroll, {
            capture: true,
            passive: true,
        });
        window.addEventListener("resize", reset);
        document.addEventListener("visibilitychange", reset);
        media.addEventListener("change", reset);

        return () => {
            node?.removeEventListener("scroll", onScroll, true);
            window.removeEventListener("resize", reset);
            document.removeEventListener("visibilitychange", reset);
            media.removeEventListener("change", reset);
            reset();
        };
    }, [container]);
}
