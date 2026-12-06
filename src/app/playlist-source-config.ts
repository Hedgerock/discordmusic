import { PlaylistProbeFailure } from "@discordmusic/adapters/catalog/probe-http.js";
import { youtubePlaylistId } from "@discordmusic/adapters/catalog/youtube-playlist.js";

export function readPlaylistSourceConfig(
    environment: NodeJS.ProcessEnv,
    arguments_: readonly string[],
) {
    const value = arguments_[0] ?? environment.PLAYLIST_PROBE_URL?.trim();

    if (arguments_.length > 1 || !value) {
        throw new PlaylistProbeFailure("ONE_YOUTUBE_PLAYLIST_URL_REQUIRED");
    }

    const playlistId = youtubePlaylistId(value);
    const youtubeApiKey = environment.YOUTUBE_API_KEY?.trim();

    if (!youtubeApiKey || /\s/.test(youtubeApiKey)) {
        throw new PlaylistProbeFailure("YOUTUBE_API_KEY_REQUIRED");
    }

    return { playlistId, youtubeApiKey };
}
