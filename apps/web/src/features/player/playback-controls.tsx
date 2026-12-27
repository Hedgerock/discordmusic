import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { playerMessages } from "@discordmusic/web/i18n/player-messages";
import type { PlaybackCommands } from "@discordmusic/web/features/player/hooks/use-playback-commands";
import TooltipButton from "@discordmusic/web/ui/tooltip-button";
import type { BrowserPlayback } from "@discordmusic/web/api/playback";

function ControlIcon({
    kind,
}: {
    readonly kind: "play" | "pause" | "stop" | "previous" | "next" | "add";
}) {
    return (
        <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            aria-hidden="true"
            focusable="false"
            fill="currentColor"
        >
            {kind === "previous" || kind === "next" ? (
                <>
                    <path
                        d={kind === "next" ? "M5 5v14l10-7z" : "M19 5v14L9 12z"}
                    />
                    <rect
                        x={kind === "next" ? 17 : 4}
                        y="5"
                        width="3"
                        height="14"
                    />
                </>
            ) : kind === "add" ? (
                <path d="M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z" />
            ) : kind === "play" ? (
                <path d="M8 5v14l11-7z" />
            ) : kind === "pause" ? (
                <>
                    <rect x="6" y="5" width="4" height="14" rx="1" />
                    <rect x="14" y="5" width="4" height="14" rx="1" />
                </>
            ) : (
                <rect x="5" y="5" width="14" height="14" rx="2" />
            )}
        </svg>
    );
}

export default function PlaybackControls({
    snapshot,
    canControl,
    busy,
    hasCatalog,
    commands,
}: {
    readonly snapshot: BrowserPlayback | null;
    readonly canControl: boolean;
    readonly busy: boolean;
    readonly hasCatalog: boolean;
    readonly commands: PlaybackCommands;
}) {
    const { locale } = useLocale();

    const { run, pending, canReplay, replay } = commands;
    const t = playerMessages[locale];
    const canNavigate =
        snapshot?.state === "playing" || snapshot?.state === "paused";

    return (
        <div className="playback-actions">
            <TooltipButton
                className="player-button"
                label={t.previous}
                disabled={
                    !canControl ||
                    pending ||
                    !snapshot ||
                    !canNavigate ||
                    !snapshot.history.some(
                        (item) => item.outcome !== "unavailable",
                    )
                }
                onClick={() => {
                    void run("queue", { action: "previous" });
                }}
            >
                <ControlIcon kind="previous" />
            </TooltipButton>

            <TooltipButton
                className="player-button"
                data-primary="true"
                label={t.play}
                hidden={busy}
                disabled={
                    !canControl ||
                    pending ||
                    busy ||
                    !hasCatalog ||
                    snapshot?.cleanupComplete === false
                }
                onClick={() => {
                    void run("start");
                }}
            >
                <ControlIcon kind="play" />
            </TooltipButton>
            <TooltipButton
                className="player-button"
                data-primary={snapshot?.state !== "waiting"}
                hidden={!busy}
                label={
                    snapshot?.state === "waiting"
                        ? t.replay
                        : snapshot?.state === "paused"
                          ? t.resume
                          : t.pause
                }
                disabled={
                    !canControl ||
                    pending ||
                    !snapshot ||
                    (snapshot.state === "waiting" ? !canReplay : !canNavigate)
                }
                onClick={() => {
                    if (
                        snapshot?.state === "waiting" &&
                        snapshot.currentItemId &&
                        snapshot.track
                    ) {
                        replay(
                            snapshot.currentItemId,
                            snapshot.track.trackReference,
                        );

                        return;
                    }

                    void run(snapshot?.state === "paused" ? "resume" : "pause");
                }}
            >
                <ControlIcon
                    kind={
                        snapshot?.state === "paused" ||
                        snapshot?.state === "waiting"
                            ? "play"
                            : "pause"
                    }
                />
            </TooltipButton>
            <TooltipButton
                className="player-button"
                label={t.next}
                disabled={
                    !canControl ||
                    pending ||
                    !snapshot ||
                    !canNavigate ||
                    !snapshot.upcoming.length
                }
                onClick={() => {
                    void run("queue", { action: "next" });
                }}
            >
                <ControlIcon kind="next" />
            </TooltipButton>
            <TooltipButton
                className="player-button"
                label={t.stop}
                disabled={
                    !canControl ||
                    pending ||
                    !busy ||
                    snapshot?.state === "stopping"
                }
                onClick={() => {
                    void run("stop");
                }}
            >
                <ControlIcon kind="stop" />
            </TooltipButton>
        </div>
    );
}
