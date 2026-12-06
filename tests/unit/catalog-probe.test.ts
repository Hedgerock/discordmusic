import { describe, expect, it, vi } from "vitest";

import { searchAudiusCandidates } from "@discordmusic/adapters/catalog/audius-candidates.js";
import { probeJson } from "@discordmusic/adapters/catalog/probe-http.js";
import { youtubePlaylistId } from "@discordmusic/adapters/catalog/youtube-playlist.js";

const list = "PL0123456789abcdef";
const signal = () => new AbortController().signal;
const json = (value: unknown) => Response.json(value);

describe("playlist link admission", () => {
    it.each([
        "https://www.youtube.com/watch?v=lrSV2JAAOG8&list=RDlrSV2JAAOG8&start_radio=1",
        "https://www.youtube.com/playlist?list=RDlrSV2JAAOG8",
    ])("should_report_unsupported_radio_when_url_is_%s", (url) => {
        //given
        //when
        const read = () => youtubePlaylistId(url);

        //then
        expect(read).toThrow("YOUTUBE_RADIO_NOT_SUPPORTED");
    });

    it.each([
        `https://www.youtube.com/playlist?list=${list}`,
        `https://music.youtube.com/playlist?list=${list}&si=ignored`,
        `https://m.youtube.com/watch?v=abcdefghijk&list=${list}`,
        `https://youtu.be/abcdefghijk?list=${list}`,
    ])("should_extract_only_the_list_id_when_url_is_%s", (url) => {
        //given
        //when
        const result = youtubePlaylistId(url);

        //then
        expect(result).toBe(list);
    });

    it.each([
        "not a URL",
        `http://youtube.com/playlist?list=${list}`,
        `https://youtube.com.evil.test/playlist?list=${list}`,
        `https://youtube.com@evil.test/playlist?list=${list}`,
        `https://name:secret@youtube.com/playlist?list=${list}`,
        `https://127.0.0.1/playlist?list=${list}`,
        `https://youtube.com:8443/playlist?list=${list}`,
        `https://youtube.com/embed/abcdefghijk?list=${list}`,
        `https://youtube.com/playlist?list=${list}&list=${list}`,
        "https://youtube.com/watch?v=abcdefghijk",
        "https://youtube.com/playlist?list=short",
        "https://open.spotify.com/playlist/1234567890123456789012",
    ])("should_reject_the_link_before_network_when_url_is_%s", (url) => {
        //given
        //when
        const read = () => youtubePlaylistId(url);

        //then
        expect(read).toThrow("INVALID_PLAYLIST_URL");
    });
});

describe("bounded catalog HTTP", () => {
    it("should_hide_credentials_and_body_when_provider_returns_an_error", async () => {
        //given
        const fetcher = vi
            .fn<typeof fetch>()
            .mockResolvedValue(new Response("secret-body", { status: 403 }));
        const url = new URL("https://www.googleapis.com/test?key=secret-key");

        //when
        const result = probeJson(url, "YOUTUBE", signal(), fetcher);

        //then
        await expect(result).rejects.toMatchObject({
            message: "Playlist probe failed: YOUTUBE_HTTP_403.",
        });
        expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe("error");
    });

    it("should_cancel_body_when_content_type_is_not_json", async () => {
        //given
        const cancel = vi.fn();
        const body = new ReadableStream({ cancel });
        const fetcher = vi
            .fn<typeof fetch>()
            .mockResolvedValue(new Response(body));

        //when
        const result = probeJson(
            new URL("https://api.audius.co/test"),
            "AUDIUS",
            signal(),
            fetcher,
        );

        //then
        await expect(result).rejects.toThrow("INVALID_RESPONSE");
        expect(cancel).toHaveBeenCalledOnce();
    });

    it("should_cancel_stream_when_actual_body_exceeds_the_byte_limit", async () => {
        //given
        const cancel = vi.fn();
        const body = new ReadableStream({
            start(controller) {
                controller.enqueue(new Uint8Array(1_048_577));
            },
            cancel,
        });
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(body, {
                headers: {
                    "content-type": "application/json",
                    "content-length": "1",
                },
            }),
        );

        //when
        const result = probeJson(
            new URL("https://api.audius.co/test"),
            "AUDIUS",
            signal(),
            fetcher,
        );

        //then
        await expect(result).rejects.toThrow("RESPONSE_TOO_LARGE");
        expect(cancel).toHaveBeenCalledOnce();
    });

    it("should_avoid_network_when_operation_is_already_cancelled", async () => {
        //given
        const controller = new AbortController();
        const fetcher = vi.fn<typeof fetch>();

        controller.abort(new Error("private abort cause"));

        //when
        const result = probeJson(
            new URL("https://api.audius.co/test"),
            "AUDIUS",
            controller.signal,
            fetcher,
        );

        //then
        await expect(result).rejects.toThrow("CANCELLED");
        expect(fetcher).not.toHaveBeenCalled();
    });
});

describe("Audius candidates are evidence for review", () => {
    it("should_require_review_when_api_reports_a_streamable_track", async () => {
        //given
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            json({
                data: [
                    {
                        id: "B0aN9",
                        title: "Secret of the Forest",
                        user: { name: "Purrple Cat" },
                        duration: 190,
                        permalink: "/purrplecatmusic/secret-of-the-forest",
                        license: "Attribution CC BY",
                        isrc: null,
                        is_available: true,
                        is_streamable: true,
                        is_stream_gated: false,
                        is_delete: false,
                        access: { stream: true },
                    },
                ],
            }),
        );

        //when
        const candidates = await searchAudiusCandidates(
            "Secret of the Forest",
            "private-key",
            signal(),
            fetcher,
        );

        //then
        expect(candidates).toEqual([
            expect.objectContaining({
                id: "B0aN9",
                apiStreamable: true,
                reviewRequired: true,
                isrc: null,
                page: "https://audius.co/purrplecatmusic/secret-of-the-forest",
            }),
        ]);
        expect(String(fetcher.mock.calls[0]?.[0])).not.toContain("private-key");
        expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({
            "x-api-key": "private-key",
        });
        expect(JSON.stringify(candidates)).not.toContain("private-key");
    });

    it("should_mark_access_as_unconfirmed_when_stream_flags_are_missing", async () => {
        //given
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            json({
                data: [
                    {
                        id: "abc",
                        title: "Song",
                        user: { name: "Artist" },
                        duration: 30,
                        permalink: "/artist/song",
                        license: "",
                        isrc: "",
                    },
                ],
            }),
        );

        //when
        const candidates = await searchAudiusCandidates(
            "Song",
            undefined,
            signal(),
            fetcher,
        );

        //then
        expect(candidates[0]).toMatchObject({
            apiStreamable: false,
            reviewRequired: true,
            license: null,
            isrc: null,
        });
    });

    it("should_reject_candidate_page_when_permalink_targets_another_host", async () => {
        //given
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            json({
                data: [
                    {
                        id: "abc",
                        title: "Song",
                        user: { name: "Artist" },
                        duration: 30,
                        permalink: "//evil.test/song",
                    },
                ],
            }),
        );

        //when
        const result = searchAudiusCandidates(
            "Song",
            undefined,
            signal(),
            fetcher,
        );

        //then
        await expect(result).rejects.toThrow("INVALID_RESPONSE");
    });
});
