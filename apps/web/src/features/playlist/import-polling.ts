/** Focus can bring a scheduled read forward, never start a second read. */
export function pollImport(
    read: (signal: AbortSignal) => Promise<number | null>,
) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
        clearTimeout(timer);
        timer = undefined;
        const delay = await read(controller.signal);

        if (!controller.signal.aborted && delay !== null) {
            timer = setTimeout(() => void poll(), delay);
        }
    };
    const focus = () => {
        if (timer !== undefined) {
            void poll();
        }
    };

    window.addEventListener("focus", focus);
    void poll();

    return () => {
        window.removeEventListener("focus", focus);
        clearTimeout(timer);
        controller.abort();
    };
}
