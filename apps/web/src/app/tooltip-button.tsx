"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { createPortal } from "react-dom";

export default function TooltipButton({
    label,
    children,
    tooltipContent,
    tooltipClassName = "",
    overflowSelector,
    ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
    readonly label: string;
    readonly tooltipContent?: ReactNode;
    readonly tooltipClassName?: string;
    readonly overflowSelector?: string;
}) {
    const id = useId();

    const anchor = useRef<HTMLButtonElement | null>(null);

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
    }, [open, label]);

    useEffect(() => {
        if (!open) {
            return;
        }

        const hide = () => setOpen(false);
        const escape = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                hide();
            }
        };

        window.addEventListener("scroll", hide, true);
        window.addEventListener("resize", hide);
        window.addEventListener("keydown", escape);
        window.visualViewport?.addEventListener("resize", hide);
        window.visualViewport?.addEventListener("scroll", hide);

        return () => {
            window.removeEventListener("scroll", hide, true);
            window.removeEventListener("resize", hide);
            window.removeEventListener("keydown", escape);
            window.visualViewport?.removeEventListener("resize", hide);
            window.visualViewport?.removeEventListener("scroll", hide);
        };
    }, [open]);

    const show = (button: HTMLButtonElement) => {
        if (open) {
            return;
        }

        if (overflowSelector) {
            const text = button.querySelector(overflowSelector);

            if (!text || text.scrollWidth <= text.clientWidth) {
                return;
            }
        }

        anchor.current = button;
        setPosition(null);
        setOpen(true);
    };

    return (
        <>
            <button
                type="button"
                {...props}
                aria-label={label}
                aria-describedby={
                    [props["aria-describedby"], open ? id : undefined]
                        .filter(Boolean)
                        .join(" ") || undefined
                }
                onPointerDown={(event) => {
                    props.onPointerDown?.(event);

                    touchName.current =
                        Boolean(overflowSelector) &&
                        event.pointerType === "touch";

                    if (touchName.current) {
                        show(event.currentTarget);
                    }
                }}
                onMouseEnter={(event) => {
                    props.onMouseEnter?.(event);
                    show(event.currentTarget);
                }}
                onMouseLeave={(event) => {
                    props.onMouseLeave?.(event);

                    // A tap can produce a compatibility mouseout after focus.
                    if (
                        touchName.current &&
                        event.currentTarget === document.activeElement
                    ) {
                        touchName.current = false;

                        return;
                    }

                    setOpen(false);
                }}
                onFocus={(event) => {
                    props.onFocus?.(event);
                    show(event.currentTarget);
                }}
                onBlur={(event) => {
                    props.onBlur?.(event);
                    touchName.current = false;
                    setOpen(false);
                }}
                onKeyDown={(event) => {
                    props.onKeyDown?.(event);

                    if (event.key === "Escape") {
                        setOpen(false);
                    }
                }}
            >
                {children}
            </button>
            {open &&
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
                )}
        </>
    );
}
