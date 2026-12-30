import { describe, expect, it, onTestFinished, vi } from "vitest";

import { YoutubeLibrary } from "@discordmusic/adapters/youtube/preview-library.js";
import {
    youtubeDetails,
    YoutubeExtractor,
} from "@discordmusic/adapters/youtube/source-metadata.js";
import { checkYoutubePreviewTrack } from "@discordmusic/adapters/youtube/check-preview-track.js";
import { YoutubeProbeFailure } from "@discordmusic/adapters/youtube/probe-input.js";
import { readPlaylistPreview } from "@discordmusic/web/api/playlist-preview.js";
import { deferred, sessionRequest } from "../support/session-fixture.js";
import {
    sourceUrl,
    youtubePlan,
    youtubeSelection,
} from "../support/youtube-plan.js";

describe("pre-import verification of frozen YouTube entries", () => {
    it.each([null, undefined, -1, 0.5, "15", NaN, Infinity, 2 ** 53])(
        "should_omit_invalid_youtube_counts_independently_for_%s",
        (value) => {
            //given
            const metadata = { view_count: value, like_count: 0 };

            //when
            const details = youtubeDetails(metadata);

            //then
            expect(details).toEqual({ likeCount: 0 });
            expect(
                youtubeDetails({ view_count: 15, like_count: value }),
            ).toEqual({ viewCount: 15 });
        },
    );
    it.each(["playlist", "radio"] as const)(
        "should_keep_channel_ids_from_existing_%s_checks_without_changing_frozen_references",
        async (mode) => {
            //given
            const plan = youtubePlan(mode);
            const channelId = `UC${"y".repeat(22)}`;
            const extractor = new YoutubeExtractor({
                executable: "never-spawned.exe",
            });
            const metadata = vi
                .spyOn(extractor, "metadata")
                .mockImplementation(async (url) => {
                    const id = new URL(url).searchParams.get("v");

                    return {
                        id,
                        duration: 2,
                        is_live: false,
                        availability: "public",
                        view_count: id === "abcdefghijk" ? 1245201 : 0,
                        like_count: id === "abcdefghijk" ? 48702 : null,
                        channel_id:
                            id === "abcdefghijk"
                                ? channelId
                                : "../not-a-channel",
                    };
                });
            const library = new YoutubeLibrary(
                async () => plan,
                Date.now,
                checkYoutubePreviewTrack(extractor),
            );
            const signal = new AbortController().signal;
            const preview = await library.preview(
                "session:guild",
                sourceUrl,
                mode,
                signal,
                50,
            );

            //when
            await library.verify(
                "session:guild",
                sourceUrl,
                preview.previewId!,
                signal,
                () => {},
            );
            const selected = library.select(
                "session:guild",
                sourceUrl,
                preview.previewId!,
                youtubeSelection(plan),
            );

            //then
            expect(
                selected.admittedTracks.map((track) => track.sourceChannelId),
            ).toEqual([channelId, undefined]);
            expect(selected.admittedTracks[0]).toMatchObject({
                viewCount: 1245201,
                likeCount: 48702,
            });
            expect(selected.admittedTracks[1]?.viewCount).toBe(0);
            expect(selected.admittedTracks[1]).not.toHaveProperty("likeCount");
            expect(selected.trackReferences).toEqual(
                plan.tracks.map((track) => track.trackReference),
            );
            expect(metadata).toHaveBeenCalledTimes(2);
        },
    );
    it("should_capture_the_channel_of_a_single_youtube_track_without_another_request", async () => {
        //given
        const extractor = new YoutubeExtractor({
            executable: "never-spawned.exe",
        });
        const channelId = `UC${"x".repeat(22)}`;
        const metadata = vi.spyOn(extractor, "metadata").mockResolvedValue({
            id: "abcdefghijk",
            title: "Song",
            duration: 2,
            is_live: false,
            availability: "public",
            channel_id: channelId,
            channel: "Example",
            view_count: 362010,
            like_count: 0,
        });

        //when
        const plan = await extractor.preview(
            "https://www.youtube.com/watch?v=abcdefghijk",
            "track",
            new AbortController().signal,
            1,
        );

        //then
        expect(plan.tracks[0]).toMatchObject({
            sourceChannelId: channelId,
            viewCount: 362010,
            likeCount: 0,
        });
        expect(metadata).toHaveBeenCalledOnce();
    });
    it("should_exclude_known_unavailable_and_unverified_entries_when_batches_complete", async () => {
        //given
        const plan = youtubePlan("playlist", [
            "abcdefghijk",
            "hIkeKUVzjdI",
            "zyxwvutsrqp",
            "12345678901",
        ]);
        const check = vi.fn(async (track: (typeof plan.tracks)[number]) =>
            track === plan.tracks[1]
                ? ("YOUTUBE_VIDEO_UNAVAILABLE" as const)
                : track === plan.tracks[2]
                  ? ("YOUTUBE_CHECK_FAILED" as const)
                  : undefined,
        );
        const library = new YoutubeLibrary(async () => plan, Date.now, check);
        const signal = new AbortController().signal;
        const preview = await library.preview(
            "session:guild",
            sourceUrl,
            "playlist",
            signal,
            50,
        );

        //when / then
        expect(preview.verification).toEqual({
            checked: 0,
            total: 4,
            complete: false,
        });
        expect(() =>
            library.select(
                "session:guild",
                sourceUrl,
                preview.previewId!,
                youtubeSelection(plan),
            ),
        ).toThrow("SOURCE_PREVIEW_PENDING");
        const first = await library.verify(
            "session:guild",
            sourceUrl,
            preview.previewId!,
            signal,
            () => {},
        );

        expect(first.verification).toEqual({
            checked: 3,
            total: 4,
            complete: false,
        });
        expect(() =>
            library.select(
                "session:guild",
                sourceUrl,
                preview.previewId!,
                youtubeSelection(plan),
            ),
        ).toThrow("SOURCE_PREVIEW_PENDING");
        const final = await library.verify(
            "session:guild",
            sourceUrl,
            preview.previewId!,
            signal,
            () => {},
        );

        expect(final.verification).toEqual({
            checked: 4,
            total: 4,
            complete: true,
        });
        expect(final.items).toMatchObject([
            { status: "admitted" },
            { status: "unavailable", code: "YOUTUBE_VIDEO_UNAVAILABLE" },
            { status: "unavailable", code: "YOUTUBE_CHECK_FAILED" },
            { status: "admitted" },
        ]);
        expect(() =>
            library.select(
                "session:guild",
                sourceUrl,
                preview.previewId!,
                youtubeSelection(plan),
            ),
        ).toThrow("PLAYLIST_CHANGED");
        const selected = library.select(
            "session:guild",
            sourceUrl,
            preview.previewId!,
            youtubeSelection(plan).filter((item) =>
                [0, 3].includes(item.position),
            ),
        );

        expect(selected.admittedTracks).toEqual([
            plan.tracks[0],
            plan.tracks[3],
        ]);
        expect(check).toHaveBeenCalledTimes(4);
        await library.verify(
            "session:guild",
            sourceUrl,
            preview.previewId!,
            signal,
            () => {},
        );
        expect(check).toHaveBeenCalledTimes(4);
        expect(
            plan.preview.items.every((item) => item.status === "admitted"),
        ).toBe(true);
    });
    it("should_prevent_late_admission_when_session_is_revoked_during_verification", async () => {
        //given
        const plan = youtubePlan();
        const gate = deferred<undefined>();
        const library = new YoutubeLibrary(
            async () => plan,
            Date.now,
            async () => gate.promise,
        );
        const signal = new AbortController().signal;
        const preview = await library.preview(
            "session:guild",
            sourceUrl,
            "playlist",
            signal,
            50,
        );
        const running = library.verify(
            "session:guild",
            sourceUrl,
            preview.previewId!,
            signal,
            () => {},
        );

        //when
        library.revoke("session");
        gate.resolve(undefined);
        //then
        await expect(running).rejects.toThrow("SOURCE_PREVIEW_EXPIRED");
        expect(
            library.select(
                "session:guild",
                sourceUrl,
                preview.previewId!,
                youtubeSelection(plan),
            ).expired,
        ).toBe(true);
    });
    it("should_keep_batch_pending_when_cancellation_or_cleanup_failure_prevents_commit", async () => {
        //given
        const plan = youtubePlan();
        const gate = deferred<undefined>();
        const parent = new AbortController();
        const check = vi.fn(async () => gate.promise);
        const library = new YoutubeLibrary(async () => plan, Date.now, check);
        const preview = await library.preview(
            "s:g",
            sourceUrl,
            "playlist",
            parent.signal,
            50,
        );
        const running = library.verify(
            "s:g",
            sourceUrl,
            preview.previewId!,
            parent.signal,
            () => {},
        );

        //when
        parent.abort(new Error("cancel fixture"));
        gate.resolve(undefined);
        //then
        await expect(running).rejects.toThrow("cancel fixture");
        expect(() =>
            library.select(
                "s:g",
                sourceUrl,
                preview.previewId!,
                youtubeSelection(plan),
            ),
        ).toThrow("SOURCE_PREVIEW_PENDING");
        check.mockRejectedValue(
            new YoutubeProbeFailure("SOURCE_CLEANUP_FAILED"),
        );
        await expect(
            library.verify(
                "s:g",
                sourceUrl,
                preview.previewId!,
                new AbortController().signal,
                () => {},
            ),
        ).rejects.toThrow("SOURCE_CLEANUP_FAILED");
        expect(() =>
            library.select(
                "s:g",
                sourceUrl,
                preview.previewId!,
                youtubeSelection(plan),
            ),
        ).toThrow("SOURCE_PREVIEW_PENDING");
    });
    it("should_block_unfiltered_selection_when_authorization_fails_before_publish", async () => {
        //given
        const plan = youtubePlan();
        const library = new YoutubeLibrary(
            async () => plan,
            Date.now,
            async () => "YOUTUBE_VIDEO_UNAVAILABLE",
        );
        const signal = new AbortController().signal;
        const preview = await library.preview(
            "s:g",
            sourceUrl,
            "playlist",
            signal,
            50,
        );

        //when / then
        await expect(
            library.verify(
                "s:g",
                sourceUrl,
                preview.previewId!,
                signal,
                vi
                    .fn()
                    .mockImplementationOnce(() => {})
                    .mockImplementationOnce(() => {
                        throw new Error("revoked fixture");
                    }),
            ),
        ).rejects.toThrow("revoked fixture");
        expect(() =>
            library.select(
                "s:g",
                sourceUrl,
                preview.previewId!,
                youtubeSelection(plan),
            ),
        ).toThrow("SOURCE_PREVIEW_PENDING");
        const final = await library.verify(
            "s:g",
            sourceUrl,
            preview.previewId!,
            signal,
            () => {},
        );

        expect(final.items.every((item) => item.status === "unavailable")).toBe(
            true,
        );
    });
    it("should_refuse_foreign_plan_before_provider_when_identity_does_not_match", async () => {
        //given
        const plan = youtubePlan();
        const check = vi.fn(async () => undefined);
        const library = new YoutubeLibrary(async () => plan, Date.now, check);
        const signal = new AbortController().signal;
        const preview = await library.preview(
            "s:g",
            sourceUrl,
            "playlist",
            signal,
            50,
        );

        //when / then
        await expect(
            library.verify(
                "other:g",
                sourceUrl,
                preview.previewId!,
                signal,
                () => {},
            ),
        ).rejects.toThrow("SOURCE_PREVIEW_MISMATCH");
        expect(check).not.toHaveBeenCalled();
    });
    it("should_bound_global_children_when_multiple_plans_are_checked_concurrently", async () => {
        //given
        const plan = youtubePlan("playlist", [
            "abcdefghijk",
            "lmnopqrstuv",
            "zyxwvutsrqp",
        ]);
        const gate = deferred<undefined>();
        const check = vi.fn(async () => gate.promise);
        const library = new YoutubeLibrary(async () => plan, Date.now, check);
        const signal = new AbortController().signal;
        const previews = await Promise.all(
            ["a:g", "b:g", "c:g"].map((key) =>
                library.preview(key, sourceUrl, "playlist", signal, 50),
            ),
        );
        const first = library.verify(
            "a:g",
            sourceUrl,
            previews[0]!.previewId!,
            signal,
            () => {},
        );
        const second = library.verify(
            "b:g",
            sourceUrl,
            previews[1]!.previewId!,
            signal,
            () => {},
        );

        //when / then
        await expect(
            library.verify(
                "c:g",
                sourceUrl,
                previews[2]!.previewId!,
                signal,
                () => {},
            ),
        ).rejects.toThrow("SOURCE_BUSY");
        expect(check).toHaveBeenCalledTimes(6);
        gate.resolve(undefined);
        await Promise.all([first, second]);
    });
    it.each([
        "public",
        "needs_auth",
        "unavailable",
        "unknown",
        "mismatch",
        "age",
    ])(
        "should_keep_specific_preflight_reason_when_source_reports_%s",
        async (mode) => {
            //given
            const card = youtubePlan().tracks[0]!;
            const extractor = new YoutubeExtractor({
                executable: "never-spawned.exe",
            });

            vi.spyOn(extractor, "metadata").mockImplementation(async () => {
                if (mode === "age") {
                    throw new YoutubeProbeFailure("YOUTUBE_AGE_RESTRICTED");
                }

                if (mode === "unavailable" || mode === "unknown") {
                    throw new YoutubeProbeFailure(
                        mode === "unavailable"
                            ? "SOURCE_VIDEO_UNAVAILABLE"
                            : "SOURCE_PROCESS_FAILED",
                    );
                }

                return {
                    id: mode === "mismatch" ? "zyxwvutsrqp" : "abcdefghijk",
                    duration: 2,
                    is_live: false,
                    availability: mode === "needs_auth" ? mode : "public",
                };
            });
            //when
            const result = await checkYoutubePreviewTrack(extractor)(
                card,
                new AbortController().signal,
            );

            //then
            expect(result).toBe(
                mode === "public"
                    ? undefined
                    : mode === "age"
                      ? "YOUTUBE_AGE_RESTRICTED"
                      : mode === "needs_auth"
                        ? "YOUTUBE_AUTH_REQUIRED"
                        : mode === "unavailable"
                          ? "YOUTUBE_VIDEO_UNAVAILABLE"
                          : "YOUTUBE_CHECK_FAILED",
            );
        },
    );
    it("should_wait_for_final_verified_preview_when_browser_receives_progress", async () => {
        //given
        const plan = youtubePlan("playlist");
        const library = new YoutubeLibrary(
            async () => plan,
            Date.now,
            async (track) =>
                track === plan.tracks[1] ? "YOUTUBE_AUTH_REQUIRED" : undefined,
        );
        const signal = new AbortController().signal;
        const initial = await library.preview(
            "s:g",
            sourceUrl,
            "playlist",
            signal,
            50,
        );
        const final = await library.verify(
            "s:g",
            sourceUrl,
            initial.previewId!,
            signal,
            () => {},
        );
        const fetcher = vi
            .fn()
            .mockResolvedValueOnce(Response.json(initial))
            .mockResolvedValueOnce(Response.json(final));

        vi.stubGlobal("fetch", fetcher);
        onTestFinished(() => {
            vi.unstubAllGlobals();
        });
        const progress = vi.fn();
        //when
        const result = await readPlaylistPreview(
            sessionRequest.guildId,
            sourceUrl,
            "csrf",
            signal,
            50,
            "playlist",
            progress,
        );

        //then
        expect(result).toEqual(final);
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(fetcher.mock.calls[1]![0]).toContain(
            `/playlist-preview/${initial.previewId}/verify`,
        );
        expect(progress.mock.calls).toEqual([
            [0, 2],
            [2, 2],
        ]);
        expect(result.items[1]).toMatchObject({
            status: "unavailable",
            code: "YOUTUBE_AUTH_REQUIRED",
        });
    });
    it("should_reject_nonprogressing_preview_when_server_repeats_pending_response", async () => {
        //given
        const plan = youtubePlan("playlist");
        const library = new YoutubeLibrary(
            async () => plan,
            Date.now,
            async () => undefined,
        );
        const signal = new AbortController().signal;
        const initial = await library.preview(
            "s:g",
            sourceUrl,
            "playlist",
            signal,
            50,
        );
        const fetcher = vi
            .fn()
            .mockImplementation(async () => Response.json(initial));

        vi.stubGlobal("fetch", fetcher);
        onTestFinished(() => {
            vi.unstubAllGlobals();
        });
        //when / then
        await expect(
            readPlaylistPreview(
                sessionRequest.guildId,
                sourceUrl,
                "csrf",
                signal,
                50,
            ),
        ).rejects.toThrow("Playlist preview could not be completed");
        expect(fetcher).toHaveBeenCalledTimes(2);
    });
    it("should_reserve_playback_slots_when_preflight_capacity_is_exhausted", async () => {
        //given
        const extractor = new YoutubeExtractor({
            executable: "never-spawned.exe",
        });
        const releases = Array.from({ length: 6 }, () => extractor.claim());

        //when / then
        await expect(
            extractor.metadata(
                "https://www.youtube.com/watch?v=abcdefghijk",
                new AbortController().signal,
                false,
                2,
            ),
        ).rejects.toThrow("SOURCE_BUSY");
        releases.push(extractor.claim(), extractor.claim());
        expect(() => extractor.claim()).toThrow("SOURCE_BUSY");
        releases.forEach((release) => release());
        const release = extractor.claim(2);

        release();
    });
    it("should_request_reserved_metadata_capacity_when_checking_preview_candidate", async () => {
        //given
        const extractor = new YoutubeExtractor({
            executable: "never-spawned.exe",
        });
        const metadata = vi.spyOn(extractor, "metadata").mockResolvedValue({
            id: "abcdefghijk",
            duration: 2,
            availability: "public",
            is_live: false,
        });
        const signal = new AbortController().signal;

        //when
        expect(
            await checkYoutubePreviewTrack(extractor)(
                youtubePlan().tracks[0]!,
                signal,
            ),
        ).toBeUndefined();
        //then
        expect(metadata.mock.calls[0]![2]).toBe(false);
        expect(metadata.mock.calls[0]![3]).toBe(2);
    });

    it("should_retry_read_instead_of_excluding_video_when_preflight_source_slots_are_busy", async () => {
        //given
        const extractor = new YoutubeExtractor({
            executable: "never-spawned.exe",
        });

        vi.spyOn(extractor, "metadata").mockRejectedValue(
            new YoutubeProbeFailure("SOURCE_BUSY"),
        );
        //when / then
        await expect(
            checkYoutubePreviewTrack(extractor)(
                youtubePlan().tracks[0]!,
                new AbortController().signal,
            ),
        ).rejects.toThrow("SOURCE_BUSY");
    });
});
