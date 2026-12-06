import type { Client } from "discord.js";

import { mapApprovedYoutubeItem } from "@discordmusic/adapters/catalog/approved-youtube-mapping.js";
import { PlaylistProbeFailure } from "@discordmusic/adapters/catalog/probe-http.js";
import { readYoutubeProbe } from "@discordmusic/adapters/catalog/youtube-playlist.js";
import { readPlaylistSourceConfig } from "@discordmusic/app/playlist-source-config.js";
import {
    readQueueSmokeConfig,
    runQueueSmoke,
} from "@discordmusic/app/run-queue-smoke.js";
import { createVoiceSmokeClient } from "@discordmusic/app/run-voice-smoke.js";

export async function runPlaylistSmoke(
    environment: NodeJS.ProcessEnv,
    arguments_: readonly string[],
    signal: AbortSignal,
    createClient: () => Client = createVoiceSmokeClient,
    fetcher: typeof fetch = fetch,
): Promise<void> {
    const { playlistId, youtubeApiKey } = readPlaylistSourceConfig(
        environment,
        arguments_,
    );

    readQueueSmokeConfig(environment);
    signal.throwIfAborted();
    console.info("Playlist metadata: reading.");
    const metadataSignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(45_000),
    ]);
    const playlist = await readYoutubeProbe(
        playlistId,
        youtubeApiKey,
        metadataSignal,
        fetcher,
    );

    if (playlist.hasMore) {
        throw new PlaylistProbeFailure(
            "PLAYLIST_PILOT_REQUIRES_COMPLETE_LIST_UP_TO_5_ITEMS",
        );
    }

    const items = playlist.items.map(mapApprovedYoutubeItem);
    const references = items.flatMap((item) =>
        item.status === "admitted" ? [item.trackReference] : [],
    );

    console.info(
        `Playlist preview: ${JSON.stringify({ kind: "playlist_audio_preview", schema: 1, playlistId, admitted: references.length, unavailable: items.length - references.length, items })}`,
    );

    if (!references.length) {
        throw new PlaylistProbeFailure("NO_APPROVED_PLAYLIST_ITEMS");
    }

    if (references.length > 2) {
        throw new PlaylistProbeFailure("PLAYLIST_PILOT_LIMIT_2_ADMITTED_ITEMS");
    }

    signal.throwIfAborted();
    console.info("Playlist playback: connecting.");
    await runQueueSmoke(environment, signal, createClient, {
        trackReferences: references,
    });
}
