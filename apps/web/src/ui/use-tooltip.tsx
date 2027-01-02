"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

export interface TooltipOptions {
    readonly label: string;
    readonly tooltipContent?: ReactNode;
    readonly tooltipClassName?: string;
    readonly overflowSelector?: string | undefined;
}

function clipped(text: Element) {
    return (
        text.scrollWidth > text.clientWidth ||
        text.scrollHeight > text.clientHeight
    );
}

function measuredText(anchor: HTMLElement, selector: string) {
    return selector === ":scope" ? anchor : anchor.querySelector(selector);
}

export function useTooltip(
    {
        label,
        tooltipContent,
        tooltipClassName = "",
        overflowSelector,
    }: TooltipOptions,
    preferLeft = false,
) {
    const id = useId();

    const anchor = useRef<HTMLElement | null>(null);

    const measuredAnchor = useRef<DOMRect | null>(null);

    const tooltip = useRef<HTMLSpanElement | null>(null);

    const touchName = useRef(false);

    const [open, setOpen] = useState(false);

    const [position, setPosition] = useState<{
        left: number;
        top: number;
    } | null>(null);

    useLayoutEffect(() => {
        if (!open || !anchor.current || !tooltip.current) {
            return;
        }

        if (overflowSelector) {
            const text = measuredText(anchor.current, overflowSelector);

            if (!text || !clipped(text)) {
                setOpen(false);

                return;
            }
        }

        const viewport = window.visualViewport;
        const left = (viewport?.offsetLeft ?? 0) + 8;
        const top = (viewport?.offsetTop ?? 0) + 8;
        const width = viewport?.width ?? document.documentElement.clientWidth;
        const height =
            viewport?.height ?? document.documentElement.clientHeight;
        const right = left + Math.max(0, width - 16);
        const bottom = top + Math.max(0, height - 16);
        const tip = tooltip.current;

        tip.style.maxWidth = `${Math.max(1, Math.min(240, width - 16))}px`;
        tip.style.maxHeight = `${Math.max(1, height - 16)}px`;
        const size = tip.getBoundingClientRect();
        const button = anchor.current.getBoundingClientRect();
        const beside = button.left - 8 - size.width;

        measuredAnchor.current = button;

        if (preferLeft && beside >= left && button.left <= right) {
            const centered = button.top + (button.height - size.height) / 2;

            setPosition({
                left: beside,
                top: Math.max(top, Math.min(centered, bottom - size.height)),
            });

            return;
        }

        const above = button.top - 8 - size.height;
        const below = button.bottom + 8;
        const preferred =
            above >= top || button.top - top >= bottom - button.bottom
                ? above
                : below;

        setPosition({
            left: Math.max(
                left,
                Math.min(
                    button.left + (button.width - size.width) / 2,
                    right - size.width,
                ),
            ),
            top: Math.max(top, Math.min(preferred, bottom - size.height)),
        });
    }, [open, label, preferLeft, overflowSelector]);

    useEffect(() => {
        if (!open) {
            return;
        }

        const hide = () => setOpen(false);
        const text =
            overflowSelector && anchor.current
                ? measuredText(anchor.current, overflowSelector)
                : null;
        const observer = text
            ? new ResizeObserver(() => {
                  if (!clipped(text)) {
                      hide();
                  }
              })
            : null;

        if (text) {
            observer?.observe(text);
        }

        const onScroll = (event: Event) => {
            // A blurred URL field may scroll back after a sibling gets focus.
            if (
                event.target === window ||
                (event.target instanceof Node &&
                    event.target.contains(anchor.current))
            ) {
                // Focus can scroll before layout and dispatch the event afterwards.
                const before = measuredAnchor.current;
                const target = anchor.current;

                if (before && target && target === document.activeElement) {
                    const now = target.getBoundingClientRect();

                    if (now.left === before.left && now.top === before.top) {
                        return;
                    }
                }

                hide();
            }
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                hide();
            }
        };

        window.addEventListener("scroll", onScroll, true);
        window.addEventListener("resize", hide);
        window.addEventListener("keydown", escape);
        window.visualViewport?.addEventListener("resize", hide);
        window.visualViewport?.addEventListener("scroll", hide);

        return () => {
            observer?.disconnect();
            window.removeEventListener("scroll", onScroll, true);
            window.removeEventListener("resize", hide);
            window.removeEventListener("keydown", escape);
            window.visualViewport?.removeEventListener("resize", hide);
            window.visualViewport?.removeEventListener("scroll", hide);
        };
    }, [open, overflowSelector]);

    const show = (button: HTMLElement) => {
        if (open) {
            return;
        }

        if (overflowSelector) {
            const text = measuredText(button, overflowSelector);

            if (!text || !clipped(text)) {
                return;
            }
        }

        anchor.current = button;
        setPosition(null);
        setOpen(true);
    };

    const overlay =
        open &&
        createPortal(
            <span
                ref={tooltip}
                id={id}
                role="tooltip"
                className={`action-tooltip ${tooltipClassName}`}
                style={{
                    left: position?.left ?? 0,
                    top: position?.top ?? 0,
                    visibility: position ? "visible" : "hidden",
                }}
            >
                {tooltipContent ?? label}
            </span>,
            anchor.current?.closest("dialog") ?? document.body,
        );

    return {
        show,
        hide: () => setOpen(false),
        touchName,
        description: open ? id : undefined,
        overlay,
    };
}
