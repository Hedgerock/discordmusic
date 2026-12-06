export class PlaylistProbeFailure extends Error {
    constructor(readonly code: string) {
        super(`Playlist probe failed: ${code}.`);
        this.name = "PlaylistProbeFailure";
    }
}

export function record(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new PlaylistProbeFailure("INVALID_RESPONSE");
    }

    return value as Record<string, unknown>;
}

export function text(value: unknown, maximum = 512): string {
    if (typeof value !== "string" || !value.trim() || value.length > maximum) {
        throw new PlaylistProbeFailure("INVALID_RESPONSE");
    }

    return value;
}

export async function probeJson(
    url: URL,
    provider: "YOUTUBE" | "AUDIUS",
    signal: AbortSignal,
    fetcher: typeof fetch,
    headers: Record<string, string> = {},
): Promise<unknown> {
    const requestSignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(15_000),
    ]);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let body: ReadableStream<Uint8Array> | null = null;

    try {
        requestSignal.throwIfAborted();
        const response = await fetcher(url, {
            signal: requestSignal,
            redirect: "error",
            headers: { accept: "application/json", ...headers },
        });

        body = response.body;

        if (!response.ok) {
            throw new PlaylistProbeFailure(
                `${provider}_HTTP_${response.status}`,
            );
        }

        if (
            !response.headers
                .get("content-type")
                ?.includes("application/json") ||
            !response.body
        ) {
            throw new PlaylistProbeFailure("INVALID_RESPONSE");
        }

        reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let bytes = 0;

        while (true) {
            requestSignal.throwIfAborted();
            const part = await reader.read();

            if (part.done) {
                break;
            }

            bytes += part.value.byteLength;

            if (bytes > 1_048_576) {
                throw new PlaylistProbeFailure("RESPONSE_TOO_LARGE");
            }

            chunks.push(part.value);
        }

        requestSignal.throwIfAborted();

        return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    } catch (cause: unknown) {
        if (signal.aborted) {
            throw new PlaylistProbeFailure("CANCELLED");
        }

        if (requestSignal.aborted) {
            throw new PlaylistProbeFailure(`${provider}_TIMEOUT`);
        }

        if (cause instanceof PlaylistProbeFailure) {
            throw cause;
        }

        throw new PlaylistProbeFailure(`${provider}_REQUEST_FAILED`);
    } finally {
        if (reader) {
            await reader.cancel().catch(() => {});
            reader.releaseLock();
        } else {
            await body?.cancel().catch(() => {});
        }
    }
}
