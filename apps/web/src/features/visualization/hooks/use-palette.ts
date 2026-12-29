"use client";

import { useEffect, useId, useRef, useState } from "react";

export function usePalette() {
    const [expanded, setExpanded] = useState(false);

    const trigger = useRef<HTMLButtonElement | null>(null);

    const panel = useRef<HTMLFieldSetElement | null>(null);

    const settingsId = useId();

    useEffect(() => {
        if (!expanded) {
            return;
        }

        const dismiss = (event: Event) => {
            const target = event.target;

            if (
                target instanceof Node &&
                !trigger.current?.contains(target) &&
                !panel.current?.contains(target)
            ) {
                setExpanded(false);
            }
        };
        const escape = (event: KeyboardEvent) => {
            if (
                event.key === "Escape" &&
                !event.defaultPrevented &&
                !event.isComposing
            ) {
                event.preventDefault();
                setExpanded(false);
                trigger.current?.focus({ preventScroll: true });
            }
        };

        document.addEventListener("pointerdown", dismiss, true);
        document.addEventListener("click", dismiss, true);
        document.addEventListener("focusin", dismiss, true);
        document.addEventListener("keydown", escape);

        return () => {
            document.removeEventListener("pointerdown", dismiss, true);
            document.removeEventListener("click", dismiss, true);
            document.removeEventListener("focusin", dismiss, true);
            document.removeEventListener("keydown", escape);
        };
    }, [expanded]);

    function toggle(button: HTMLButtonElement) {
        trigger.current = button;
        setExpanded((value) => !value);
    }

    return { expanded, settingsId, panel, toggle };
}
