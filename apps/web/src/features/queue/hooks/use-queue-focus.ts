"use client";

import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";

import type { BrowserPlayback } from "@discordmusic/web/api/playback";

interface FocusRequest {
    readonly identity: string;
    readonly origin: Element | null;
    readonly itemId: string;
    readonly index: number;
    readonly selector:
        ".queue-grip" | ".queue-edit" | ".queue-play" | ".queue-title";
    readonly reveal: boolean;
}

function reveal(target: HTMLElement) {
    const row = target.closest<HTMLElement>(".queue-row");
    const list = target.closest<HTMLElement>(".queue-scroll");
    const height = target.closest("main")?.clientHeight ?? window.innerHeight;
    const visible =
        row && list && row.offsetHeight <= Math.min(height, list.clientHeight)
            ? row
            : target;

    visible.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: "instant",
    });
}

export function useQueueFocus(
    panel: RefObject<HTMLDivElement | null>,
    snapshot: BrowserPlayback,
    disabled: boolean,
    draft: { itemId: string; keyboard: boolean; index: number } | null,
) {
    const pending = useRef<FocusRequest | null>(null);

    const moveControl = useRef<".queue-edit" | ".queue-grip">(".queue-grip");

    const identity = `${snapshot.runtimeId}:${snapshot.sessionId}`;

    // Remember the occurrence, not the track. A queue can contain duplicates.
    function remember(
        itemId: string,
        action: "move" | "activate",
        scroll = true,
    ) {
        const origin = document.activeElement;

        if (!panel.current?.contains(origin) && origin !== document.body) {
            return;
        }

        // Activation disables or removes its button. Keep focus in the list
        // until the next enabled occurrence is known.
        const list = panel.current?.querySelector<HTMLElement>(".queue-scroll");

        if (action === "activate" && list?.contains(origin)) {
            list.focus({ preventScroll: true });
        }

        pending.current = {
            origin: document.activeElement,
            identity,
            itemId,
            index: snapshot.upcoming.findIndex(
                (item) => item.itemId === itemId,
            ),
            selector:
                action === "move"
                    ? moveControl.current
                    : origin?.matches(".queue-play")
                      ? ".queue-play"
                      : ".queue-title",
            reveal: scroll,
        };
    }

    const moving = draft?.keyboard;
    const waiting = snapshot.state === "transitioning" || disabled;

    useLayoutEffect(() => {
        if (!moving && !waiting) {
            return;
        }

        // A click on a disabled control can leave the document itself focused.
        const guardSpace = (event: KeyboardEvent) => {
            if (
                event.key === " " &&
                !event.isComposing &&
                !event.altKey &&
                !event.ctrlKey &&
                !event.metaKey &&
                (moving ||
                    pending.current ||
                    snapshot.state === "transitioning") &&
                (event.target === document.body ||
                    event.target === document.documentElement ||
                    event.target === panel.current?.closest("main"))
            ) {
                event.preventDefault();
            }
        };

        window.addEventListener("keydown", guardSpace);

        return () => window.removeEventListener("keydown", guardSpace);
    }, [moving, waiting, panel, snapshot.state]);

    const selectedId = draft?.itemId;

    // Appends update the count, but must not recenter a manually scrolled list.
    useLayoutEffect(() => {
        const root = panel.current;

        if (!root || !selectedId) {
            return;
        }

        const row = root.querySelector(`[data-item-id="${selectedId}"]`);
        const focused = row?.querySelector<HTMLElement>(
            ".queue-grip:focus, .queue-edit:focus",
        );

        if (focused) {
            moveControl.current = focused.matches(".queue-edit")
                ? ".queue-edit"
                : ".queue-grip";
        }

        const target =
            focused ?? row?.querySelector<HTMLElement>(moveControl.current);

        if (
            moving &&
            target &&
            (focused || root.querySelector(".queue-move:focus-within"))
        ) {
            reveal(target);
        }
    }, [panel, selectedId, moving, draft?.index]);

    useLayoutEffect(() => {
        const root = panel.current;

        if (!root || draft) {
            return;
        }

        const request = pending.current;

        if (!request) {
            return;
        }

        // A click elsewhere while the server was replying wins.
        if (
            request.identity !== identity ||
            (document.activeElement !== request.origin &&
                document.activeElement !== document.body)
        ) {
            pending.current = null;

            return;
        }

        if (disabled || snapshot.state === "transitioning") {
            return;
        }

        pending.current = null;
        const queue = snapshot.upcoming;
        const item =
            queue.find((entry) => entry.itemId === request.itemId) ??
            queue[Math.min(request.index, queue.length - 1)];
        const row =
            item &&
            root.querySelector<HTMLElement>(`[data-item-id="${item.itemId}"]`);
        const target =
            row?.querySelector<HTMLElement>(`${request.selector}:enabled`) ??
            row?.querySelector<HTMLElement>(".queue-title:enabled") ??
            root.querySelector<HTMLElement>(".queue-scroll");

        if (target) {
            target.focus({ preventScroll: true });

            if (request.reveal) {
                reveal(target);
            }
        }
    }, [
        panel,
        draft,
        disabled,
        identity,
        snapshot.state,
        snapshot.queueVersion,
        snapshot.upcoming,
    ]);

    return remember;
}
