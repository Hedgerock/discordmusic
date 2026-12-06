import { approvedTrack } from "@discordmusic/adapters/audius/approved-track.js";

export const testMediaUrl = `https://cn0.mainnet.audiusindex.org/tracks/cidstream/${approvedTrack.cid}?signature=private-test-signature`;

export function approvedMetadata() {
    return {
        data: {
            id: approvedTrack.id,
            title: approvedTrack.title,
            duration: approvedTrack.duration,
            track_cid: approvedTrack.cid,
            permalink: approvedTrack.permalink,
            license: approvedTrack.apiLicense,
            user: {
                id: approvedTrack.artistId,
                handle: approvedTrack.handle,
                name: approvedTrack.artist,
            },
            access: { stream: true, download: false },
            is_available: true,
            is_streamable: true,
            is_delete: false,
            is_unlisted: false,
            is_stream_gated: false,
            is_scheduled_release: false,
            allowed_api_keys: null,
            access_authorities: null,
            stream_conditions: null,
            stream: { url: testMediaUrl },
        },
    };
}
