import { afterEach, describe, expect, it, vi } from "vitest";

import {
    readPlaylistPreview,
    playlistPreviewLimitBytes as serverBytes,
} from "@discordmusic/adapters/catalog/playlist-preview.js";
import {
    playlistPreviewLimit as serverLimit,
    playlistPageSize as serverPage,
} from "@discordmusic/adapters/catalog/youtube-playlist.js";
import {
    parsePlaylistSelection,
    selectionWindowLimit,
} from "@discordmusic/adapters/catalog/playlist-selection.js";
import {
    readPlaylistPreview as browserPreview,
    parsePlaylistPreview,
    playlistPageSize,
    playlistPreviewLimit,
    playlistPreviewLimitBytes,
    samePlaylistPrefix,
} from "@discordmusic/web/api/playlist-preview.js";
import { playlistPlan, playlistUrl } from "../support/playlist-plan.js";
import { BackendMetrics } from "@discordmusic/adapters/diagnostics/backend-metrics.js";
import { YoutubeExtractor } from "@discordmusic/adapters/youtube/source-metadata.js";

const json = (value: unknown) =>
    new Response(JSON.stringify(value), {
        headers: { "Content-Type": "application/json" },
    });
const video = "jE0zl_cQnQY";

function source(
    total: number,
    mutate?: (
        data: {
            items: {
                snippet: { position: number; title: string };
                contentDetails?: { videoId: string };
            }[];
            nextPageToken?: string;
        },
        offset: number,
    ) => void,
) {
    return vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(String(input));

        if (url.pathname.endsWith("/playlistItems")) {
            const offset = Number(
                url.searchParams
                    .get("pageToken")
                    ?.replace("private-page-", "") ?? 0,
            );
            const maximum = Number(url.searchParams.get("maxResults"));
            const end = Math.min(total, offset + maximum);
            const value = {
                items: Array.from({ length: end - offset }, (_, index) => ({
                    snippet: {
                        position: offset + index,
                        title: "Listed title",
                    },
                    contentDetails: { videoId: video },
                })),
                ...(end < total
                    ? { nextPageToken: `private-page-${end}` }
                    : {}),
            };

            mutate?.(value, offset);

            return json(value);
        }

        return json({
            items: [
                {
                    id: video,
                    snippet: {
                        title: "Secret of the Forest",
                        channelTitle: "Purrple Cat - Topic",
                    },
                    status: {
                        privacyStatus: "public",
                        uploadStatus: "processed",
                    },
                    contentDetails: { duration: "PT3M10S" },
                },
            ],
        });
    });
}
const window = (count: number, limit = 50, hasMore = false) => ({
    ...playlistPlan,
    limit,
    hasMore,
    items: Array.from({ length: count }, (_, position) => ({
        position,
        videoId: video,
        title: "Secret of the Forest",
        status: "admitted" as const,
        trackReference: "audius:B0aN9",
    })),
});

afterEach(() => vi.unstubAllGlobals());

