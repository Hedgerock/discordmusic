// A subscription is only restored after its first valid playback event.
// HTTP success and EventSource.open both precede that confirmation.
export function createPlaybackRecovery(
    onInterruption: (lost: boolean) => void,
) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    const cancel = () => {
        clearTimeout(timer);
        timer = undefined;
    };
    const reset = () => {
        cancel();

        if (failures > 0) {
            failures = 0;
            onInterruption(false);
        }
    };

    return {
        get interrupted() {
            return failures > 0;
        },
        cancel,
        reset,
        expectSnapshot(expired: () => void) {
            cancel();
            timer = setTimeout(expired, 8_000);
        },
        retry(connect: () => void) {
            cancel();
            failures = Math.min(4, failures + 1);

            if (failures === 1) {
                onInterruption(true);
            }

            timer = setTimeout(
                connect,
                Math.min(15_000, 1_000 * 2 ** failures),
            );
        },
    };
}
