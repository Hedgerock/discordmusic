import { Readable } from "node:stream";

import type { ResolvedMusicTrack } from "@discordmusic/adapters/audio/music-source.js";
import {
    approvedAudioHosts,
    approvedTrack,
} from "@discordmusic/adapters/audius/approved-track.js";
import {
    bounded,
    combineAbort,
    musicLimits,
    MusicPilotFailure,
} from "@discordmusic/adapters/music/pilot-control.js";

export type { ResolvedMusicTrack } from "@discordmusic/adapters/audio/music-source.js";

function object(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new MusicPilotFailure("Audius response shape");
    }

    return value as Record<string, unknown>;
}

export function validateAudioUrl(value: string | URL): URL {
    let url: URL;

    try {
        url = new URL(value);
    } catch {
        throw new MusicPilotFailure("audio URL");
    }

    if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.hash ||
        (url.port && url.port !== "443") ||
        !approvedAudioHosts.has(url.hostname) ||
        url.pathname !== `/tracks/cidstream/${approvedTrack.cid}`
    ) {
        throw new MusicPilotFailure("audio URL policy");
    }

    return url;
}

export function validateTrack(value: unknown): ResolvedMusicTrack {
    const track = object(value);
    const user = object(track.user);
    const access = object(track.access);
    const empty = (field: unknown) =>
        field === null || (Array.isArray(field) && field.length === 0);

    if (
        track.id !== approvedTrack.id ||
        track.title !== approvedTrack.title ||
        track.track_cid !== approvedTrack.cid ||
        track.permalink !== approvedTrack.permalink ||
        user.id !== approvedTrack.artistId ||
        user.handle !== approvedTrack.handle ||
        user.name !== approvedTrack.artist ||
        track.license !== approvedTrack.apiLicense ||
        track.duration !== approvedTrack.duration ||
        track.is_available !== true ||
        track.is_streamable !== true ||
        access.stream !== true ||
        track.is_delete !== false ||
        track.is_unlisted !== false ||
        track.is_stream_gated !== false ||
        track.is_scheduled_release !== false ||
        !empty(track.allowed_api_keys) ||
        !empty(track.access_authorities) ||
        track.stream_conditions !== null
    ) {
        throw new MusicPilotFailure("track access or approval");
    }

    const stream = object(track.stream);

    if (typeof stream.url !== "string") {
        throw new MusicPilotFailure("stream URL missing");
    }

    let primary: URL;

    try {
        primary = new URL(stream.url);
    } catch {
        throw new MusicPilotFailure("audio URL");
    }

    if (
        primary.protocol !== "https:" ||
        primary.username ||
        primary.password ||
        primary.hash ||
        (primary.port && primary.port !== "443")
    ) {
        throw new MusicPilotFailure("audio URL policy");
    }

    const candidates = [
        stream.url,
        ...(Array.isArray(stream.mirrors) ? stream.mirrors : []),
    ];
    const admitted: URL[] = [];

    for (const candidate of candidates) {
        if (typeof candidate !== "string") {
            continue;
        }

        try {
            const url = new URL(candidate);

            // The API supplies mirror origins; the signed path belongs to the same approved CID.
            if (
                url.pathname === "/" &&
                !url.search &&
                !url.hash &&
                !url.username &&
                !url.password &&
                url.protocol === "https:" &&
                (!url.port || url.port === "443") &&
                approvedAudioHosts.has(url.hostname)
            ) {
                admitted.push(
                    validateAudioUrl(
                        new URL(primary.pathname + primary.search, url),
                    ),
                );
            } else {
                admitted.push(validateAudioUrl(url));
            }
        } catch {
            /* Unapproved mirrors are never requested. */
        }
    }

    const mediaUrl =
        admitted.find(
            (url) => url.hostname === "cn0.mainnet.audiusindex.org",
        ) ?? admitted[0];

    if (!mediaUrl) {
        throw new MusicPilotFailure("audio URL policy");
    }

    return {
        id: approvedTrack.id,
        duration: approvedTrack.duration,
        mediaUrl,
    };
}

export class AudiusSource {
    constructor(
        private readonly apiKey?: string,
        private readonly fetcher: typeof fetch = fetch,
    ) {}

