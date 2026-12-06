import { isMainThread, parentPort } from "node:worker_threads";

import {
    analyzeSamples,
    featureLimits,
} from "@discordmusic/adapters/audio/audio-features.js";

if (isMainThread || !parentPort) {
    throw new Error("Analysis requires a Worker.");
}

const port = parentPort;

port.on("message", (value: unknown) => {
    if (!value || typeof value !== "object") {
        throw new Error("Invalid analysis message.");
    }

    const input = value as Record<string, unknown>;

    if (
        input.kind !== "analyze" ||
        !Number.isSafeInteger(input.sequence) ||
        (input.sequence as number) < 1 ||
        (input.sequence as number) > featureLimits.frames ||
        !(input.samples instanceof ArrayBuffer) ||
        input.samples.byteLength !== featureLimits.blockBytes
    ) {
        throw new Error("Invalid analysis block.");
    }

    const result = analyzeSamples(new Float32Array(input.samples));

    port.postMessage({ kind: "frame", sequence: input.sequence, ...result });
});
port.postMessage({ kind: "ready" });
