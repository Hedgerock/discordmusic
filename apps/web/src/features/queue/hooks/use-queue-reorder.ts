"use client";

import type { KeyboardEvent } from "react";
import { useLayoutEffect, useRef, useState } from "react";

import type { MoveNotice } from "@discordmusic/web/i18n/queue-messages";
import { hasActiveQueue } from "@discordmusic/web/features/queue/active-queue";
import { useQueueFocus } from "@discordmusic/web/features/queue/hooks/use-queue-focus";
import {
    useQueueHighlight,
    useQueueMotion,
} from "@discordmusic/web/features/queue/hooks/use-queue-motion";
import { usePointerQueue } from "@discordmusic/web/features/queue/hooks/use-pointer-queue";
import type {
    BrowserPlayback,
    QueueOperation,
} from "@discordmusic/web/api/playback";

interface Draft {
    itemId: string;
    version: number;
    identity: string;
    order: readonly string[];
    index: number;
    keyboard: boolean;
}

export interface QueueOptions {
    readonly snapshot: BrowserPlayback;
    readonly disabled: boolean;
    readonly online: boolean;
    readonly onCommand: (operation: QueueOperation) => Promise<boolean>;
}

export function useQueueReorder({
    snapshot,
    disabled,
    online,
    onCommand,
}: QueueOptions) {
    const [draft, setDraft] = useState<Draft | null>(null);

    const draftRef = useRef<Draft | null>(null);

    const motion = useRef<HTMLDivElement | null>(null);

    const [notice, setNotice] = useState<MoveNotice>("");

    const remember = useQueueFocus(motion, snapshot, disabled, draft);

    useQueueMotion(
        motion,
        `${snapshot.runtimeId}:${snapshot.sessionId}`,
        `${snapshot.queueVersion}:${draft?.itemId}:${draft?.index}`,
    );

    const updateDraft = (value: Draft | null) => {
        draftRef.current = value;
        setDraft(value);
    };
    const active = hasActiveQueue(snapshot);
    const identity = `${snapshot.runtimeId}:${snapshot.sessionId}:${snapshot.currentItemId}`;

    useQueueHighlight(motion, identity, draft?.itemId, notice);

    useLayoutEffect(() => {
        if (!draft) {
            return;
        }

        if (online && active && draft.identity === identity) {
            if (draft.version === snapshot.queueVersion) {
                return;
            }

            // Appending verified entries leaves every existing slot intact.
            if (
                draft.keyboard &&
                snapshot.queueVersion > draft.version &&
                snapshot.upcoming.length > draft.order.length &&
                draft.order.every(
                    (id, i) => snapshot.upcoming[i]?.itemId === id,
                )
            ) {
                updateDraft({
                    ...draft,
                    version: snapshot.queueVersion,
                    order: snapshot.upcoming.map((item) => item.itemId),
                });

                return;
            }
        }

        remember(draft.itemId, "move", draft.keyboard);
        updateDraft(null);
        setNotice("changed");
    }, [
        draft,
        online,
        active,
        identity,
        snapshot.queueVersion,
        snapshot.upcoming,
        remember,
    ]);

    const runRowCommand: QueueOptions["onCommand"] = (operation) => {
        if (operation.action === "activate") {
            remember(operation.itemId, "activate");
        }

        return onCommand(operation);
    };

    const begin = (itemId: string, keyboard: boolean) => {
        if (disabled || !online || !active || draftRef.current) {
            return;
        }

        updateDraft({
            itemId,
            keyboard,
            index: snapshot.upcoming.findIndex((x) => x.itemId === itemId),
            version: snapshot.queueVersion,
            identity,
            order: snapshot.upcoming.map((item) => item.itemId),
        });
        setNotice("");
    };
    const cancel = (restoreCard = true) => {
        const current = draftRef.current;

        if (!restoreCard) {
            // Keep Space scoped to the list without reopening the edit tooltip.
            motion.current
                ?.querySelector<HTMLElement>(".queue-scroll")
                ?.focus({ preventScroll: true });
        } else if (current) {
            remember(current.itemId, "move", current.keyboard);
        }

        updateDraft(null);
        setNotice("cancelled");
    };
    const choose = (index: number) => {
        const current = draftRef.current;
        const next = Math.max(0, Math.min(snapshot.upcoming.length - 1, index));

        if (current && current.index !== next) {
            updateDraft({ ...current, index: next });
        }
    };
    const commit = async () => {
        const current = draftRef.current;

        if (
            !current ||
            disabled ||
            !online ||
            !active ||
            current.version !== snapshot.queueVersion ||
            current.identity !== identity
        ) {
            return;
        }

        const id = current.itemId;
        const rest = snapshot.upcoming.filter((x) => x.itemId !== id);

        remember(id, "move", current.keyboard);
        updateDraft(null);

        if (
            snapshot.upcoming.findIndex((x) => x.itemId === id) ===
            current.index
        ) {
            return;
        }

        setNotice("waiting");
        const accepted = await onCommand({
            action: "move",
            itemId: id,
            beforeItemId: rest[current.index]?.itemId ?? null,
            expectedQueueVersion: current.version,
        });

        setNotice(accepted ? "updated" : "unconfirmed");
    };

    const pointerStart = usePointerQueue(
        motion,
        `${snapshot.runtimeId}:${snapshot.sessionId}:${snapshot.queueVersion}`,
        !disabled && active && online && !draft?.keyboard,
        {
            start: (id) => begin(id, false),
            move: choose,
            drop: () => {
                void commit();
            },
            cancel,
        },
    );

    const order = snapshot.upcoming.filter((x) => x.itemId !== draft?.itemId);

    if (draft) {
        const moving = snapshot.upcoming.find((x) => x.itemId === draft.itemId);

        if (moving) {
            order.splice(draft.index, 0, moving);
        }
    }

    const positions = new Map(order.map((item, index) => [item.itemId, index]));

    function moveByKey(
        key: string,
        source: "keyboard" | "pointer" = "keyboard",
    ) {
        const current = draftRef.current;

        if (!current?.keyboard) {
            return;
        }

        if (key === "ArrowUp") {
            choose(current.index - 1);
        } else if (key === "ArrowDown") {
            choose(current.index + 1);
        } else if (key === "Home") {
            choose(0);
        } else if (key === "End") {
            choose(snapshot.upcoming.length - 1);
        } else if (key === "Escape") {
            cancel(source === "keyboard");
        } else if (key === "Enter" || key === " ") {
            void commit();
        }
    }

    function handleKey(event: KeyboardEvent, itemId?: string) {
        if (!draft?.keyboard || (itemId && draft.itemId !== itemId)) {
            return;
        }

        // Inside the move controls, Enter and Space click the focused button.
        if (
            ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key) ||
            (itemId && (event.key === "Enter" || event.key === " "))
        ) {
            event.preventDefault();
            moveByKey(event.key);
        }
    }

    return {
        motion,
        runRowCommand,
        notice,
        draft,
        positions,
        moveByKey,
        grip: { begin, pointerStart, handleKey, commit },
    };
}