    async resolve(
        trackId: string,
        signal: AbortSignal,
    ): Promise<ResolvedMusicTrack> {
        if (trackId !== approvedTrack.id) {
            throw new MusicPilotFailure("track ID approval");
        }

        const { controller, unlink } = combineAbort(signal);
        let response: Response | undefined;

        try {
            const operation = (async () => {
                response = await this.fetcher(
                    `https://api.audius.co/v1/tracks/${approvedTrack.id}`,
                    {
                        redirect: "manual",
                        signal: controller.signal,
                        headers: {
                            Accept: "application/json",
                            ...(this.apiKey
                                ? { "x-api-key": this.apiKey }
                                : {}),
                        },
                    },
                );

                if (response.status !== 200) {
                    throw new MusicPilotFailure(
                        `Audius HTTP ${response.status}`,
                    );
                }

                if (
                    response.headers
                        .get("content-type")
                        ?.split(";")[0]
                        ?.trim()
                        .toLowerCase() !== "application/json" ||
                    !response.body
                ) {
                    throw new MusicPilotFailure("Audius JSON response");
                }

                const reader = response.body.getReader();
                const chunks: Uint8Array[] = [];
                let bytes = 0;

                try {
                    while (true) {
                        const part = await reader.read();

                        if (part.done) {
                            break;
                        }

                        bytes += part.value.byteLength;

                        if (bytes > musicLimits.jsonBytes) {
                            throw new MusicPilotFailure("Audius JSON size");
                        }

                        chunks.push(part.value);
                    }
                } finally {
                    reader.releaseLock();
                }

                const parsed: unknown = JSON.parse(
                    Buffer.concat(chunks).toString("utf8"),
                );

                return validateTrack(object(parsed).data);
            })();

            return await bounded(
                operation,
                musicLimits.metadata,
                "Audius metadata",
                signal,
            );
        } finally {
            controller.abort();
            unlink();

            if (response?.body && !response.body.locked) {
                void response.body.cancel().catch(() => {});
            }
        }
    }

    async open(
        track: ResolvedMusicTrack,
        signal: AbortSignal,
        onFirstByte?: () => void,
    ): Promise<Readable> {
        const { controller, unlink } = combineAbort(signal);
        let response: Response | undefined;

        try {
            let url = validateAudioUrl(track.mediaUrl);

            for (let hop = 0; hop <= 3; hop++) {
                response = await bounded<Response>(
                    this.fetcher(url, {
                        redirect: "manual",
                        signal: controller.signal,
                        headers: { Accept: "audio/mpeg" },
                    }).then((received) => {
                        if (controller.signal.aborted) {
                            void received.body?.cancel().catch(() => {});
                            controller.signal.throwIfAborted();
                        }

                        return received;
                    }),
                    musicLimits.headers,
                    "audio headers",
                    signal,
                );

                if ([301, 302, 303, 307, 308].includes(response.status)) {
                    const location = response.headers.get("location");

                    void response.body?.cancel().catch(() => {});

                    if (!location || hop === 3) {
                        throw new MusicPilotFailure("audio redirect limit");
                    }

                    url = validateAudioUrl(new URL(location, url));
                    continue;
                }

                if (response.status !== 200) {
                    throw new MusicPilotFailure(
                        `audio HTTP ${response.status}`,
                    );
                }

                if (
                    response.headers
                        .get("content-type")
                        ?.split(";")[0]
                        ?.trim()
                        .toLowerCase() !== "audio/mpeg" ||
                    !response.body
                ) {
                    throw new MusicPilotFailure("audio MIME");
                }

                const size = response.headers.get("content-length");

                if (
                    size !== null &&
                    (!/^\d+$/.test(size) ||
                        Number(size) > musicLimits.audioBytes)
                ) {
                    throw new MusicPilotFailure("audio size");
                }

                const reader = response.body.getReader();

                async function* chunks() {
                    let bytes = 0;

                    try {
                        while (true) {
                            const part = await bounded(
                                reader.read(),
                                musicLimits.idle,
                                "audio input idle",
                                controller.signal,
                            );

                            if (part.done) {
                                break;
                            }

                            if (bytes === 0 && part.value.byteLength > 0) {
                                try {
                                    onFirstByte?.();
                                } catch {
                                    /* The observer never owns the source. */
                                }
                            }

                            bytes += part.value.byteLength;

                            if (bytes > musicLimits.audioBytes) {
                                throw new MusicPilotFailure("audio size");
                            }

                            yield part.value;
                        }
                    } finally {
                        controller.abort();
                        unlink();
                        void reader.cancel().catch(() => {});
                    }
                }
                const source = Readable.from(chunks(), {
                    objectMode: false,
                    highWaterMark: 65_536,
                });
                const destroy = source.destroy.bind(source);

                source.destroy = (cause?: Error) => {
                    controller.abort();
                    unlink();
                    void reader.cancel().catch(() => {});

                    return destroy(cause);
                };

                return source;
            }

            throw new MusicPilotFailure("audio redirect limit");
        } catch (cause: unknown) {
            controller.abort();
            unlink();

            if (response?.body && !response.body.locked) {
                void response.body.cancel().catch(() => {});
            }

            throw cause;
        }
    }
}
