import type {
    StartPlaylistRequest,
    StartPlaylistResult,
} from "@discordmusic/core/model/playlist-start.js";

export interface PlaylistStartPort {
    startPlaylist(request: StartPlaylistRequest): StartPlaylistResult;
}
