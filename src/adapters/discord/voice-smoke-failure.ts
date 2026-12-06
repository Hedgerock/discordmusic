export class VoiceSmokeFailure extends Error {
    constructor(
        readonly phase: string,
        options?: ErrorOptions,
    ) {
        super(`Voice smoke failed during ${phase}.`, options);
        this.name = "VoiceSmokeFailure";
    }
}

export async function withDeadline<T>(
    operation: Promise<T>,
    milliseconds: number,
    phase: string,
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(
            () => reject(new VoiceSmokeFailure(`${phase} (timeout)`)),
            milliseconds,
        );
    });

    try {
        return await Promise.race([operation, deadline]);
    } finally {
        clearTimeout(timer);
    }
}
