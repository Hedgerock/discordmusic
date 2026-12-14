"use client";

import type { ButtonHTMLAttributes } from "react";

import TooltipButton from "@discordmusic/web/app/tooltip-button";

export type ActionKind =
    | "history"
    | "reset"
    | "refresh"
    | "logout"
    | "clear"
    | "search"
    | "cancel"
    | "more"
    | "add"
    | "play"
    | "chevron"
    | "server"
    | "voice";

export function ActionIcon({ kind }: { readonly kind: ActionKind }) {
    return (
        <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
        >
            {kind === "history" ? (
                <>
                    <path d="M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2" />
                </>
            ) : kind === "reset" ? (
                <path d="m9 4-5 5 5 5M4 9h9a7 7 0 0 1 7 7v3" />
            ) : kind === "refresh" ? (
                <>
                    <path d="M20 7v5h-5M4 17v-5h5" />
                    <path d="M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1" />
                </>
            ) : kind === "logout" ? (
                <>
                    <path d="M9 5H5v14h4M9 12h11m-4-4 4 4-4 4" />
                </>
            ) : kind === "clear" || kind === "cancel" ? (
                <path d="m6 6 12 12M6 18 18 6" />
            ) : kind === "search" ? (
                <>
                    <circle cx="10.5" cy="10.5" r="6.5" />
                    <path d="m16 16 4 4" />
                </>
            ) : kind === "more" ? (
                <>
                    <path d="M12 4v15m-5-5 5 5 5-5M5 21h14" />
                </>
            ) : kind === "add" ? (
                <path d="M12 5v14M5 12h14" />
            ) : kind === "play" ? (
                <path d="m8 5 11 7-11 7Z" />
            ) : kind === "chevron" ? (
                <path d="m9 5 7 7-7 7" />
            ) : kind === "server" ? (
                <>
                    <rect x="4" y="4" width="16" height="7" rx="2" />
                    <rect x="4" y="13" width="16" height="7" rx="2" />
                    <path d="M8 7.5h.01M8 16.5h.01" />
                </>
            ) : (
                <>
                    <path d="m11 5-5 4H3v6h3l5 4ZM15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" />
                </>
            )}
        </svg>
    );
}

export default function ActionButton({
    label,
    kind,
    className = "",
    ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
    readonly label: string;
    readonly kind: ActionKind;
}) {
    return (
        <TooltipButton
            {...props}
            label={label}
            className={`icon-button ${className}`}
        >
            <ActionIcon kind={kind} />
        </TooltipButton>
    );
}