describe("bounded YouTube prefix pagination", () => {
    it.each([50, 100, 150])(
        "should_count_both_list_methods_for_%i_items",
        async (limit) => {
            //given
            const metrics = new BackendMetrics();
            const usage = metrics.enableYoutubeUsage();
            const fetcher = source(150);

            //when
            await readPlaylistPreview(
                playlistUrl,
                "secret",
                new AbortController().signal,
                fetcher,
                limit,
                usage,
            );

            //then
            expect(metrics.snapshot().youtubeDataApi).toMatchObject({
                configuredDailyLimit: null,
                estimatedUnits: (2 * limit) / 50,
                requests: {
                    "playlistItems.list": limit / 50,
                    "videos.list": limit / 50,
                },
                outcomes: { received: (2 * limit) / 50 },
                pending: 0,
            });
        },
    );

    it("should_aggregate_concurrent_imports_without_enforcing_the_estimated_limit", async () => {
        //given
        const metrics = new BackendMetrics();
        const usage = metrics.enableYoutubeUsage(1);
        const fetcher = source(150);
        const signal = new AbortController().signal;
        const extractor = new YoutubeExtractor({ executable: "unused" });

        vi.stubGlobal("fetch", fetcher);

        //when
        await Promise.all([
            extractor.preview(
                playlistUrl,
                "playlist",
                signal,
                150,
                "secret",
                usage,
            ),
            readPlaylistPreview(
                playlistUrl,
                "secret",
                signal,
                fetcher,
                50,
                usage,
            ),
        ]);

        //then
        const snapshot = metrics.snapshot().youtubeDataApi;

        expect(snapshot).toMatchObject({
            configuredDailyLimit: 1,
            estimatedUnits: 8,
            pending: 0,
        });
        expect(JSON.stringify(snapshot)).not.toMatch(
            /secret|private-page|googleapis|playlistId|videoId/i,
        );
    });

    it("should_skip_video_lookup_and_charge_only_a_page_without_ids", async () => {
        //given
        const usage = new BackendMetrics().enableYoutubeUsage();
        const fetcher = source(1, (data) => {
            delete data.items[0]!.contentDetails;
        });

        //when
        await readPlaylistPreview(
            playlistUrl,
            "secret",
            new AbortController().signal,
            fetcher,
            50,
            usage,
        );

        //then
        expect(usage.snapshot().requests).toEqual({
            "playlistItems.list": 1,
            "videos.list": 0,
        });
    });
    it("should_preserve_unavailable_position_when_next_page_item_has_no_content_details", async () => {
        //given
        const fetcher = source(51, (data, offset) => {
            if (offset === 50) {
                delete data.items[0]!.contentDetails;
                data.items[0]!.snippet.title = "Private video";
            }
        });

        //when
        const result = await readPlaylistPreview(
            playlistUrl,
            "key",
            new AbortController().signal,
            fetcher,
            100,
        );

        //then
        expect(result.items).toHaveLength(51);
        expect(result.items[50]).toMatchObject({
            position: 50,
            videoId: null,
            status: "unavailable",
            code: "YOUTUBE_VIDEO_UNAVAILABLE",
        });
        expect(result.hasMore).toBe(false);
        expect(fetcher).toHaveBeenCalledTimes(3);
    });
    it.each([50, 100, 150])(
        "should_preserve_repeated_occurrences_and_keep_partial_marker_when_limit_is_%i",
        async (limit) => {
            //given
            const fetcher = source(151);

            //when
            const result = await readPlaylistPreview(
                playlistUrl,
                "private-key",
                new AbortController().signal,
                fetcher,
                limit,
            );

            //then
            expect(result).toMatchObject({ schema: 2, limit, hasMore: true });
            expect(result.items).toHaveLength(limit);
            expect(
                result.items.every(
                    (item, index) =>
                        item.position === index && item.status === "admitted",
                ),
            ).toBe(true);
            expect(fetcher).toHaveBeenCalledTimes((limit / 50) * 2);
            expect(
                fetcher.mock.calls
                    .filter(([url]) => String(url).includes("playlistItems"))
                    .every(
                        ([url]) =>
                            new URL(String(url)).searchParams.get(
                                "maxResults",
                            ) === "50",
                    ),
            ).toBe(true);
            expect(JSON.stringify(result)).not.toMatch(
                /private-key|private-page/,
            );
        },
    );
    it("should_stop_before_page_budget_when_real_playlist_ends_on_second_page", async () => {
        //given
        const fetcher = source(51);

        //when
        const result = await readPlaylistPreview(
            playlistUrl,
            "key",
            new AbortController().signal,
            fetcher,
            150,
        );

        //then
        expect(result.items).toHaveLength(51);
        expect(result.hasMore).toBe(false);
        expect(fetcher).toHaveBeenCalledTimes(4);
    });
    it.each([
        "repeat-token",
        "overlap",
        "gap",
        "reverse",
        "empty-continuation",
    ])("should_reject_whole_prefix_when_second_page_has_%s", async (kind) => {
        //given
        const fetcher = source(151, (data, offset) => {
            if (offset === 50) {
                if (kind === "repeat-token") {
                    data.nextPageToken = "private-page-50";
                } else if (kind === "empty-continuation") {
                    data.items = [];
                } else if (kind === "reverse") {
                    data.items.reverse();
                } else {
                    data.items[0]!.snippet.position =
                        kind === "overlap" ? 49 : 51;
                }
            }
        });

        //when / then
        await expect(
            readPlaylistPreview(
                playlistUrl,
                "key",
                new AbortController().signal,
                fetcher,
                150,
            ),
        ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
        expect(fetcher.mock.calls.length).toBeLessThanOrEqual(4);
    });
    it.each([0, 5, 49, 51, 151, Infinity])(
        "should_not_request_provider_when_window_limit_is_%s",
        async (limit) => {
            //given
            const fetcher = source(151);

            //when / then
            await expect(
                readPlaylistPreview(
                    playlistUrl,
                    "key",
                    new AbortController().signal,
                    fetcher,
                    limit,
                ),
            ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
            expect(fetcher).not.toHaveBeenCalled();
        },
    );
    it("should_not_request_later_pages_when_parent_is_cancelled_during_second_page", async () => {
        //given
        const controller = new AbortController();
        const fetcher = source(151, (_data, offset) => {
            if (offset === 50) {
                controller.abort();
            }
        });

        //when / then
        await expect(
            readPlaylistPreview(
                playlistUrl,
                "key",
                controller.signal,
                fetcher,
                150,
            ),
        ).rejects.toMatchObject({ code: "CANCELLED" });
        expect(fetcher).toHaveBeenCalledTimes(3);
    });
    it("should_choose_minimum_bounded_window_and_admit_150_positions_when_selection_spans_pages", () => {
        //given
        const items = window(150, 150).items.map(({ position, videoId }) => ({
            position,
            videoId,
        }));

        //when / then
        expect(parsePlaylistSelection(items)).toHaveLength(150);
        expect(selectionWindowLimit([items[0]!])).toBe(50);
        expect(selectionWindowLimit([items[49]!])).toBe(50);
        expect(selectionWindowLimit([items[50]!])).toBe(100);
        expect(selectionWindowLimit([items[149]!])).toBe(150);
        expect(() =>
            parsePlaylistSelection([
                ...items,
                { position: 150, videoId: video },
            ]),
        ).toThrow("INVALID_REQUEST");
        expect(() =>
            parsePlaylistSelection([{ position: 150, videoId: video }]),
        ).toThrow("INVALID_REQUEST");
    });
});

describe("browser playlist prefix validation and byte bounds", () => {
    it("should_share_page_item_and_byte_bounds_when_server_and_browser_are_built", () => {
        //given / when / then
        expect([
            playlistPageSize,
            playlistPreviewLimit,
            playlistPreviewLimitBytes,
        ]).toEqual([serverPage, serverLimit, serverBytes]);
    });
    it.each(["unicode", "escaped"])(
        "should_accept_150_titles_within_budget_when_full_window_uses_%s",
        async (kind) => {
            //given
            const plan = {
                ...window(150, 150, true),
                items: window(150, 150).items.map((item) => ({
                    ...item,
                    title: (kind === "unicode"
                        ? "界"
                        : String.fromCharCode(0)
                    ).repeat(512),
                })),
            };
            const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json(plan));

            vi.stubGlobal("fetch", fetcher);

            //when
            const result = await browserPreview(
                "123",
                playlistUrl,
                "csrf",
                new AbortController().signal,
                150,
            );

            //then
            expect(result.items).toHaveLength(150);
            expect(
                new TextEncoder().encode(JSON.stringify(plan)).byteLength,
            ).toBeLessThan(playlistPreviewLimitBytes);
            expect(
                JSON.parse(fetcher.mock.calls[0]![1]!.body as string),
            ).toEqual({
                url: playlistUrl,
                limit: 150,
            });
        },
    );
    it.each(["duplicate", "reverse", "gap", "overflow", "legacy"])(
        "should_reject_browser_window_when_it_has_%s",
        (kind) => {
            //given
            const plan = window(50);

            if (kind === "duplicate") {
                plan.items[1] = { ...plan.items[0]! };
            } else if (kind === "reverse") {
                plan.items.reverse();
            } else if (kind === "gap") {
                plan.items[49]!.position = 50;
            } else if (kind === "overflow") {
                plan.items.push({ ...plan.items[0]!, position: 50 });
            }

            //when / then
            expect(() =>
                parsePlaylistPreview(
                    kind === "legacy" ? { ...plan, schema: 1 } : plan,
                ),
            ).toThrow();
        },
    );
    it("should_preserve_prefix_identity_only_when_loaded_occurrences_are_unchanged", () => {
        //given
        const first = parsePlaylistPreview(window(50, 50, true));
        const next = parsePlaylistPreview(window(100, 100, true));
        const changed = window(100, 100);

        changed.items[0]!.title = "Changed";

        //when / then
        expect(samePlaylistPrefix(first, next)).toBe(true);
        expect(samePlaylistPrefix(first, parsePlaylistPreview(changed))).toBe(
            false,
        );
        expect(
            samePlaylistPrefix(first, parsePlaylistPreview(window(20))),
        ).toBe(false);
    });
    it("should_cancel_oversized_body_when_browser_response_exceeds_budget", async () => {
        //given
        const cancel = vi.fn();
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(
                    new Uint8Array(playlistPreviewLimitBytes + 1),
                );
            },
            cancel,
        });

        vi.stubGlobal(
            "fetch",
            vi.fn<typeof fetch>().mockResolvedValue(new Response(body)),
        );

        //when / then
        await expect(
            browserPreview(
                "123",
                playlistUrl,
                "csrf",
                new AbortController().signal,
            ),
        ).rejects.toMatchObject({ code: "PLAYLIST_RESPONSE_TOO_LARGE" });
        expect(cancel).toHaveBeenCalledOnce();
    });
    it("should_release_pending_body_when_parent_is_cancelled", async () => {
        //given
        const cancel = vi.fn();
        const body = new ReadableStream<Uint8Array>({ cancel });
        const controller = new AbortController();

        vi.stubGlobal(
            "fetch",
            vi.fn<typeof fetch>().mockResolvedValue(new Response(body)),
        );
        const pending = browserPreview(
            "123",
            playlistUrl,
            "csrf",
            controller.signal,
        );

        //when
        await Promise.resolve();
        controller.abort();

        //then
        await expect(pending).rejects.toBeDefined();
        expect(cancel).toHaveBeenCalledOnce();
    });
});
