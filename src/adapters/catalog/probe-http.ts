import { youtubeRefusal } from "@discordmusic/adapters/catalog/youtube-data-errors.js";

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

async function readJson(
    body: ReadableStream<Uint8Array>,
    signal: AbortSignal,
    limit: number,
): Promise<unknown> {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    const cancel = () => void reader.cancel().catch(() => {});
    let bytes = 0;

    signal.addEventListener("abort", cancel, { once: true });

    try {
        while (true) {
            signal.throwIfAborted();
            const part = await reader.read();

            if (part.done) {
                break;
            }

            bytes += part.value.byteLength;

            if (bytes > limit) {
                throw new PlaylistProbeFailure("RESPONSE_TOO_LARGE");
            }

            chunks.push(part.value);
        }

        signal.throwIfAborted();

        try {
            return JSON.parse(
                Buffer.concat(chunks).toString("utf8"),
            ) as unknown;
        } catch {
            throw new PlaylistProbeFailure("INVALID_RESPONSE");
        }
    } finally {
        signal.removeEventListener("abort", cancel);
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}

async function responseData(
    response: Response,
    provider: "YOUTUBE" | "AUDIUS",
    signal: AbortSignal,
) {
    const json =
        response.headers
            .get("content-type")
            ?.split(";")[0]
            ?.trim()
            .toLowerCase() === "application/json";

    if (response.ok && json && response.body) {
        return readJson(response.body, signal, 1_048_576);
    }

    if (
        provider === "YOUTUBE" &&
        response.status === 403 &&
        json &&
        response.body
    ) {
        const data = await readJson(response.body, signal, 16_384).catch(
            () => null,
        );

        throw new PlaylistProbeFailure(youtubeRefusal(data));
    }

    await response.body?.cancel().catch(() => {});

    if (provider === "YOUTUBE" && response.status === 429) {
        throw new PlaylistProbeFailure("YOUTUBE_RATE_LIMITED");
    }

    if (provider === "YOUTUBE" && response.status === 401) {
        throw new PlaylistProbeFailure("YOUTUBE_ACCESS_DENIED");
    }

    throw new PlaylistProbeFailure(
        response.ok
            ? "INVALID_RESPONSE"
            : `${provider}_HTTP_${response.status}`,
    );
}

export async function probeJson(
    url: URL,
    provider: "YOUTUBE" | "AUDIUS",
    signal: AbortSignal,
    fetcher: typeof fetch,
    headers: Record<string, string> = {},
    begin?: () => (code: string | null) => void,
): Promise<unknown> {
    const requestSignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(15_000),
    ]);
    let finish: ReturnType<NonNullable<typeof begin>> | undefined;

    try {
        requestSignal.throwIfAborted();
        finish = begin?.();
        const response = await fetcher(url, {
            signal: requestSignal,
            redirect: "error",
            headers: { accept: "application/json", ...headers },
        });

        const result = await responseData(response, provider, requestSignal);

        requestSignal.throwIfAborted();
        finish?.(null);

        return result;
    } catch (cause: unknown) {
        const failure = signal.aborted
            ? new PlaylistProbeFailure("CANCELLED")
            : requestSignal.aborted
              ? new PlaylistProbeFailure(`${provider}_TIMEOUT`)
              : cause instanceof PlaylistProbeFailure
                ? cause
                : new PlaylistProbeFailure(`${provider}_REQUEST_FAILED`);

        finish?.(failure.code);

        throw failure;
    }
}
