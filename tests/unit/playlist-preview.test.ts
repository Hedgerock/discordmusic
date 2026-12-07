import { afterEach, describe, expect, it, vi } from "vitest";

import { readPlaylistPreview } from "@discordmusic/adapters/catalog/playlist-preview.js";
import {
    readPlaylistPreview as browserPreview,
    parsePlaylistPreview,
} from "@discordmusic/web/lib/playlist-preview.js";

const url = "https://www.youtube.com/playlist?list=PLKoUDBO0HxQM";
const response = (body: unknown) =>
    new Response(JSON.stringify(body), {
        headers: { "Content-Type": "application/json" },
    });
const preview = {
    schema: 2,
    provider: "youtube",
    playlistId: "PLKoUDBO0HxQM",
    limit: 50,
    hasMore: false,
    items: [
        {
            position: 0,
            videoId: "jE0zl_cQnQY",
            title: "Secret of the Forest",
            status: "admitted",
            trackReference: "audius:B0aN9",
        },
    ],
};

afterEach(() => vi.unstubAllGlobals());

describe("bounded playlist web preview", () => {
    it("should_preserve_order_repeats_and_incomplete_marker_when_metadata_contains_more_items", async () => {
        //given
        const ids = ["jE0zl_cQnQY", "unknown0001", "jE0zl_cQnQY"];
        const fetcher = vi
            .fn<typeof fetch>()
            .mockResolvedValueOnce(
                response({
                    nextPageToken: "private-next-page",
                    items: ids.map((videoId, position) => ({
                        snippet: { position, title: "Listed video" },
                        contentDetails: { videoId },
                    })),
                }),
            )
            .mockResolvedValueOnce(
                response({
                    items: [
                        {
                            id: ids[0],
                            snippet: {
                                title: "Secret of the Forest",
                                channelTitle: "Purrple Cat - Topic",
                            },
                            status: {
                                privacyStatus: "public",
                                uploadStatus: "processed",
                            },
                            contentDetails: { duration: "PT3M11S" },
                        },
                        {
                            id: ids[1],
                            snippet: {
                                title: "Another song",
                                channelTitle: "Artist",
                            },
                            status: {
                                privacyStatus: "public",
                                uploadStatus: "processed",
                            },
                            contentDetails: { duration: "PT3M" },
                        },
                    ],
                }),
            );

        //when
        const result = await readPlaylistPreview(
            url,
            "private-api-key",
            new AbortController().signal,
            fetcher,
        );

        //then
        expect(result).toMatchObject({ limit: 50, hasMore: true });
        expect(
            result.items.map((item) => [item.position, item.status]),
        ).toEqual([
            [0, "admitted"],
            [1, "unavailable"],
            [2, "admitted"],
        ]);
        expect(result.items[1]).toMatchObject({ code: "UNMAPPED_VIDEO" });
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(
            fetcher.mock.calls.every(
                ([input]) =>
                    new URL(String(input)).hostname === "www.googleapis.com",
            ),
        ).toBe(true);
        expect(JSON.stringify(result)).not.toMatch(
            /private-api-key|private-next-page/,
        );
    });

    it.each([
        [
            "https://example.com/playlist?list=PLKoUDBO0HxQM",
            "INVALID_PLAYLIST_URL",
        ],
        [
            "https://www.youtube.com/watch?v=jE0zl_cQnQY&list=RDjE0zl_cQnQY",
            "YOUTUBE_RADIO_NOT_SUPPORTED",
        ],
    ])("should_reject_before_network_when_url_is_%s", async (value, code) => {
        //given
        const fetcher = vi.fn<typeof fetch>();

        //when
        const pending = readPlaylistPreview(
            value!,
            "private-api-key",
            new AbortController().signal,
            fetcher,
        );

        //then
        await expect(pending).rejects.toMatchObject({ code });
        expect(fetcher).not.toHaveBeenCalled();
    });

    it("should_return_empty_preview_when_playlist_is_empty", async () => {
        //given
        const fetcher = vi
            .fn<typeof fetch>()
            .mockResolvedValue(response({ items: [] }));

        //when
        const result = await readPlaylistPreview(
            url,
            "private-api-key",
            new AbortController().signal,
            fetcher,
        );

        //then
        expect(result.items).toEqual([]);
        expect(result.hasMore).toBe(false);
        expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it("should_avoid_network_when_parent_is_already_cancelled", async () => {
        //given
        const fetcher = vi.fn<typeof fetch>();
        const controller = new AbortController();

        controller.abort();

        //when
        const pending = readPlaylistPreview(
            url,
            "private-api-key",
            controller.signal,
            fetcher,
        );

        //then
        await expect(pending).rejects.toMatchObject({ code: "CANCELLED" });
        expect(fetcher).not.toHaveBeenCalled();
    });

    it.each([
        null,
        { ...preview, provider: "spotify" },
        { ...preview, schema: 1 },
        { ...preview, items: Array(6).fill(preview.items[0]) },
        {
            ...preview,
            items: [{ ...preview.items[0], title: "x".repeat(513) }],
        },
        {
            ...preview,
            items: [
                { ...preview.items[0], status: "unavailable", code: "UNKNOWN" },
            ],
        },
        { ...preview, items: [{ ...preview.items[0], position: -1 }] },
    ])(
        "should_reject_untrusted_browser_payload_when_shape_is_invalid_%#",
        (value) => {
            //given
            const input = value;

            //when
            const parse = () => parsePlaylistPreview(input);

            //then
            expect(parse).toThrow();
        },
    );

    it("should_send_csrf_and_preserve_preview_when_browser_requests_metadata", async () => {
        //given
        const fetcher = vi
            .fn<typeof fetch>()
            .mockResolvedValue(response(preview));

        vi.stubGlobal("fetch", fetcher);

        //when
        const result = await browserPreview(
            "123",
            url,
            "csrf-private",
            new AbortController().signal,
        );

        //then
        expect(result).toEqual(preview);
        expect(fetcher).toHaveBeenCalledWith(
            "/api/guilds/123/playback/playlist-preview",
            expect.objectContaining({
                method: "POST",
                credentials: "same-origin",
                redirect: "error",
                cache: "no-store",
                body: JSON.stringify({ url, limit: 50 }),
                headers: {
                    "Content-Type": "application/json",
                    "X-CSRF-Token": "csrf-private",
                },
            }),
        );
    });

    it("should_report_auth_required_when_preview_session_expired", async () => {
        //given
        vi.stubGlobal(
            "fetch",
            vi
                .fn<typeof fetch>()
                .mockResolvedValue(
                    new Response(
                        JSON.stringify({ error: { code: "AUTH_REQUIRED" } }),
                        { status: 401 },
                    ),
                ),
        );

        //when
        const pending = browserPreview(
            "123",
            url,
            "csrf-private",
            new AbortController().signal,
        );

        //then
        await expect(pending).rejects.toMatchObject({
            status: 401,
            code: "AUTH_REQUIRED",
        });
    });
});
