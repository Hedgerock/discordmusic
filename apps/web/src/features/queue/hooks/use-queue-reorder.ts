"use client";

import type { KeyboardEvent } from "react";
import { useEffect, useRef, useState } from "react";

import { hasActiveQueue } from "@discordmusic/web/features/queue/active-queue";
import { useQueueMotion } from "@discordmusic/web/features/queue/hooks/use-queue-motion";
import { usePointerQueue } from "@discordmusic/web/features/queue/hooks/use-pointer-queue";
import type {
    BrowserPlayback,
    QueueOperation,
} from "@discordmusic/web/api/playback";

interface Draft {
    itemId: string;
    version: number;
    sessionId: string;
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

    const [notice, setNotice] = useState("");

    const pendingFocus = useRef<string | null>(null);

    const heading = useRef<HTMLHeadingElement | null>(null);

    useQueueMotion(
        motion,
        `${snapshot.runtimeId}:${snapshot.sessionId}`,
        `${snapshot.queueVersion}:${draft?.itemId}:${draft?.index}`,
    );

    const updateDraft = (value: Draft | null) => {
        draftRef.current = value;
        setDraft(value);
    };
    const restoreFocus = () => {
        const id = pendingFocus.current;

        if (!id || disabled) {
            return;
        }

        const target = motion.current?.querySelector<HTMLButtonElement>(
            `[data-move-id="${id}"]`,
        );

        if (target && !target.disabled) {
            target.focus({ preventScroll: true });
            pendingFocus.current = null;
        } else if (!target) {
            heading.current?.focus({ preventScroll: true });
            pendingFocus.current = null;
        }
    };
    const active = hasActiveQueue(snapshot);

    useEffect(() => {
        if (
            draft &&
            (!online ||
                draft.version !== snapshot.queueVersion ||
                draft.sessionId !== snapshot.sessionId)
        ) {
            pendingFocus.current = draft.itemId;
            updateDraft(null);
            setNotice(
                "Очередь изменилась или связь потеряна. Перемещение отменено.",
            );
        }
    }, [draft, online, snapshot.queueVersion, snapshot.sessionId]);

    useEffect(() => {
        restoreFocus();
    }, [disabled, snapshot.queueVersion]);

    const begin = (itemId: string, keyboard: boolean) => {
        if (disabled || !active) {
            return;
        }

        updateDraft({
            itemId,
            keyboard,
            index: snapshot.upcoming.findIndex((x) => x.itemId === itemId),
            version: snapshot.queueVersion,
            sessionId: snapshot.sessionId!,
        });
        setNotice("");
    };
    const cancel = () => {
        const id = draftRef.current?.itemId;

        updateDraft(null);
        setNotice("Перемещение отменено.");

        if (id) {
            pendingFocus.current = id;
            restoreFocus();
        }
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
            current.version !== snapshot.queueVersion ||
            current.sessionId !== snapshot.sessionId
        ) {
            return;
        }

        const id = current.itemId;
        const rest = snapshot.upcoming.filter((x) => x.itemId !== id);

        updateDraft(null);

        if (
            snapshot.upcoming.findIndex((x) => x.itemId === id) ===
            current.index
        ) {
            return;
        }

        setNotice("Ожидаем подтверждённый порядок…");
        const accepted = await onCommand({
            action: "move",
            itemId: id,
            beforeItemId: rest[current.index]?.itemId ?? null,
            expectedQueueVersion: current.version,
        });

        setNotice(
            accepted
                ? "Порядок обновлён."
                : "Порядок не подтверждён. Проверьте состояние очереди.",
        );
        pendingFocus.current = id;
        restoreFocus();
    };

    const pointerStart = usePointerQueue(
        motion,
        `${snapshot.runtimeId}:${snapshot.sessionId}:${snapshot.queueVersion}`,
        !disabled && active && online,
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

    function handleKey(
        event: KeyboardEvent<HTMLButtonElement>,
        itemId: string,
    ) {
        if (!draft?.keyboard || draft.itemId !== itemId) {
            return;
        }

        if (
            [
                "ArrowUp",
                "ArrowDown",
                "Home",
                "End",
                "Enter",
                "Escape",
                " ",
            ].includes(event.key)
        ) {
            event.preventDefault();
        }

        if (event.key === "ArrowUp") {
            choose(draft.index - 1);
        } else if (event.key === "ArrowDown") {
            choose(draft.index + 1);
        } else if (event.key === "Home") {
            choose(0);
        } else if (event.key === "End") {
            choose(snapshot.upcoming.length - 1);
        } else if (event.key === "Escape") {
            cancel();
        } else if (event.key === "Enter" || event.key === " ") {
            void commit();
        }
    }

    return {
        motion,
        heading,
        notice,
        draft,
        positions,
        commit,
        cancel,
        grip: { begin, pointerStart, handleKey },
    };
}
