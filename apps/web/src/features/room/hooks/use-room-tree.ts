import { useCallback, useLayoutEffect, useRef } from "react";

interface TreeSelection {
    readonly guildId: string;
    readonly channelId: string;
    readonly expanded: string;
    readonly ready: boolean;
}

interface TreePosition {
    readonly top: number;
    readonly channelTop: number;
    readonly focus: string | null;
}

function focusedNode(list: HTMLUListElement) {
    const active = document.activeElement;

    if (!active?.matches("button, a") || !list.contains(active)) {
        return null;
    }

    for (const name of ["data-channel-id", "data-guild-id", "aria-label"]) {
        const value = active.getAttribute(name);

        if (value) {
            return `[${name}="${CSS.escape(value)}"]`;
        }
    }

    return null;
}

// Give the other servers their full height before allocating space for voices.
function fitChannels(tree: HTMLElement, channels: HTMLElement) {
    const branch = channels.closest(".room-branch")!;
    const servers = branch.parentElement!;
    const height = channels.getBoundingClientRect().height;
    const available =
        tree.clientHeight + height - servers.getBoundingClientRect().height;
    const inBranch =
        tree.clientHeight + height - branch.getBoundingClientRect().height;
    const selected = channels.querySelector('[aria-pressed="true"]');
    const minimum = Math.max(64, selected?.parentElement?.offsetHeight ?? 0);
    const limit = available >= minimum ? available : Math.min(240, inBranch);

    channels.style.maxHeight = `${Math.max(minimum, Math.floor(limit))}px`;
    channels.toggleAttribute(
        "data-scrollable",
        channels.scrollHeight > channels.clientHeight,
    );
}

function revealRow(tree: HTMLElement, row: Element, immediate: boolean) {
    const area = tree.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    const delta =
        item.top < area.top
            ? item.top - area.top
            : Math.max(0, item.bottom - area.bottom);

    if (delta) {
        tree.scrollBy({
            top: delta,
            behavior:
                immediate ||
                window.matchMedia("(prefers-reduced-motion: reduce)").matches
                    ? "instant"
                    : "smooth",
        });
    }
}

function revealSelection(
    panel: HTMLElement,
    channels: HTMLElement | null,
    immediate = false,
) {
    const server = panel.querySelector('[data-guild-id][aria-current="true"]');

    if (!server) {
        return;
    }

    const branch = server.parentElement!;
    const row = channels?.querySelector('[aria-pressed="true"]');

    revealRow(
        panel,
        branch.offsetHeight <= panel.clientHeight ? branch : server,
        immediate,
    );

    if (channels && row) {
        revealRow(channels, row, immediate);
    }
}

export function useRoomTree({
    guildId,
    channelId,
    expanded,
    ready,
}: TreeSelection) {
    const tree = useRef<HTMLElement>(null);

    const saved = useRef<TreePosition | null>(null);

    const previous = useRef<Omit<TreeSelection, "ready"> | null>(null);

    // Access checks temporarily remove the list. Capture it before DOM removal.
    const rememberList = useCallback((list: HTMLUListElement | null) => {
        if (!list) {
            return;
        }

        return () => {
            saved.current = {
                top: list.parentElement?.scrollTop ?? 0,
                channelTop:
                    list.querySelector(".voice-channels")?.scrollTop ?? 0,
                focus: focusedNode(list),
            };
        };
    }, []);

    useLayoutEffect(() => {
        const panel = tree.current;

        if (!ready || !panel) {
            return;
        }

        const channels = expanded
            ? panel.querySelector<HTMLElement>(".voice-channels")
            : null;
        const restore = () => {
            const position = saved.current;
            const last = previous.current;

            saved.current = null;
            previous.current = { guildId, channelId, expanded };

            if (!position || last?.guildId !== guildId) {
                revealSelection(panel, channels);

                return;
            }

            panel.scrollTop = position.top;

            if (channels) {
                channels.scrollTop = position.channelTop;
            }

            if (last.channelId !== channelId || last.expanded !== expanded) {
                revealSelection(panel, channels);

                return;
            }

            if (position.focus && document.activeElement === document.body) {
                panel.querySelector<HTMLElement>(position.focus)?.focus({
                    preventScroll: true,
                });
            }
        };

        // The initial playback snapshot can keep the whole sidebar hidden.
        let width = 0;
        let height = 0;
        let voiceHeight: number | undefined;
        let frame = 0;

        const layout = () => {
            if (!panel.clientHeight) {
                return;
            }

            if (channels) {
                fitChannels(panel, channels);
            }

            if (!height) {
                restore();
            } else if (
                width !== panel.clientWidth ||
                height !== panel.clientHeight ||
                voiceHeight !== channels?.clientHeight
            ) {
                // Translated labels can resize only the inner list.
                // Let a different focused node keep its place during keyboard browsing.
                const focused = document.activeElement;

                if (
                    !panel.contains(focused) ||
                    focused?.matches(
                        '[aria-current="true"], [aria-pressed="true"]',
                    )
                ) {
                    revealSelection(panel, channels, true);
                }
            }

            width = panel.clientWidth;
            height = panel.clientHeight;
            voiceHeight = channels?.clientHeight;
        };

        layout();
        const observer = new ResizeObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(layout);
        });

        observer.observe(panel);

        if (channels) {
            observer.observe(panel.querySelector("ul")!);
        }

        return () => {
            observer.disconnect();
            cancelAnimationFrame(frame);
        };
    }, [guildId, channelId, expanded, ready]);

    return { tree, rememberList };
}
