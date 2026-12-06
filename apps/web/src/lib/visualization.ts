import type { BrowserPlayback } from "@discordmusic/web/lib/playback.js";

export interface VisualFrame {
    readonly sequence: number;
    readonly positionMs: number;
    readonly playbackPositionMs: number;
    readonly rms: number;
    readonly peak: number;
    readonly bands: readonly number[];
}
export type VisualStatus =
    | "waiting"
    | "offline"
    | "warming"
    | "ready"
    | "unavailable"
    | "invalid"
    | "stale";
export interface VisualReading {
    readonly status: VisualStatus;
    readonly frame: VisualFrame | null;
    readonly playing: boolean;
    readonly paused: boolean;
    readonly itemKey: string;
}
const object = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
const byte = (value: unknown): value is number =>
    Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 255;
const reasons = new Set([
    "ANALYSIS_CAPACITY",
    "ANALYSIS_FAILED",
    "ANALYSIS_LIMIT",
    "FEATURE_GAP",
]);
const active = (snapshot: BrowserPlayback | null) =>
    snapshot !== null &&
    ["starting", "transitioning", "playing", "paused"].includes(
        snapshot.state,
    ) &&
    snapshot.currentItemId !== null;
const key = (snapshot: BrowserPlayback | null) =>
    active(snapshot)
        ? JSON.stringify([
              snapshot!.runtimeId,
              snapshot!.guildId,
              snapshot!.sessionId,
              snapshot!.currentItemId,
          ])
        : "";

/** One current frame per authorized subscription. Animation never changes React playback state. */
export class VisualizationFeed {
    private snapshot: BrowserPlayback | null = null;
    private connected = false;
    private frame: VisualFrame | null = null;
    private sequence = 0;
    private arrived = -Infinity;
    private status: VisualStatus = "waiting";
    private readonly listeners = new Set<() => void>();
    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);

        return () => {
            this.listeners.delete(listener);
        };
    }
    private changed() {
        for (const listener of this.listeners) {
            listener();
        }
    }
    disconnect(): void {
        this.connected = false;
        this.snapshot = null;
        this.frame = null;
        this.sequence = 0;
        this.arrived = -Infinity;
        this.status = "offline";
        this.changed();
    }
    bind(snapshot: BrowserPlayback, confirmed = false): void {
        if (key(this.snapshot) !== key(snapshot) || !active(snapshot)) {
            this.frame = null;
            this.sequence = 0;
            this.arrived = -Infinity;
            this.status = active(snapshot) ? "warming" : "waiting";
        }

        this.snapshot = snapshot;
        this.connected ||= confirmed;
        this.changed();
    }
    accept(data: string, now: number): void {
        if (!this.connected || !active(this.snapshot)) {
            return;
        }

        const invalid = () => {
            this.status = "invalid";
            this.frame = null;
            this.changed();
        };
        let value: unknown;

        try {
            if (
                data.length > 1024 ||
                new TextEncoder().encode(data).length > 1024
            ) {
                invalid();

                return;
            }

            value = JSON.parse(data) as unknown;
        } catch {
            invalid();

            return;
        }

        const snapshot = this.snapshot!;

        if (!object(value)) {
            invalid();

            return;
        }

        if (
            [
                "runtimeId",
                "guildId",
                "sessionId",
                "currentItemId",
                "revision",
            ].some(
                (field) =>
                    value[field] !== snapshot[field as keyof BrowserPlayback],
            )
        ) {
            return;
        }

        if (value.status === "warming" || value.status === "unavailable") {
            if (
                value.frame !== null ||
                (value.status === "warming"
                    ? value.reason !== null
                    : typeof value.reason !== "string" ||
                      !reasons.has(value.reason))
            ) {
                invalid();

                return;
            }

            this.status = value.status;
            this.frame = null;
            this.changed();

            return;
        }

        const frame = value.frame;

        if (
            value.status !== "ready" ||
            value.reason !== null ||
            !object(frame) ||
            !Number.isSafeInteger(frame.sequence) ||
            Number(frame.sequence) < 1 ||
            Number(frame.sequence) > 6000 ||
            frame.positionMs !== Number(frame.sequence) * 100 ||
            !Number.isSafeInteger(frame.playbackPositionMs) ||
            Number(frame.playbackPositionMs) < Number(frame.positionMs) ||
            Number(frame.playbackPositionMs) - Number(frame.positionMs) > 250 ||
            Number(frame.playbackPositionMs) >
                (snapshot.track?.durationSeconds ?? 0) * 1000 ||
            (snapshot.state === "paused" &&
                frame.playbackPositionMs !== snapshot.positionMs) ||
            !byte(frame.rms) ||
            !byte(frame.peak) ||
            !Array.isArray(frame.bands) ||
            frame.bands.length !== 16 ||
            Array.from(frame.bands).some((band) => !byte(band))
        ) {
            invalid();

            return;
        }

        if (Number(frame.sequence) <= this.sequence) {
            return;
        }

        this.frame = {
            sequence: Number(frame.sequence),
            positionMs: Number(frame.positionMs),
            playbackPositionMs: Number(frame.playbackPositionMs),
            rms: frame.rms,
            peak: frame.peak,
            bands: [...frame.bands] as number[],
        };
        this.sequence = this.frame.sequence;
        this.arrived = now;
        this.status = "ready";
        this.changed();
    }
    read(now: number): VisualReading {
        const playing = this.connected && this.snapshot?.state === "playing";
        const paused = this.connected && this.snapshot?.state === "paused";
        const status = !this.connected
            ? "offline"
            : !active(this.snapshot)
              ? "waiting"
              : this.status === "ready" && playing && now - this.arrived > 1000
                ? "stale"
                : this.status;

        return {
            status,
            frame: this.connected ? this.frame : null,
            playing,
            paused,
            itemKey: key(this.snapshot),
        };
    }
}
