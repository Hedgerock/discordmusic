import type { KeyboardEventHandler } from "react";
import { useEffect, useEffectEvent } from "react";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { queueMessages } from "@discordmusic/web/i18n/queue-messages";
import { ActionIcon } from "@discordmusic/web/ui/action-button";
import TooltipButton from "@discordmusic/web/ui/tooltip-button";

const shortcuts = [
    ["first", "Home", "Home"],
    ["up", "ArrowUp", "↑"],
    ["down", "ArrowDown", "↓"],
    ["last", "End", "End"],
    ["confirm", "Enter", "Enter"],
    ["cancel", "Escape", "Esc"],
] as const;

export default function QueueMoveControls({
    index,
    count,
    move,
    onKeyDown,
}: {
    readonly index: number;
    readonly count: number;
    readonly move: (key: string, source?: "keyboard" | "pointer") => void;
    readonly onKeyDown: KeyboardEventHandler<HTMLDivElement>;
}) {
    const { locale } = useLocale();

    const cancel = useEffectEvent(() => move("Escape"));

    useEffect(() => {
        // Let the active dialog or palette handle Escape first.
        const onEscape = (event: KeyboardEvent) => {
            if (
                event.key !== "Escape" ||
                event.defaultPrevented ||
                event.isComposing ||
                event.repeat ||
                document.querySelector("dialog[open]")
            ) {
                return;
            }

            event.preventDefault();
            cancel();
        };

        window.addEventListener("keydown", onEscape);

        return () => window.removeEventListener("keydown", onEscape);
    }, []);

    const t = queueMessages[locale];

    return (
        <div
            className="queue-move"
            role="group"
            aria-label={t.moving}
            onKeyDown={onKeyDown}
        >
            <p>
                <span aria-live="polite" aria-atomic="true">
                    {t.position(index + 1, count)}
                </span>
                <span className="queue-cancel-hint">
                    <kbd>Esc</kbd> {t.cancelHint}
                </span>
            </p>
            {shortcuts.map(([kind, key, hint]) => {
                const blocked =
                    (index === 0 && (kind === "first" || kind === "up")) ||
                    (index === count - 1 &&
                        (kind === "down" || kind === "last"));

                return (
                    <TooltipButton
                        key={kind}
                        className={`icon-button move-${kind}`}
                        label={t[kind]}
                        aria-keyshortcuts={key}
                        aria-disabled={blocked}
                        tooltipContent={
                            <>
                                {t[kind]} <kbd>{hint}</kbd>
                            </>
                        }
                        onClick={(event) => {
                            if (!blocked) {
                                // Keyboard and assistive clicks have no click count.
                                move(
                                    key,
                                    event.detail === 0 ? "keyboard" : "pointer",
                                );
                            }
                        }}
                    >
                        <ActionIcon kind={kind} />
                    </TooltipButton>
                );
            })}
        </div>
    );
}
