import {
    PlaylistProbeFailure,
    probeJson,
    record,
    text,
} from "@discordmusic/adapters/catalog/probe-http.js";

export interface AudiusCandidate {
    readonly id: string;
    readonly title: string;
    readonly artist: string;
    readonly durationSeconds: number;
    readonly page: string;
    readonly license: string | null;
    readonly isrc: string | null;
    readonly apiStreamable: boolean;
    readonly reviewRequired: true;
}

export async function searchAudiusCandidates(
    query: string,
    apiKey: string | undefined,
    signal: AbortSignal,
    fetcher: typeof fetch,
): Promise<readonly AudiusCandidate[]> {
    const url = new URL("https://api.audius.co/v1/tracks/search");

    url.search = new URLSearchParams({
        query,
        limit: "5",
        app_name: "discord-music-bot-probe",
    }).toString();
    const response = record(
        await probeJson(
            url,
            "AUDIUS",
            signal,
            fetcher,
            apiKey ? { "x-api-key": apiKey } : {},
        ),
    );

    if (!Array.isArray(response.data) || response.data.length > 5) {
        throw new PlaylistProbeFailure("INVALID_RESPONSE");
    }

    return response.data.map((value) => {
        const track = record(value);
        const user = record(track.user);
        const id = text(track.id, 64);
        const permalink = text(track.permalink, 512);
        const duration = track.duration;

        if (
            !/^[\w-]+$/.test(id) ||
            !/^\/[\w-]+\/[^\s?#]+$/.test(permalink) ||
            typeof duration !== "number" ||
            !Number.isSafeInteger(duration) ||
            duration <= 0
        ) {
            throw new PlaylistProbeFailure("INVALID_RESPONSE");
        }

        const access = track.access ? record(track.access) : {};

        return {
            id,
            title: text(track.title),
            artist: text(user.name),
            durationSeconds: duration,
            page: new URL(permalink, "https://audius.co").href,
            license: track.license ? text(track.license) : null,
            isrc: track.isrc ? text(track.isrc, 32) : null,
            apiStreamable:
                track.is_available === true &&
                track.is_streamable === true &&
                track.is_stream_gated === false &&
                track.is_delete === false &&
                access.stream === true,
            reviewRequired: true,
        };
    });
}
