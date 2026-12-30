import {
    bounded,
    MusicPilotFailure,
} from "@discordmusic/adapters/music/pilot-control.js";

// A deadline ends the wait. Only the original operation can prove release.
export class PendingCleanup extends MusicPilotFailure {
    readonly confirmed: Promise<boolean>;

    constructor(phase: string, operation: Promise<unknown>) {
        super(phase);
        this.confirmed = operation.then(
            () => true,
            (cause: unknown) =>
                cause instanceof PendingCleanup ? cause.confirmed : false,
        );
    }
}

export async function cleanupWithin(
    operation: Promise<void>,
    milliseconds: number,
    phase: string,
    confirmation: Promise<void> = operation,
): Promise<void> {
    try {
        await bounded(operation, milliseconds, phase);
    } catch (cause: unknown) {
        if (
            cause instanceof MusicPilotFailure &&
            cause.phase === phase + " (timeout)"
        ) {
            throw new PendingCleanup(cause.phase, confirmation);
        }

        throw cause;
    }
}
