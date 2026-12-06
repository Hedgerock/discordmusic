export class MusicPilotFailure extends Error {
    constructor(
        readonly phase: string,
        options?: ErrorOptions,
    ) {
        super(`Music pilot failed during ${phase}.`, options);
        this.name = "MusicPilotFailure";
    }
}

export const musicLimits = Object.freeze({
    metadata: 20_000,
    headers: 15_000,
    idle: 30_000,
    client: 20_000,
    message: 15_000,
    connection: 20_000,
    start: 15_000,
    exit: 5_000,
    cleanup: 10_000,
    jsonBytes: 262_144,
    audioBytes: 25_165_824,
    process: 600_000,
});

export async function bounded<T>(
    operation: Promise<T>,
    milliseconds: number,
    phase: string,
    signal?: AbortSignal,
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = () => {};
    const failure = new Promise<never>((_, reject) => {
        cancelled = () => reject(signal?.reason);

        if (signal?.aborted) {
            cancelled();
        } else {
            signal?.addEventListener("abort", cancelled, { once: true });
        }

        timer = setTimeout(
            () => reject(new MusicPilotFailure(`${phase} (timeout)`)),
            milliseconds,
        );
    });

    try {
        return await Promise.race([operation, failure]);
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancelled);
    }
}

export function combineAbort(parent?: AbortSignal): {
    controller: AbortController;
    unlink: () => void;
} {
    const controller = new AbortController();
    const cancel = () => controller.abort(parent?.reason);

    if (parent?.aborted) {
        cancel();
    } else {
        parent?.addEventListener("abort", cancel, { once: true });
    }

    return {
        controller,
        unlink: () => parent?.removeEventListener("abort", cancel),
    };
}
