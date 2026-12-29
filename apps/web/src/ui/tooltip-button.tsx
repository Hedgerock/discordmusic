"use client";

import { useRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { useTooltip } from "@discordmusic/web/ui/use-tooltip";
import type { TooltipOptions } from "@discordmusic/web/ui/use-tooltip";

export function OverflowText({
    as: Tag = "p",
    className,
    children,
}: {
    readonly as?: "p" | "span";
    readonly className: string;
    readonly children: string;
}) {
    const { show, hide, description, overlay } = useTooltip({
        label: children,
        overflowSelector: ":scope",
    });

    return (
        <>
            <Tag
                className={className}
                aria-describedby={description}
                onMouseEnter={({ currentTarget }) => show(currentTarget)}
                onMouseLeave={hide}
            >
                {children}
            </Tag>
            {overlay}
        </>
    );
}

export function TooltipLink({
    href,
    label,
    tooltip,
    preferLeft,
    className,
    children,
}: {
    readonly href: string;
    readonly label: string;
    readonly tooltip: string;
    readonly preferLeft?: boolean;
    readonly className: string;
    readonly children: ReactNode;
}) {
    const { show, hide, description, overlay } = useTooltip(
        { label: tooltip },
        preferLeft,
    );

    return (
        <>
            <a
                className={className}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={label}
                aria-describedby={description}
                onFocus={(event) => show(event.currentTarget)}
                onBlur={hide}
                onMouseEnter={(event) => show(event.currentTarget)}
                onMouseLeave={hide}
            >
                {children}
            </a>
            {overlay}
        </>
    );
}

export default function TooltipButton({
    label,
    children,
    tooltipContent,
    tooltipClassName = "",
    overflowSelector,
    waitForMouseMove = false,
    ...props
}: ButtonHTMLAttributes<HTMLButtonElement> &
    TooltipOptions & {
        readonly waitForMouseMove?: boolean;
    }) {
    const dialogTrigger = props["aria-haspopup"] === "dialog";
    // Closing a panel can expose a button under a stationary pointer.
    const requireMotion = dialogTrigger || waitForMouseMove;

    const returning = useRef(false);

    const { show, hide, touchName, description, overlay } = useTooltip({
        label,
        tooltipContent,
        tooltipClassName,
        overflowSelector,
    });

    return (
        <>
            <button
                type="button"
                {...props}
                aria-label={label}
                aria-describedby={
                    [props["aria-describedby"], description]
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
                onClick={(event) => {
                    if (dialogTrigger) {
                        returning.current = true;
                        hide();
                    }

                    props.onClick?.(event);
                }}
                onMouseEnter={(event) => {
                    props.onMouseEnter?.(event);

                    if (!requireMotion) {
                        show(event.currentTarget);
                    }
                }}
                onMouseMove={
                    requireMotion
                        ? (event) => {
                              props.onMouseMove?.(event);

                              if (!description) {
                                  show(event.currentTarget);
                              }
                          }
                        : props.onMouseMove
                }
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

                    hide();
                }}
                onFocus={(event) => {
                    props.onFocus?.(event);

                    // Native dialog focus restoration is not a new visit via Tab.
                    if (returning.current) {
                        returning.current = false;

                        return;
                    }

                    show(event.currentTarget);
                }}
                onBlur={(event) => {
                    props.onBlur?.(event);
                    touchName.current = false;
                    hide();
                }}
                onKeyDown={(event) => {
                    props.onKeyDown?.(event);

                    if (event.key === "Escape") {
                        hide();
                    }
                }}
            >
                {children}
            </button>
            {overlay}
        </>
    );
}
