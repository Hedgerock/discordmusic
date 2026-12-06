import { vi } from "vitest";

import type {
    SessionOutcome,
    SessionRunner,
} from "@discordmusic/adapters/session/playback-sessions.js";

export const sessionRequest = {
    actorId: "456789012345678901",
    guildId: "123456789012345678",
    voiceChannelId: "234567890123456789",
    trackReference: "audius:B0aN9",
    requestId: "request-1",
};
export const sessionTrack = {
    trackReference: "audius:B0aN9",
    title: "Approved title",
    artist: "Approved artist",
    durationSeconds: 190,
    attribution: "Approved attribution",
};
export function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (cause: unknown) => void;
    const promise = new Promise<T>((yes, no) => {
        resolve = yes;
        reject = no;
    });

    return { promise, resolve, reject };
}
export function controlledRunner() {
    const runs: {
        request: Parameters<SessionRunner>[0];
        signal: AbortSignal;
        state: Parameters<SessionRunner>[2];
        result: ReturnType<typeof deferred<SessionOutcome>>;
        attach: Parameters<SessionRunner>[3];
    }[] = [];
    const run = vi.fn<SessionRunner>((request, signal, state, attach) => {
        const result = deferred<SessionOutcome>();

        runs.push({ request, signal, state, result, attach });

        return result.promise;
    });

    return { run, runs };
}
