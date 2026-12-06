import { afterEach, describe, expect, it, vi } from "vitest";

import {
    AudiusSource,
    validateAudioUrl,
    validateTrack,
} from "@discordmusic/adapters/audius/audius-source.js";
import { approvedTrack } from "@discordmusic/adapters/audius/approved-track.js";
import { musicLimits } from "@discordmusic/adapters/music/pilot-control.js";
import {
    approvedMetadata,
    testMediaUrl,
} from "../support/approved-audius-metadata.js";

const signal = () => new AbortController().signal;
const track = () => validateTrack(approvedMetadata().data);

describe("Audius source admission and transport", () => {
    it.each([false, true])(
        "should_preserve_every_byte_when_first_byte_observer_throws_is_%s",
        async (throws) => {
            //given
            const observer = vi.fn(() => {
                if (throws) {
                    throw new Error("observer failed");
                }
            });
            const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
                new Response(
                    new ReadableStream({
                        start(controller) {
                            controller.enqueue(new Uint8Array());
                            controller.enqueue(Buffer.from("first"));
                            controller.enqueue(Buffer.from("second"));
                            controller.close();
                        },
                    }),
                    { headers: { "content-type": "audio/mpeg" } },
                ),
            );
            //when
            const audio = await new AudiusSource(undefined, fetcher).open(
                track(),
                signal(),
                observer,
            );
            const chunks: Buffer[] = [];

            for await (const chunk of audio) {
                chunks.push(chunk as Buffer);
            }

            //then
            expect(Buffer.concat(chunks).toString()).toBe("firstsecond");
            expect(observer).toHaveBeenCalledOnce();
        },
    );
    it("should_select_approved_mirror_when_primary_node_is_outside_allowlist", () => {
        //given
        const data = {
            ...approvedMetadata().data,
            stream: {
                url: "https://unknown.test/track",
                mirrors: [testMediaUrl],
            },
        };
        //when
        const resolved = validateTrack(data);

        //then
        expect(resolved.mediaUrl.href).toBe(testMediaUrl);
    });

    it("should_apply_signed_cid_path_to_approved_mirror_origin_when_api_lists_origins", () => {
        //given
        const primary = testMediaUrl.replace(
            "cn0.mainnet.audiusindex.org",
            "unknown.test",
        );
        const data = {
            ...approvedMetadata().data,
            stream: {
                url: primary,
                mirrors: ["https://cn0.mainnet.audiusindex.org"],
            },
        };
        //when
        const resolved = validateTrack(data);

        //then
        expect(resolved.mediaUrl.href).toBe(testMediaUrl);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("should_resolve_and_stream_when_approved_metadata_and_mp3_are_available", async () => {
        //given
        const fetcher = vi
            .fn<typeof fetch>()
            .mockResolvedValueOnce(Response.json(approvedMetadata()))
            .mockResolvedValueOnce(
                new Response(Buffer.from("mp3-bytes"), {
                    headers: { "content-type": "audio/mpeg" },
                }),
            );
        const source = new AudiusSource("private-api-key", fetcher);
        //when
        const resolved = await source.resolve(approvedTrack.id, signal());
        const audio = await source.open(resolved, signal());
        const chunks: Buffer[] = [];

        for await (const chunk of audio) {
            chunks.push(chunk as Buffer);
        }

        //then
        expect(Buffer.concat(chunks).toString()).toBe("mp3-bytes");
        expect(resolved.duration).toBe(190);
        expect(fetcher.mock.calls[0]?.[1]?.headers).toEqual({
            Accept: "application/json",
            "x-api-key": "private-api-key",
        });
        expect(fetcher.mock.calls[1]?.[1]?.headers).toEqual({
            Accept: "audio/mpeg",
        });
        expect(
            fetcher.mock.calls.every(
                ([, options]) => options?.redirect === "manual",
            ),
        ).toBe(true);
        expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it.each([
        ["id", "another"],
        ["title", "@everyone"],
        ["track_cid", "changed"],
        ["duration", 301],
        ["duration", 0],
        ["license", null],
        ["is_available", false],
        ["is_streamable", false],
        ["is_delete", true],
        ["is_unlisted", true],
        ["is_stream_gated", true],
        ["is_scheduled_release", true],
        ["allowed_api_keys", ["another-app"]],
        ["access_authorities", ["wallet"]],
        ["stream_conditions", { purchase: true }],
        ["is_streamable", undefined],
        ["permalink", "/another/track"],
    ])(
        "should_reject_track_when_%s_has_unapproved_value_%s",
        (field, value) => {
            //given
            const data = {
                ...approvedMetadata().data,
                [field as string]: value,
            };

            //when & then
            expect(() => validateTrack(data)).toThrow();
        },
    );

    it("should_reject_track_when_stream_access_is_denied_despite_download_access", () => {
        //given
        const data = {
            ...approvedMetadata().data,
            access: { stream: false, download: true },
        };

        //when & then
        expect(() => validateTrack(data)).toThrow("track access");
    });

    it("should_reject_track_when_creator_identity_changes", () => {
        //given
        const data = {
            ...approvedMetadata().data,
            user: {
                id: "another",
                handle: "purrplecatmusic",
                name: "Purrple Cat",
            },
        };

        //when & then
        expect(() => validateTrack(data)).toThrow();
    });

    it.each([
        "http://cn0.mainnet.audiusindex.org/a",
        "https://127.0.0.1/a",
        "https://localhost/a",
        "https://cn0.mainnet.audiusindex.org.evil.test/a",
        "file:///tmp/song.mp3",
        testMediaUrl.replace("https://", "https://user:password@"),
        testMediaUrl.replace("/tracks/cidstream/", "/other/"),
        testMediaUrl.replace(".org/", ".org:8443/"),
        testMediaUrl + "#fragment",
    ])(
        "should_reject_url_when_it_is_outside_approved_media_policy_%s",
        (url) => {
            //given
            const value = url;

            //when & then
            expect(() => validateAudioUrl(value)).toThrow();
        },
    );

    it.each([401, 403, 404, 429, 500, 503])(
        "should_fail_without_retry_when_metadata_returns_%s",
        async (status) => {
            //given
            const fetcher = vi
                .fn<typeof fetch>()
                .mockResolvedValue(
                    new Response("private upstream body", { status }),
                );

            //when & then
            await expect(
                new AudiusSource(undefined, fetcher).resolve(
                    approvedTrack.id,
                    signal(),
                ),
            ).rejects.toThrow(`HTTP ${status}`);
            expect(fetcher).toHaveBeenCalledOnce();
        },
    );

    it("should_avoid_http_when_track_id_is_unapproved", async () => {
        //given
        const fetcher = vi.fn<typeof fetch>();

        //when & then
        await expect(
            new AudiusSource(undefined, fetcher).resolve(
                "https://example.org",
                signal(),
            ),
        ).rejects.toThrow("ID approval");
        expect(fetcher).not.toHaveBeenCalled();
    });

    it.each(["text/html", "application/jsonp"])(
        "should_reject_metadata_when_mime_is_%s",
        async (mime) => {
            //given
            const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
                new Response(JSON.stringify(approvedMetadata()), {
                    headers: { "content-type": mime },
                }),
            );

            //when & then
            await expect(
                new AudiusSource(undefined, fetcher).resolve(
                    approvedTrack.id,
                    signal(),
                ),
            ).rejects.toThrow("JSON response");
        },
    );

    it("should_bound_metadata_size_when_response_is_too_large", async () => {
        //given
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            new Response("x".repeat(musicLimits.jsonBytes + 1), {
                headers: { "content-type": "application/json" },
            }),
        );

        //when & then
        await expect(
            new AudiusSource(undefined, fetcher).resolve(
                approvedTrack.id,
                signal(),
            ),
        ).rejects.toThrow("JSON size");
    });

    it("should_reject_metadata_when_json_is_malformed", async () => {
        //given
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            new Response("{", {
                headers: { "content-type": "application/json" },
            }),
        );

        //when & then
        await expect(
            new AudiusSource(undefined, fetcher).resolve(
                approvedTrack.id,
                signal(),
            ),
        ).rejects.toThrow();
    });

    it("should_bound_wait_when_metadata_never_arrives", async () => {
        //given
        vi.useFakeTimers();
        const fetcher = vi
            .fn<typeof fetch>()
            .mockReturnValue(new Promise(() => {}));
        const result = new AudiusSource(undefined, fetcher).resolve(
            approvedTrack.id,
            signal(),
        );
        const rejection = expect(result).rejects.toThrow("timeout");

        //when
        await vi.advanceTimersByTimeAsync(musicLimits.metadata);
        //then
        await rejection;
        expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("should_follow_approved_redirect_without_credentials_when_audio_moves_between_nodes", async () => {
        //given
        const redirected = testMediaUrl.replace(
            "cn0.mainnet.audiusindex.org",
            "creatornode.audius.co",
        );
        const fetcher = vi
            .fn<typeof fetch>()
            .mockResolvedValueOnce(
                new Response(null, {
                    status: 302,
                    headers: { location: redirected },
                }),
            )
            .mockResolvedValueOnce(
                new Response("audio", {
                    headers: { "content-type": "audio/mpeg" },
                }),
            );
        //when
        const audio = await new AudiusSource("secret", fetcher).open(
            track(),
            signal(),
        );

        for await (const chunk of audio) {
            expect(chunk.length).toBeGreaterThan(0);
        }

        //then
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(fetcher.mock.calls[1]?.[1]?.headers).toEqual({
            Accept: "audio/mpeg",
        });
    });

    it("should_reject_redirect_when_target_is_private_or_unapproved", async () => {
        //given
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(null, {
                status: 302,
                headers: { location: "https://127.0.0.1/admin" },
            }),
        );

        //when & then
        await expect(
            new AudiusSource(undefined, fetcher).open(track(), signal()),
        ).rejects.toThrow("URL policy");
        expect(fetcher).toHaveBeenCalledOnce();
    });

    it("should_bound_redirect_count_when_nodes_form_loop", async () => {
        //given
        const fetcher = vi.fn<typeof fetch>().mockImplementation(
            async () =>
                new Response(null, {
                    status: 302,
                    headers: { location: testMediaUrl },
                }),
        );

        //when & then
        await expect(
            new AudiusSource(undefined, fetcher).open(track(), signal()),
        ).rejects.toThrow("redirect limit");
        expect(fetcher).toHaveBeenCalledTimes(4);
    });

    it.each([
        { status: 503, headers: { "content-type": "audio/mpeg" } },
        { status: 200, headers: { "content-type": "text/html" } },
        {
            status: 200,
            headers: {
                "content-type": "audio/mpeg",
                "content-length": String(musicLimits.audioBytes + 1),
            },
        },
    ])("should_reject_audio_when_headers_are_invalid_%j", async (options) => {
        //given
        const fetcher = vi
            .fn<typeof fetch>()
            .mockResolvedValue(new Response("bytes", options));

        //when & then
        await expect(
            new AudiusSource(undefined, fetcher).open(track(), signal()),
        ).rejects.toThrow();
        expect(fetcher).toHaveBeenCalledOnce();
    });

    it("should_bound_stream_size_when_body_exceeds_declared_limit", async () => {
        //given
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(new Uint8Array(musicLimits.audioBytes + 1), {
                headers: { "content-type": "audio/mpeg" },
            }),
        );
        const source = await new AudiusSource(undefined, fetcher).open(
            track(),
            signal(),
        );
        //when
        const consume = (async () => {
            for await (const chunk of source) {
                void chunk;
            }
        })();

        //then
        await expect(consume).rejects.toThrow("audio size");
        expect(source.destroyed).toBe(true);
    });

    it("should_cancel_pending_reader_when_source_is_destroyed", async () => {
        //given
        const cancel = vi.fn();
        const body = new ReadableStream<Uint8Array>({
            pull: () => new Promise(() => {}),
            cancel,
        });
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(body, {
                headers: { "content-type": "audio/mpeg" },
            }),
        );
        const source = await new AudiusSource(undefined, fetcher).open(
            track(),
            signal(),
        );

        source.on("error", () => {});
        source.resume();
        //when
        source.destroy();
        //then
        await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
        expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    });

    it("should_release_late_response_when_audio_headers_time_out", async () => {
        //given
        vi.useFakeTimers();
        let deliver: (response: Response) => void = () => {};
        const fetcher = vi.fn<typeof fetch>().mockReturnValue(
            new Promise((resolve) => {
                deliver = resolve;
            }),
        );
        const result = new AudiusSource(undefined, fetcher).open(
            track(),
            signal(),
        );
        const rejection = expect(result).rejects.toThrow("timeout");

        //when
        await vi.advanceTimersByTimeAsync(musicLimits.headers);
        await rejection;
        const cancel = vi.fn();

        deliver(
            new Response(new ReadableStream({ cancel }), {
                headers: { "content-type": "audio/mpeg" },
            }),
        );
        await vi.advanceTimersByTimeAsync(0);
        //then
        expect(cancel).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("should_reject_stream_when_reader_stalls", async () => {
        //given
        vi.useFakeTimers();
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(
                new ReadableStream({ pull: () => new Promise(() => {}) }),
                {
                    headers: { "content-type": "audio/mpeg" },
                },
            ),
        );
        const source = await new AudiusSource(undefined, fetcher).open(
            track(),
            signal(),
        );
        const consume = (async () => {
            for await (const chunk of source) {
                void chunk;
            }
        })();
        const rejection = expect(consume).rejects.toThrow("idle (timeout)");

        //when
        await vi.advanceTimersByTimeAsync(musicLimits.idle);
        //then
        await rejection;
        expect(source.destroyed).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });
});
