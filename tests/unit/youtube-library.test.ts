import { describe, expect, it, vi } from "vitest";

import {
    parseYoutubeSelection,
    YoutubeLibrary,
} from "@discordmusic/adapters/youtube/preview-library.js";
import { youtubeTrack } from "@discordmusic/adapters/youtube/source-metadata.js";
import {
    sourceUrl,
    youtubePlan,
    youtubeSelection,
} from "../support/youtube-plan.js";
import { deferred } from "../support/session-fixture.js";

describe("frozen YouTube preview library", () => {
    it("should_keep_previewed_order_without_reading_provider_again_when_a_selection_is_imported", async () => {
        //given
        const plan = youtubePlan();
        const read = vi.fn().mockResolvedValue(plan);
        const library = new YoutubeLibrary(read);
        const preview = await library.preview(
            "session:guild",
            sourceUrl,
            "radio",
            new AbortController().signal,
            25,
        );

        //when
        const result = library.select(
            "session:guild",
            sourceUrl,
            preview.previewId!,
            youtubeSelection(plan).reverse(),
        );

        //then
        expect(read).toHaveBeenCalledOnce();
        expect(result.trackReferences).toEqual(
            plan.tracks.map((track) => track.trackReference),
        );
        expect(result.admittedTracks).toEqual(plan.tracks);
        expect(result.expired).toBe(false);
    });
    it("should_keep_duplicate_video_occurrences_when_the_same_card_appears_at_two_positions", async () => {
        //given
        const plan = youtubePlan();
        const item = plan.preview.items[0]!;
        const duplicate = {
            ...plan,
            preview: {
                ...plan.preview,
                items: [item, { ...item, position: 1 }],
            },
            tracks: [plan.tracks[0]!],
        };
        const library = new YoutubeLibrary(async () => duplicate);
        const preview = await library.preview(
            "session:guild",
            sourceUrl,
            "radio",
            new AbortController().signal,
            25,
        );

        //when
        const batch = library.select(
            "session:guild",
            sourceUrl,
            preview.previewId!,
            youtubeSelection(duplicate),
        );

        //then
        expect(batch.trackReferences).toEqual([
            plan.tracks[0]!.trackReference,
            plan.tracks[0]!.trackReference,
        ]);
        expect(batch.admittedTracks).toHaveLength(1);
    });
    it.each(["other-session:guild", "session:other-guild"])(
        "should_reject_snapshot_reuse_when_scope_is_%s",
        async (scope) => {
            //given
            const plan = youtubePlan();
            const library = new YoutubeLibrary(async () => plan);
            const preview = await library.preview(
                "session:guild",
                sourceUrl,
                "radio",
                new AbortController().signal,
                25,
            );

            //when & then
            expect(() =>
                library.select(
                    scope,
                    sourceUrl,
                    preview.previewId!,
                    youtubeSelection(plan),
                ),
            ).toThrow("SOURCE_PREVIEW_MISMATCH");
        },
    );
    it("should_preserve_batch_identity_without_admitting_new_tracks_when_snapshot_expires", async () => {
        //given
        let now = 0;
        const plan = youtubePlan();
        const library = new YoutubeLibrary(
            async () => plan,
            () => now,
        );
        const preview = await library.preview(
            "session:guild",
            sourceUrl,
            "radio",
            new AbortController().signal,
            25,
        );
        const first = library.select(
            "session:guild",
            sourceUrl,
            preview.previewId!,
            youtubeSelection(plan),
        );

        //when
        now = 600_001;
        const expired = library.select(
            "session:guild",
            sourceUrl,
            preview.previewId!,
            youtubeSelection(plan),
        );

        //then
        expect(expired.batchKey).toBe(first.batchKey);
        expect(expired.trackReferences).toEqual(first.trackReferences);
        expect(expired.admittedTracks).toEqual([]);
        expect(expired.expired).toBe(true);
    });
    it("should_evict_only_old_owned_plans_when_more_than_four_previews_are_created", async () => {
        //given
        const plan = youtubePlan();
        const library = new YoutubeLibrary(async () => plan);
        const first = await library.preview(
            "s:g",
            sourceUrl,
            "radio",
            new AbortController().signal,
            25,
        );

        //when
        let latest = first;

        for (let index = 0; index < 4; index++) {
            latest = await library.preview(
                "s:g",
                sourceUrl,
                "radio",
                new AbortController().signal,
                25,
            );
        }

        //then
        expect(
            library.select(
                "s:g",
                sourceUrl,
                first.previewId!,
                youtubeSelection(plan),
            ).expired,
        ).toBe(true);
        expect(
            library.select(
                "s:g",
                sourceUrl,
                latest.previewId!,
                youtubeSelection(plan),
            ).expired,
        ).toBe(false);
    });
    it("should_reject_new_previews_when_shared_plan_capacity_is_full", async () => {
        //given
        const library = new YoutubeLibrary(async () => youtubePlan());

        for (let index = 0; index < 64; index++) {
            await library.preview(
                `s${index}:g`,
                sourceUrl,
                "radio",
                new AbortController().signal,
                25,
            );
        }

        //when & then
        await expect(
            library.preview(
                "new:g",
                sourceUrl,
                "radio",
                new AbortController().signal,
                25,
            ),
        ).rejects.toThrow("SOURCE_BUSY");
    });
    it("should_not_publish_late_preview_when_session_is_invalidated_during_read", async () => {
        //given
        const pending = deferred<ReturnType<typeof youtubePlan>>();
        const library = new YoutubeLibrary(() => pending.promise);
        let valid = true;
        const result = library.preview(
            "s:g",
            sourceUrl,
            "radio",
            new AbortController().signal,
            25,
            () => {
                if (!valid) {
                    throw new Error("Session expired");
                }
            },
        );
        const rejected = expect(result).rejects.toThrow("Session expired");

        //when
        valid = false;
        library.revoke("s");
        pending.resolve(youtubePlan());

        //then
        await rejected;
    });
    it("should_reject_tampered_reference_when_position_and_video_id_remain_valid", async () => {
        //given
        const plan = youtubePlan();
        const library = new YoutubeLibrary(async () => plan);
        const preview = await library.preview(
            "s:g",
            sourceUrl,
            "radio",
            new AbortController().signal,
            25,
        );
        const selection = youtubeSelection(plan);

        //when & then
        expect(() =>
            library.select("s:g", sourceUrl, preview.previewId!, [
                {
                    ...selection[0]!,
                    trackReference: `youtube:abcdefghijk:${"f".repeat(64)}`,
                },
            ]),
        ).toThrow("PLAYLIST_CHANGED");
    });
    it.each(
        [
            [],
            [
                {
                    position: -1,
                    videoId: "abcdefghijk",
                    trackReference: `youtube:abcdefghijk:${"a".repeat(64)}`,
                },
            ],
            [
                {
                    position: 0,
                    videoId: "abcdefghijk",
                    trackReference: "https://private.example/media",
                },
            ],
            [
                {
                    position: 0,
                    videoId: "abcdefghijk",
                    trackReference: `youtube:lmnopqrstuv:${"a".repeat(64)}`,
                },
            ],
        ].map((items) => ({ items })),
    )("should_reject_invalid_selection_when_payload_is_%j", ({ items }) => {
        //given & when & then
        expect(() => parseYoutubeSelection(items)).toThrow("INVALID_REQUEST");
    });
    it("should_create_versioned_public_card_when_metadata_changes", () => {
        //given
        const input = {
            videoId: "abcdefghijk",
            title: "Title",
            artist: "Artist",
            durationSeconds: 2,
        };
        const first = youtubeTrack(input);

        //when
        const same = youtubeTrack(input);
        const changed = youtubeTrack({ ...input, title: "New title" });

        //then
        expect(first).toEqual(same);
        expect(changed.trackReference).not.toBe(first.trackReference);
        expect(first.trackReference).toMatch(
            /^youtube:abcdefghijk:[a-f0-9]{64}$/,
        );
        expect(first.attribution).toContain(
            "https://www.youtube.com/watch?v=abcdefghijk",
        );
        expect(Object.isFrozen(first)).toBe(true);
    });
    it.each([0, -1, NaN, Infinity, 1801])(
        "should_reject_card_when_duration_is_%s",
        (durationSeconds) => {
            //given & when & then
            expect(() =>
                youtubeTrack({
                    videoId: "abcdefghijk",
                    title: "Title",
                    durationSeconds,
                }),
            ).toThrow("UNAVAILABLE_VIDEO");
        },
    );
});
