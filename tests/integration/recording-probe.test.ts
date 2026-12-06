import { describe, expect, it, vi } from "vitest";

import { runPlaylistProbe } from "@discordmusic/app/run-playlist-probe.js";

const sourceLink = "https://www.youtube.com/playlist?list=PL0123456789abcdef";
const signal = () => new AbortController().signal;
const metadata = (id: string, artist = "Galibri & Mavik", duration = 136) => ({
    id,
    title: "Федерико Феллини",
    user: { name: artist },
    duration,
    permalink: `/artist/${id}`,
    license: null,
    isrc: null,
    is_available: true,
    is_streamable: true,
    is_stream_gated: false,
    is_delete: false,
    access: { stream: true },
});

function fixture(
    search: (query: string) => Response | Promise<Response>,
    duration: unknown = "PT2M16S",
) {
    return vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(String(input));

        if (url.pathname.endsWith("/playlistItems")) {
            return Response.json({
                items: [
                    {
                        snippet: { position: 0, title: "Федерико Феллини" },
                        contentDetails: { videoId: "NltqAVF03pc" },
                    },
                ],
            });
        }

        if (url.pathname.endsWith("/videos")) {
            expect(url.searchParams.get("part")).toContain("contentDetails");
            expect(url.searchParams.get("fields")).toContain(
                "contentDetails(duration)",
            );

            return Response.json({
                items: [
                    {
                        id: "NltqAVF03pc",
                        snippet: {
                            title: "Федерико Феллини",
                            channelTitle: "Galibri & Mavik - Topic",
                        },
                        status: {
                            privacyStatus: "public",
                            uploadStatus: "processed",
                        },
                        contentDetails: { duration },
                    },
                ],
            });
        }

        expect(url.pathname).toBe("/v1/tracks/search");

        return search(url.searchParams.get("query")!);
    });
}

