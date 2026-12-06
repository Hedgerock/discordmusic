import {
    featureLimits,
    validFeatures,
} from "@discordmusic/adapters/audio/audio-features.js";
import type {
    AudioFeatureFrame,
    AudioFeatures,
} from "@discordmusic/adapters/audio/audio-features.js";

/** Per-occurrence packed storage. No audio samples are retained here. */
export class FeatureTimeline {
    private readonly storage = Buffer.alloc(
        featureLimits.frames * featureLimits.frameBytes,
    );
    private lastSequence = 0;
    get byteLength(): number {
        return this.storage.byteLength;
    }
    append(sequence: number, features: AudioFeatures): void {
        if (
            !Number.isSafeInteger(sequence) ||
            sequence <= this.lastSequence ||
            sequence > featureLimits.frames ||
            !validFeatures(features)
        ) {
            throw new Error("Invalid feature frame.");
        }

        const at = (sequence - 1) * featureLimits.frameBytes;

        this.storage.writeUInt32LE(sequence, at);
        this.storage.writeUInt32LE(sequence * 100, at + 4);
        this.storage[at + 8] = features.rms;
        this.storage[at + 9] = features.peak;
        this.storage.set(features.bands, at + 10);
        this.lastSequence = sequence;
    }
    select(positionMs: number): AudioFeatureFrame | null {
        if (
            !Number.isSafeInteger(positionMs) ||
            positionMs < 0 ||
            positionMs > 600000
        ) {
            return null;
        }

        for (
            let sequence = Math.min(
                featureLimits.frames,
                Math.floor(positionMs / 100),
            );
            sequence > 0 && positionMs - sequence * 100 <= featureLimits.ageMs;
            sequence--
        ) {
            const at = (sequence - 1) * featureLimits.frameBytes;

            if (!this.storage.readUInt32LE(at)) {
                continue;
            }

            return {
                sequence,
                positionMs: this.storage.readUInt32LE(at + 4),
                playbackPositionMs: positionMs,
                rms: this.storage[at + 8]!,
                peak: this.storage[at + 9]!,
                bands: [...this.storage.subarray(at + 10, at + 26)],
            };
        }

        return null;
    }
}
