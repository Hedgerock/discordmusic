export class YoutubeProbeFailure extends Error {
    constructor(readonly code: string) {
        super(code);
    }
}

export class YoutubeCleanupPending extends YoutubeProbeFailure {
    constructor(readonly closed: Promise<number | null>) {
        super("SOURCE_CLEANUP_FAILED");
    }
}

export type YoutubeProbeLink = {
    kind: "track" | "radio";
    videoId: string;
    url: string;
};

const videoIdPattern = /^[a-zA-Z0-9_-]{11}$/;

export const youtubeProbeVersion = "2026.12.06";
export const youtubeProbeSha256 =
    "ac8abef21e2c2a6a341cff7969b05497aad40390b22beb5ab1bd1cdcf8792df5";
export const youtubeRadioLimit = 25;

export function parseYoutubeProbeLink(
    input: string,
    mode?: "track" | "radio",
): YoutubeProbeLink {
    let url: URL;

    try {
        url = new URL(input);
    } catch {
        throw new YoutubeProbeFailure("INVALID_YOUTUBE_URL");
    }

    if (
        input.length > 2048 ||
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.port ||
        url.hash ||
        ![
            "youtube.com",
            "www.youtube.com",
            "music.youtube.com",
            "m.youtube.com",
            "youtu.be",
        ].includes(url.hostname)
    ) {
        throw new YoutubeProbeFailure("INVALID_YOUTUBE_URL");
    }

    const short = url.hostname === "youtu.be";
    const videoId = short ? url.pathname.slice(1) : url.searchParams.get("v");
    const lists = url.searchParams.getAll("list");
    const videos = url.searchParams.getAll("v");
    const sharedMix = !short && url.pathname === "/playlist" && !videos.length;

    if (
        (!sharedMix &&
            ((!short && url.pathname !== "/watch") ||
                !videoId ||
                !videoIdPattern.test(videoId))) ||
        videos.length > 1 ||
        lists.length > 1
    ) {
        throw new YoutubeProbeFailure("INVALID_YOUTUBE_URL");
    }

    const list = lists[0];
    const seed = list?.startsWith("RD") ? list.slice(2) : undefined;
    const kind = mode ?? (seed === undefined ? "track" : "radio");

    if (kind === "track") {
        if (!videoId) {
            throw new YoutubeProbeFailure("INVALID_YOUTUBE_URL");
        }

        return {
            kind,
            videoId,
            url: `https://www.youtube.com/watch?v=${videoId}`,
        };
    }

    if (!seed || !videoIdPattern.test(seed)) {
        throw new YoutubeProbeFailure("UNSUPPORTED_RADIO_URL");
    }

    return {
        kind,
        videoId: seed,
        url: `https://www.youtube.com/watch?v=${seed}&list=RD${seed}`,
    };
}

export function youtubeProbeArguments(nodePath: string): string[] {
    return [
        "--ignore-config",
        "--no-config-locations",
        "--no-plugin-dirs",
        "--no-cache-dir",
        "--no-update",
        "--no-remote-components",
        "--no-js-runtimes",
        "--js-runtimes",
        `node:${nodePath}`,
        "--retries",
        "0",
        "--extractor-retries",
        "0",
        "--fragment-retries",
        "0",
        "--socket-timeout",
        "15",
        "--no-progress",
        "--no-warnings",
    ];
}

export type YoutubeProbeItem = {
    position: number;
    videoId: string | null;
    title: string;
    durationSeconds: number | null;
    available: boolean;
};

function record(input: unknown): Record<string, unknown> {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new YoutubeProbeFailure("INVALID_SOURCE_METADATA");
    }

    return input as Record<string, unknown>;
}

function item(input: unknown, position: number): YoutubeProbeItem {
    if (input === null) {
        return {
            position,
            videoId: null,
            title: "Unavailable video",
            durationSeconds: null,
            available: false,
        };
    }

    const value = record(input);
    const videoId =
        typeof value.id === "string" && videoIdPattern.test(value.id)
            ? value.id
            : null;
    const title =
        typeof value.title === "string"
            ? value.title.replace(/\p{Cc}/gu, " ").slice(0, 300)
            : "Unavailable video";
    const durationSeconds =
        typeof value.duration === "number" &&
        Number.isFinite(value.duration) &&
        value.duration > 0 &&
        value.duration <= 1800
            ? value.duration
            : null;

    return {
        position,
        videoId,
        title,
        durationSeconds,
        available:
            videoId !== null &&
            durationSeconds !== null &&
            value.is_live !== true &&
            ![
                "private",
                "premium_only",
                "subscriber_only",
                "needs_auth",
            ].includes(String(value.availability)),
    };
}

export function normalizeYoutubeProbe(
    input: unknown,
    link: YoutubeProbeLink,
): YoutubeProbeItem[] {
    const value = record(input);

    if (link.kind === "track") {
        const track = item(value, 0);

        if (track.videoId !== link.videoId || !track.available) {
            throw new YoutubeProbeFailure("UNAVAILABLE_VIDEO");
        }

        return [track];
    }

    if (
        !Array.isArray(value.entries) ||
        value.entries.length < 2 ||
        value.entries.length > youtubeRadioLimit
    ) {
        throw new YoutubeProbeFailure("INVALID_RADIO_QUEUE");
    }

    const items = value.entries.map(item);

    if (items[0]?.videoId !== link.videoId) {
        throw new YoutubeProbeFailure("RADIO_SEED_MISMATCH");
    }

    return items;
}