describe("recording assessment in the playlist probe", () => {
    it("should_try_bounded_fallback_when_title_only_uploader_does_not_match_artist_hint", async () => {
        //given
        const queries: string[] = [];
        const fetcher = fixture((query) => {
            queries.push(query);

            return Response.json({
                data: [
                    query.startsWith("Galibri")
                        ? metadata("VladUpload", "Vlad")
                        : metadata("sameRecording"),
                ],
            });
        });

        //when
        const result = await runPlaylistProbe(
            { YOUTUBE_API_KEY: "test-key" },
            [sourceLink],
            signal(),
            fetcher,
        );

        //then
        expect(queries).toEqual([
            "Galibri & Mavik Федерико Феллини",
            "Федерико Феллини",
        ]);
        expect(result).toMatchObject({ schema: 2, audioVerified: false });
        expect(result.items[0]).toMatchObject({
            durationSeconds: 136,
            artistHint: "Galibri & Mavik",
            candidateCount: 2,
            candidatesTruncated: false,
        });
        expect(result.items[0]?.candidates[0]).toMatchObject({
            id: "sameRecording",
            reviewRequired: true,
            assessment: { status: "metadata_aligned" },
        });
        expect(result.items[0]?.candidates[1]).toMatchObject({
            id: "VladUpload",
            assessment: {
                status: "metadata_mismatch",
                reasons: ["artist_differs"],
            },
        });
        expect(fetcher).toHaveBeenCalledTimes(4);
    });

    it("should_stop_queries_when_primary_metadata_aligns_and_api_stream_flags_are_open", async () => {
        //given
        const fetcher = fixture(() =>
            Response.json({ data: [metadata("sameRecording")] }),
        );

        //when
        const result = await runPlaylistProbe(
            { YOUTUBE_API_KEY: "test-key" },
            [sourceLink],
            signal(),
            fetcher,
        );

        //then
        expect(result.items[0]?.searches).toHaveLength(1);
        expect(fetcher).toHaveBeenCalledTimes(3);
        expect(result.items[0]?.candidates[0]?.reviewRequired).toBe(true);
    });

    it("should_continue_fallback_when_metadata_aligns_but_stream_access_is_closed", async () => {
        //given
        const fetcher = fixture((query) =>
            Response.json({
                data: [
                    {
                        ...metadata(
                            query.startsWith("Galibri") ? "closed" : "open",
                        ),
                        is_streamable: !query.startsWith("Galibri"),
                    },
                ],
            }),
        );

        //when
        const result = await runPlaylistProbe(
            { YOUTUBE_API_KEY: "test-key" },
            [sourceLink],
            signal(),
            fetcher,
        );

        //then
        expect(result.items[0]?.searches).toHaveLength(2);
        expect(result.items[0]?.candidates[0]).toMatchObject({
            id: "open",
            apiStreamable: true,
            reviewRequired: true,
        });
    });

    it("should_preserve_partial_candidates_and_error_when_fallback_fails", async () => {
        //given
        const fetcher = fixture((query) =>
            query.startsWith("Galibri")
                ? Response.json({ data: [metadata("VladUpload", "Vlad")] })
                : new Response("private upstream body", { status: 503 }),
        );

        //when
        const result = await runPlaylistProbe(
            { YOUTUBE_API_KEY: "test-key" },
            [sourceLink],
            signal(),
            fetcher,
        );

        //then
        expect(result.items[0]).toMatchObject({
            status: "source_error",
            reason: "AUDIUS_HTTP_503",
            candidateCount: 1,
        });
        expect(result.items[0]?.candidates[0]?.id).toBe("VladUpload");
        expect(
            result.items[0]?.searches.map((search) => search.status),
        ).toEqual(["ok", "error"]);
        expect(JSON.stringify(result)).not.toContain("private upstream body");
    });

    it("should_avoid_followup_queries_when_primary_request_is_rate_limited", async () => {
        //given
        const fetcher = fixture(() => new Response("", { status: 429 }));

        //when
        const result = await runPlaylistProbe(
            { YOUTUBE_API_KEY: "test-key" },
            [sourceLink],
            signal(),
            fetcher,
        );

        //then
        expect(result.items[0]).toMatchObject({
            status: "source_error",
            reason: "AUDIUS_HTTP_429",
            candidateCount: 0,
        });
        expect(fetcher).toHaveBeenCalledTimes(3);
    });

    it("should_deduplicate_ids_across_queries_when_both_return_the_same_upload", async () => {
        //given
        const fetcher = fixture(() =>
            Response.json({ data: [metadata("sameId", "Vlad")] }),
        );

        //when
        const result = await runPlaylistProbe(
            { YOUTUBE_API_KEY: "test-key" },
            [sourceLink],
            signal(),
            fetcher,
        );

        //then
        expect(result.items[0]).toMatchObject({
            candidateCount: 1,
            candidatesTruncated: false,
        });
        expect(result.items[0]?.searches).toHaveLength(2);
        expect(result.items[0]?.candidates).toHaveLength(1);
    });

    it("should_report_candidate_truncation_when_two_queries_return_ten_unique_uploads", async () => {
        //given
        const fetcher = fixture((query) =>
            Response.json({
                data: Array.from({ length: 5 }, (_, index) =>
                    metadata(
                        `${query.startsWith("Galibri") ? "first" : "second"}${index}`,
                        "Vlad",
                    ),
                ),
            }),
        );

        //when
        const result = await runPlaylistProbe(
            { YOUTUBE_API_KEY: "test-key" },
            [sourceLink],
            signal(),
            fetcher,
        );

        //then
        expect(result.items[0]).toMatchObject({
            candidateCount: 10,
            candidatesTruncated: true,
        });
        expect(result.items[0]?.candidates).toHaveLength(5);
    });

    it("should_keep_comparison_incomplete_when_youtube_duration_is_unknown", async () => {
        //given
        const fetcher = fixture(
            () => Response.json({ data: [metadata("sameRecording")] }),
            "PT0S",
        );

        //when
        const result = await runPlaylistProbe(
            { YOUTUBE_API_KEY: "test-key" },
            [sourceLink],
            signal(),
            fetcher,
        );

        //then
        expect(result.items[0]?.durationSeconds).toBeNull();
        expect(result.items[0]?.candidates[0]?.assessment).toMatchObject({
            status: "needs_review",
            reasons: ["duration_unknown"],
        });
        expect(result.audioVerified).toBe(false);
    });
});
