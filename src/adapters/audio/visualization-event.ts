import type { PlaybackSession } from "@discordmusic/core/model/playback-session.js";
import {
    featureLimits,
    validFeatures,
} from "@discordmusic/adapters/audio/audio-features.js";
import type {
    AnalysisReason,
    AudioFeatureFrame,
    FeatureReading,
} from "@discordmusic/adapters/audio/audio-features.js";

export const visualizationLimits = Object.freeze({
    intervalMs: 100,
    bytes: 1024,
});
export interface VisualizationEvent {
    readonly runtimeId: string;
    readonly guildId: string;
    readonly sessionId: string;
    readonly currentItemId: string;
    readonly revision: number;
    readonly status: FeatureReading["status"];
    readonly reason: AnalysisReason | null;
    readonly frame: AudioFeatureFrame | null;
}
const object = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === "object" && !Array.isArray(v);
const reasons = new Set([
    "ANALYSIS_CAPACITY",
    "ANALYSIS_FAILED",
    "ANALYSIS_LIMIT",
    "FEATURE_GAP",
]);

/** Copy only the public protocol. An analyzer never supplies its own session binding. */
export function visualizationEvent(
    snapshot: PlaybackSession,
    reading?: unknown,
): VisualizationEvent | undefined {
    if (
        !snapshot.sessionId ||
        !snapshot.currentItemId ||
        !snapshot.track ||
        !["starting", "transitioning", "playing", "paused"].includes(
            snapshot.state,
        )
    ) {
        return;
    }

    const binding = {
        runtimeId: snapshot.runtimeId,
        guildId: snapshot.guildId,
        sessionId: snapshot.sessionId,
        currentItemId: snapshot.currentItemId,
        revision: snapshot.revision,
    };
    const failed = (): VisualizationEvent => ({
        ...binding,
        status: "unavailable",
        reason: "ANALYSIS_FAILED",
        frame: null,
    });

    if (
        reading === undefined ||
        (object(reading) && reading.itemId !== snapshot.currentItemId)
    ) {
        return { ...binding, status: "warming", reason: null, frame: null };
    }

    if (!object(reading)) {
        return failed();
    }

    if (reading.status === "warming") {
        return reading.reason === null && reading.frame === null
            ? { ...binding, status: "warming", reason: null, frame: null }
            : failed();
    }

    if (reading.status === "unavailable") {
        return typeof reading.reason === "string" &&
            reasons.has(reading.reason) &&
            reading.frame === null
            ? {
                  ...binding,
                  status: "unavailable",
                  reason: reading.reason as AnalysisReason,
                  frame: null,
              }
            : failed();
    }

    const frame = reading.frame;

    if (
        reading.status !== "ready" ||
        reading.reason !== null ||
        !object(frame) ||
        !validFeatures(frame) ||
        !Number.isSafeInteger(frame.sequence) ||
        (frame.sequence as number) < 1 ||
        (frame.sequence as number) > featureLimits.frames ||
        frame.positionMs !== (frame.sequence as number) * 100 ||
        !Number.isSafeInteger(frame.playbackPositionMs) ||
        (frame.playbackPositionMs as number) < (frame.positionMs as number) ||
        (frame.playbackPositionMs as number) - (frame.positionMs as number) >
            featureLimits.ageMs ||
        (frame.playbackPositionMs as number) >
            Math.floor(snapshot.track.durationSeconds * 1000)
    ) {
        return failed();
    }

    return {
        ...binding,
        status: "ready",
        reason: null,
        frame: {
            sequence: frame.sequence as number,
            positionMs: frame.positionMs as number,
            playbackPositionMs: frame.playbackPositionMs as number,
            rms: frame.rms,
            peak: frame.peak,
            bands: [...frame.bands],
        },
    };
}

/** A frame may advance faster than the one-second clock, but never across an unauthorized revision. */
export function publicVisualization(
    value: unknown,
    authorized: PlaybackSession,
): VisualizationEvent | undefined {
    if (
        !object(value) ||
        value.runtimeId !== authorized.runtimeId ||
        value.guildId !== authorized.guildId ||
        value.sessionId !== authorized.sessionId ||
        value.currentItemId !== authorized.currentItemId ||
        value.revision !== authorized.revision
    ) {
        return;
    }

    return visualizationEvent(authorized, {
        itemId: value.currentItemId,
        status: value.status,
        reason: value.reason,
        frame: value.frame,
    });
}
