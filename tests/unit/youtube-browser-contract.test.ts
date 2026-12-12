import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
    parsePlaylistPreview,
    readPlaylistPreview,
} from "@discordmusic/web/lib/playlist-preview.js";
import {
    addPlaylistItems,
    parsePlayback,
    startPlaylistItems,
} from "@discordmusic/web/lib/playback.js";
import { PlaybackQueue } from "@discordmusic/core/model/playback-queue.js";
import { sessionRequest } from "../support/session-fixture.js";
import {
    sourceUrl,
    youtubePlan,
    youtubeSelection,
} from "../support/youtube-plan.js";

afterEach(() => vi.unstubAllGlobals());

describe("browser contract for selected YouTube source", () => {
    it.each(["track", "radio", "playlist"] as const)(
        "should_decode_pinned_source_when_kind_is_%s",
        (mode) => {
            //given
            const plan = youtubePlan(
                mode,
                mode === "track"
                    ? ["abcdefghijk"]
                    : ["abcdefghijk", "lmnopqrstuv"],
            );
            const value = { ...plan.preview, previewId: randomUUID() };

            //when
            const result = parsePlaylistPreview(value);

            //then
            expect(result.kind).toBe(mode);
            expect(result.items).toEqual(plan.preview.items);
        },
    );
    it("should_reject_cross_video_reference_when_source_card_does_not_match_position", () => {
        //given
        const plan = youtubePlan();
        const value = {
            ...plan.preview,
            previewId: randomUUID(),
            items: [
                {
                    ...plan.preview.items[0],
                    trackReference: plan.tracks[1]!.trackReference,
                },
            ],
        };

        //when & then
        expect(() => parsePlaylistPreview(value)).toThrow();
    });
    it("should_reject_unscoped_youtube_cards_when_preview_token_is_missing", () => {
        //given
        const plan = youtubePlan("playlist");

        //when & then
        expect(() => parsePlaylistPreview(plan.preview)).toThrow();
    });
    it("should_send_explicit_track_mode_when_a_radio_link_is_used_for_one_video", async () => {
        //given
        const plan = youtubePlan("track", ["abcdefghijk"]);
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(
                JSON.stringify({
                    ...plan.preview,
                    previewId: randomUUID(),
                }),
            ),
        );

        vi.stubGlobal("fetch", fetcher);
        //when
        const result = await readPlaylistPreview(
            sessionRequest.guildId,
            sourceUrl,
            "csrf",
            new AbortController().signal,
            1,
            "track",
        );

        //then
        expect(result.kind).toBe("track");
        expect(JSON.parse(fetcher.mock.calls[0]![1]!.body as string)).toEqual({
            url: sourceUrl,
            mode: "track",
            limit: 1,
        });
    });
    it("should_decode_distinct_cards_when_snapshot_contains_a_current_track_and_two_next_tracks", () => {
        //given
        const plan = youtubePlan("playlist", [
            "abcdefghijk",
            "lmnopqrstuv",
            "wxyz0123456",
        ]);
        const items = plan.tracks.map((track) => ({
            itemId: randomUUID(),
            trackReference: track.trackReference,
        }));
        const queue = new PlaybackQueue({
            runtimeId: randomUUID(),
            sessionId: randomUUID(),
            guildId: sessionRequest.guildId,
            voiceChannelId: sessionRequest.voiceChannelId,
            first: items[0]!,
            upcoming: items.slice(1),
            tracks: plan.tracks,
        });

        //when
        const decoded = parsePlayback(queue.snapshot());

        //then
        expect(decoded.tracks).toEqual(plan.tracks);
        expect(decoded.upcoming.map((item) => item.trackReference)).toEqual(
            plan.tracks.slice(1).map((track) => track.trackReference),
        );
    });
    it("should_reject_extra_unreferenced_cards_when_source_snapshot_is_decoded", () => {
        //given
        const plan = youtubePlan();
        const queue = new PlaybackQueue({
            runtimeId: randomUUID(),
            sessionId: randomUUID(),
            guildId: sessionRequest.guildId,
            voiceChannelId: sessionRequest.voiceChannelId,
            first: {
                itemId: randomUUID(),
                trackReference: plan.tracks[0]!.trackReference,
            },
            tracks: plan.tracks,
        });

        //when & then
        expect(() =>
            parsePlayback({ ...queue.snapshot(), tracks: plan.tracks }),
        ).toThrow();
    });
    it("should_send_frozen_start_to_source_endpoint_and_preserve_selection_identity", async () => {
        //given
        const plan = youtubePlan("track", ["abcdefghijk"]);
        const previewId = randomUUID();
        const snapshot = {
            runtimeId: randomUUID(),
            guildId: sessionRequest.guildId,
            revision: 0,
            controlVersion: 0,
            currentItemId: null,
            queueVersion: 0,
            pauseRequested: false,
            upcoming: [],
            history: [],
            tracks: [],
            positionMs: 0,
            state: "idle" as const,
            sessionId: null,
            voiceChannelId: null,
            track: null,
            error: null,
            cleanupComplete: null,
        };
        const fetcher = vi
            .fn<typeof fetch>()
            .mockImplementation(async (_input, init) => {
                const body = JSON.parse(init!.body as string);

                return new Response(
                    JSON.stringify({
                        requestId: body.requestId,
                        sessionId: randomUUID(),
                        revision: 1,
                        itemIds: [randomUUID()],
                    }),
                    { status: 202 },
                );
            });

        vi.stubGlobal("fetch", fetcher);
        //when
        await startPlaylistItems(
            snapshot,
            sessionRequest.voiceChannelId,
            sourceUrl,
            youtubeSelection(plan),
            "csrf",
            new AbortController().signal,
            previewId,
        );

        //then
        expect(fetcher.mock.calls[0]![0]).toBe(
            `/api/guilds/${sessionRequest.guildId}/playback/source`,
        );
        expect(
            JSON.parse(fetcher.mock.calls[0]![1]!.body as string),
        ).toMatchObject({ previewId, items: youtubeSelection(plan) });
    });
    it("should_send_frozen_append_without_replaying_when_receipt_is_valid", async () => {
        //given
        const plan = youtubePlan("track", ["abcdefghijk"]);
        const queue = new PlaybackQueue({
            runtimeId: randomUUID(),
            sessionId: randomUUID(),
            guildId: sessionRequest.guildId,
            voiceChannelId: sessionRequest.voiceChannelId,
            first: {
                itemId: randomUUID(),
                trackReference: plan.tracks[0]!.trackReference,
            },
            tracks: plan.tracks,
        });
        const snapshot = parsePlayback(queue.snapshot());
        const previewId = randomUUID();
        const fetcher = vi
            .fn<typeof fetch>()
            .mockImplementation(async (_input, init) => {
                const body = JSON.parse(init!.body as string);

                return new Response(
                    JSON.stringify({
                        requestId: body.requestId,
                        sessionId: snapshot.sessionId,
                        revision: snapshot.revision + 1,
                        itemIds: [randomUUID()],
                    }),
                    { status: 201 },
                );
            });

        vi.stubGlobal("fetch", fetcher);
        //when
        await addPlaylistItems(
            snapshot,
            sourceUrl,
            youtubeSelection(plan),
            "csrf",
            new AbortController().signal,
            previewId,
        );

        //then
        expect(fetcher).toHaveBeenCalledOnce();
        expect(fetcher.mock.calls[0]![0]).toBe(
            `/api/guilds/${sessionRequest.guildId}/playback/${snapshot.sessionId}/queue/source`,
        );
        expect(
            JSON.parse(fetcher.mock.calls[0]![1]!.body as string),
        ).toMatchObject({ previewId, items: youtubeSelection(plan) });
    });
});
