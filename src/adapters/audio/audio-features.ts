export const featureLimits = Object.freeze({
    sampleRate: 48000,
    samples: 4800,
    blockBytes: 19200,
    fftSize: 4096,
    bands: 16,
    frames: 6000,
    frameBytes: 32,
    ageMs: 250,
    workers: 4,
    queueBlocks: 128,
    startupMs: 5000,
    jobMs: 1000,
    closeMs: 1000,
});

export interface AudioFeatures {
    readonly rms: number;
    readonly peak: number;
    readonly bands: readonly number[];
}
export interface AudioFeatureFrame extends AudioFeatures {
    readonly sequence: number;
    readonly positionMs: number;
    readonly playbackPositionMs: number;
}
export type AnalysisReason =
    "ANALYSIS_CAPACITY" | "ANALYSIS_FAILED" | "ANALYSIS_LIMIT" | "FEATURE_GAP";
export interface FeatureReading {
    readonly itemId: string;
    readonly status: "warming" | "ready" | "unavailable";
    readonly reason: AnalysisReason | null;
    readonly frame: AudioFeatureFrame | null;
}

const size = featureLimits.fftSize;
const window = Float64Array.from(
    { length: size },
    (_, n) => 0.5 * (1 - Math.cos((2 * Math.PI * n) / (size - 1))),
);
const windowSum = window.reduce((sum, value) => sum + value, 0);
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const levelByte = (value: number) => Math.round(255 * clamp(value));

/** Fixed-size radix-2 FFT; this module is executed by the analysis Worker. */
export function analyzeSamples(samples: Float32Array): AudioFeatures {
    if (samples.length !== featureLimits.samples) {
        throw new Error("Invalid PCM block.");
    }

    let energy = 0;
    let peak = 0;
    let mean = 0;
    const offset = samples.length - size;

    for (let i = 0; i < samples.length; i++) {
        const value = samples[i]!;

        if (!Number.isFinite(value)) {
            throw new Error("Invalid PCM sample.");
        }

        energy += value * value;
        peak = Math.max(peak, Math.abs(value));

        if (i >= offset) {
            mean += value;
        }
    }

    mean /= size;
    const real = new Float64Array(size);
    const imaginary = new Float64Array(size);

    for (let i = 0; i < size; i++) {
        real[i] = (samples[offset + i]! - mean) * window[i]!;
    }

    for (let i = 1, j = 0; i < size; i++) {
        let bit = size >> 1;

        while (j & bit) {
            j ^= bit;
            bit >>= 1;
        }

        j ^= bit;

        if (i < j) {
            [real[i], real[j]] = [real[j]!, real[i]!];
        }
    }

    for (let length = 2; length <= size; length *= 2) {
        const angle = (-2 * Math.PI) / length;
        const stepReal = Math.cos(angle);
        const stepImaginary = Math.sin(angle);

        for (let start = 0; start < size; start += length) {
            let wr = 1;
            let wi = 0;

            for (let j = 0; j < length / 2; j++) {
                const a = start + j;
                const b = a + length / 2;
                const tr = real[b]! * wr - imaginary[b]! * wi;
                const ti = real[b]! * wi + imaginary[b]! * wr;

                real[b] = real[a]! - tr;
                imaginary[b] = imaginary[a]! - ti;
                real[a] = real[a]! + tr;
                imaginary[a] = imaginary[a]! + ti;
                const next = wr * stepReal - wi * stepImaginary;

                wi = wr * stepImaginary + wi * stepReal;
                wr = next;
            }
        }
    }

    const amplitudes = Array<number>(featureLimits.bands).fill(0);

    for (let k = 1; k < size / 2; k++) {
        const frequency = (k * featureLimits.sampleRate) / size;

        if (frequency < 32 || frequency > 16000) {
            continue;
        }

        const band = Math.min(
            15,
            Math.floor((16 * Math.log(frequency / 32)) / Math.log(500)),
        );
        const amplitude = (2 * Math.hypot(real[k]!, imaginary[k]!)) / windowSum;

        amplitudes[band] = Math.max(amplitudes[band]!, amplitude);
    }

    return {
        rms: levelByte(Math.sqrt(energy / samples.length)),
        peak: levelByte(peak),
        bands: amplitudes.map((value) => {
            const db = Math.max(
                -72,
                Math.min(0, 20 * Math.log10(Math.max(value, 10 ** (-72 / 20)))),
            );

            return Math.round((255 * (db + 72)) / 72);
        }),
    };
}

export function validFeatures(value: unknown): value is AudioFeatures {
    if (!value || typeof value !== "object") {
        return false;
    }

    const input = value as Record<string, unknown>;
    const byte = (v: unknown) =>
        Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 255;

    return (
        byte(input.rms) &&
        byte(input.peak) &&
        Array.isArray(input.bands) &&
        input.bands.length === featureLimits.bands &&
        Array.from(input.bands).every(byte)
    );
}
