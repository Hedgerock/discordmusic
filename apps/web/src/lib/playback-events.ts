import { parsePlayback } from "@discordmusic/web/lib/playback";
import type {
    BrowserPlayback,
    BrowserTrace,
} from "@discordmusic/web/lib/playback";

interface EventHandlers {
    current: () => boolean;
    snapshot: (value: BrowserPlayback) => void;
    position: (value: unknown) => void;
    visualization: (data: string) => void;
    reconnect: (
        reason: "invalid_event" | "stream_error" | "runtime_changed",
    ) => void;
}

export function listenToPlayback(
    events: EventSource,
    initial: BrowserPlayback,
    trace: BrowserTrace,
    handlers: EventHandlers,
) {
    const { current, reconnect } = handlers;

    events.onopen = () => {
        if (current()) {
            trace?.emit("sse.open");
        }
    };

    events.addEventListener("playback", (event: MessageEvent<string>) => {
        if (!current()) {
            return;
        }

        try {
            const incoming = parsePlayback(JSON.parse(event.data) as unknown);

            if (
                incoming.guildId !== initial.guildId ||
                incoming.runtimeId !== initial.runtimeId
            ) {
                reconnect("runtime_changed");

                return;
            }

            trace?.emit("sse.snapshot", { revision: incoming.revision });
            handlers.snapshot(incoming);
        } catch {
            reconnect("invalid_event");
        }
    });
    events.addEventListener("visualization", (event: MessageEvent<string>) => {
        if (current()) {
            handlers.visualization(event.data);
        }
    });
    events.addEventListener("position", (event: MessageEvent<string>) => {
        if (!current()) {
            return;
        }

        try {
            handlers.position(JSON.parse(event.data) as unknown);
        } catch {
            reconnect("invalid_event");
        }
    });
    events.onerror = () => {
        if (current()) {
            reconnect("stream_error");
        }
    };
}
