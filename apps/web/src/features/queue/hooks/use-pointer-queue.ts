"use client";

import { useEffect, useRef } from "react";
import type { PointerEvent, RefObject } from "react";

export function usePointerQueue(
    container: RefObject<HTMLDivElement | null>,
    identity: string,
    enabled: boolean,
    callbacks: {
        start: (id: string) => void;
        move: (index: number) => void;
        drop: () => void;
        cancel: () => void;
    },
) {
    const latest = useRef(callbacks);

    latest.current = callbacks;

    const dispose = useRef<(() => void) | null>(null);

    useEffect(() => () => dispose.current?.(), [identity, enabled]);

    return (event: PointerEvent<HTMLButtonElement>, id: string) => {
        if (
            !enabled ||
            !event.isPrimary ||
            event.button !== 0 ||
            !container.current
        ) {
            return;
        }

        event.preventDefault();
        dispose.current?.();
        const handle = event.currentTarget;

        handle.focus({ preventScroll: true });
        const row = handle.closest<HTMLElement>("[data-item-id]");
        const viewport =
            container.current.querySelector<HTMLElement>(".queue-scroll");

        if (!row || !viewport) {
            return;
        }

        const rect = row.getBoundingClientRect();
        const ghost = row.cloneNode(true) as HTMLElement;
        const layer = document.createElement("div");
        const main = viewport.closest("main");

        ghost.inert = true;
        ghost.setAttribute("aria-hidden", "true");
        ghost.removeAttribute("data-item-id");
        ghost.removeAttribute("data-queue-motion-id");
        ghost
            .querySelectorAll("[id]")
            .forEach((node) => node.removeAttribute("id"));
        ghost.className = "queue-row queue-drag-ghost";
        Object.assign(ghost.style, {
            width: `${rect.width}px`,
            height: `${rect.height}px`,
        });
        layer.className = "queue-panel queue-drag-layer";
        layer.append(ghost);
        document.body.append(layer);
        let pointer = { x: event.clientX, y: event.clientY };
        const offset = { x: pointer.x - rect.left, y: pointer.y - rect.top };
        let frame = 0;
        let finished = false;
        const pointerId = event.pointerId;
        let lastFrame = performance.now();
        let scrollPosition = viewport.scrollTop;
        let wheelTarget: number | undefined;
        let wheelUntil = 0;
        const clampScroll = (top: number) =>
            Math.max(
                0,
                Math.min(viewport.scrollHeight - viewport.clientHeight, top),
            );

        handle.setPointerCapture(pointerId);
        latest.current.start(id);
        const bounds = () => {
            const box = viewport.getBoundingClientRect();
            const content = main?.getBoundingClientRect();

            return {
                left: Math.max(0, box.left, content?.left ?? 0),
                top: Math.max(0, box.top, content?.top ?? 0),
                right: Math.min(
                    innerWidth,
                    box.left + viewport.clientWidth,
                    content?.right ?? innerWidth,
                ),
                bottom: Math.min(
                    innerHeight,
                    box.top + viewport.clientHeight,
                    content?.bottom ?? innerHeight,
                ),
            };
        };
        const inside = (area: ReturnType<typeof bounds>) =>
            pointer.x >= area.left &&
            pointer.x < area.right &&
            pointer.y >= area.top &&
            pointer.y < area.bottom;

        const choose = () => {
            const siblings = [
                ...viewport.querySelectorAll<HTMLElement>("[data-item-id]"),
            ]
                .filter((node) => node.dataset.itemId !== id)
                .sort((a, b) => a.offsetTop - b.offsetTop);
            const at = siblings.findIndex((node) => {
                const top =
                    node.parentElement!.getBoundingClientRect().top +
                    node.offsetTop;

                return pointer.y < top + node.offsetHeight / 2;
            });

            latest.current.move(at < 0 ? siblings.length : at);
        };
        const tick = (now: number) => {
            const area = bounds();

            if (!inside(area)) {
                finish(false);

                return;
            }

            Object.assign(layer.style, {
                left: `${area.left}px`,
                top: `${area.top}px`,
                width: `${area.right - area.left}px`,
                height: `${area.bottom - area.top}px`,
            });
            const width = area.right - area.left;
            const height = area.bottom - area.top;
            const x = Math.max(
                0,
                Math.min(width - rect.width, pointer.x - area.left - offset.x),
            );
            const y = Math.max(
                0,
                Math.min(height - rect.height, pointer.y - area.top - offset.y),
            );

            ghost.style.transform = `translate(${x}px, ${y}px)`;
            const elapsed = Math.max(0, Math.min(now - lastFrame, 32));

            lastFrame = now;

            if (wheelTarget !== undefined) {
                const distance = wheelTarget - scrollPosition;

                if (Math.abs(distance) <= 0.5) {
                    scrollPosition = wheelTarget;

                    if (now >= wheelUntil) {
                        wheelTarget = undefined;
                    }
                } else {
                    scrollPosition +=
                        Math.sign(distance) *
                        Math.min(
                            Math.abs(distance) * (1 - Math.exp(-elapsed / 80)),
                            elapsed * 0.85,
                        );
                }
            } else {
                const zone = Math.min(52, height / 3);
                const towardTop = Math.max(
                    0,
                    1 - (pointer.y - area.top) / zone,
                );
                const towardBottom = Math.max(
                    0,
                    1 - (area.bottom - pointer.y) / zone,
                );
                const speed = 0.42 * (towardBottom ** 2 - towardTop ** 2);

                scrollPosition += speed * elapsed;
            }

            scrollPosition = clampScroll(scrollPosition);

            if (viewport.scrollTop !== Math.round(scrollPosition)) {
                viewport.scrollTop = scrollPosition;
            }

            choose();
            frame = requestAnimationFrame(tick);
        };
        const finish = (commit: boolean) => {
            if (finished) {
                return;
            }

            finished = true;
            cancelAnimationFrame(frame);
            layer.remove();
            handle.removeEventListener("pointermove", move);
            handle.removeEventListener("pointerup", up);
            handle.removeEventListener("pointercancel", cancel);
            viewport.removeEventListener("wheel", wheel);
            document.removeEventListener("keydown", key);
            document.removeEventListener("visibilitychange", cancel);
            handle.removeEventListener("lostpointercapture", cancel);

            if (handle.hasPointerCapture(pointerId)) {
                handle.releasePointerCapture(pointerId);
            }

            window.removeEventListener("blur", cancel);
            window.removeEventListener("resize", cancel);
            dispose.current = null;

            if (commit) {
                latest.current.drop();
            } else {
                latest.current.cancel();
            }
        };
        const move = (value: globalThis.PointerEvent) => {
            if (value.pointerId === pointerId) {
                value.preventDefault();
                pointer = { x: value.clientX, y: value.clientY };

                if (!inside(bounds())) {
                    finish(false);
                }
            }
        };
        const up = (value: globalThis.PointerEvent) => {
            if (value.pointerId === pointerId) {
                pointer = { x: value.clientX, y: value.clientY };
                const commit = inside(bounds());

                if (commit) {
                    choose();
                }

                finish(commit);
            }
        };
        const cancel = () => finish(false);
        const wheel = (value: WheelEvent) => {
            if (value.ctrlKey || !value.deltaY) {
                return;
            }

            value.preventDefault();
            const unit =
                value.deltaMode === WheelEvent.DOM_DELTA_PAGE
                    ? viewport.clientHeight
                    : value.deltaMode === WheelEvent.DOM_DELTA_LINE
                      ? 20
                      : 1;
            const delta = Math.max(
                -viewport.clientHeight,
                Math.min(viewport.clientHeight, value.deltaY * unit),
            );

            wheelTarget = clampScroll((wheelTarget ?? scrollPosition) + delta);
            wheelUntil = performance.now() + 180;
        };
        const key = (value: KeyboardEvent) => {
            if (value.key === "Escape") {
                value.preventDefault();
                cancel();
            }
        };

        dispose.current = cancel;
        handle.addEventListener("pointermove", move, { passive: false });
        handle.addEventListener("pointerup", up);
        handle.addEventListener("pointercancel", cancel);
        viewport.addEventListener("wheel", wheel, { passive: false });
        document.addEventListener("keydown", key);
        document.addEventListener("visibilitychange", cancel);
        handle.addEventListener("lostpointercapture", cancel);
        window.addEventListener("blur", cancel);
        window.addEventListener("resize", cancel);
        frame = requestAnimationFrame(tick);
    };
}
