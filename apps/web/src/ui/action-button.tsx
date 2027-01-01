"use client";

import type { ButtonHTMLAttributes } from "react";

import TooltipButton from "@discordmusic/web/ui/tooltip-button";

const paths = {
    shield: "M12 2 4 5v6c0 5 3.7 8.8 8 11 4.3-2.2 8-6 8-11V5ZM8.5 11.5 11 14l4.5-5",
    first: "M5 4h14M12 20V8m-6 6 6-6 6 6",
    up: "M12 20V4m-7 7 7-7 7 7",
    down: "M12 4v16m-7-7 7 7 7-7",
    last: "M5 20h14M12 4v12m-6-6 6 6 6-6",
    confirm: "m5 12 4.5 4.5L19 7",
    edit: "M4 16 16.5 3.5a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8L8 20l-5 1 1-5Zm10-10 4 4M13 21h8",
    channel: "M10 4 6 20M18 4l-4 16M4 9h17M3 15h17",
    track: "M9 17V6l11-2v11M9 17a3 2.5 0 1 1-6 0 3 2.5 0 0 1 6 0m11-2a3 2.5 0 1 1-6 0 3 2.5 0 0 1 6 0",
    playlist:
        "M3 5h13M3 11h8M3 17h6M17 17V9l4 1m-4 7a3 2.5 0 1 1-6 0 3 2.5 0 0 1 6 0",
    radio: "M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14M8 8a6 6 0 0 0 0 8M16 8a6 6 0 0 1 0 8M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
    excluded: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M8 12h8",
};

export type ActionKind =
    | keyof typeof paths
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
            {Object.hasOwn(paths, kind) ? (
                <path d={paths[kind as keyof typeof paths]} />
            ) : kind === "history" ? (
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
    readonly waitForMouseMove?: boolean;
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
