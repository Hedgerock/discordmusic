import { afterEach, describe, expect, it, vi } from "vitest";

import {
    cleanupWithin,
    PendingCleanup,
} from "@discordmusic/adapters/music/cleanup-confirmation.js";
import { YoutubeMusicSource } from "@discordmusic/adapters/youtube/music-source.js";
import { YoutubeCleanupPending } from "@discordmusic/adapters/youtube/probe-input.js";
import * as probe from "@discordmusic/adapters/youtube/probe-process.js";
import { YoutubeExtractor } from "@discordmusic/adapters/youtube/source-metadata.js";
import { deferred } from "../support/session-fixture.js";
import { youtubePlan } from "../support/youtube-plan.js";

describe("late cleanup confirmation", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each([true, false])(
        "should_wait_for_the_original_deadline_inside_another_timeout_when_closed_is_%s",
        async (closed) => {
            //given
            vi.useFakeTimers();
            const release = deferred<void>();
            const original = cleanupWithin(release.promise, 20, "inner");
            const wait = cleanupWithin(original, 10, "outer").catch(
                (error: unknown) => error,
            );

            //when
            await vi.advanceTimersByTimeAsync(30);
            const timeout = await wait;

            //then
            expect(timeout).toBeInstanceOf(PendingCleanup);
            const result = (timeout as PendingCleanup).confirmed;
            const notify = vi.fn();

            void result.then(notify);
            await vi.advanceTimersByTimeAsync(60_000);
            expect(notify).not.toHaveBeenCalled();

            if (closed) {
                release.resolve();
            } else {
                release.reject(new Error("cleanup failed"));
            }

            expect(await result).toBe(closed);
        },
    );

    it.each([true, false])(
        "should_reclaim_the_extractor_slot_only_for_a_confirmed_metadata_exit_when_closed_is_%s",
        async (closed) => {
            //given
            const exited = deferred<number | null>();
            const extractor = new YoutubeExtractor({ executable: "unused" });
            const source = new YoutubeMusicSource(
                extractor,
                youtubePlan().tracks[0]!,
            );
            const slots = Array.from({ length: 7 }, () => extractor.claim());

            vi.spyOn(probe, "captureYoutubeProbe").mockRejectedValueOnce(
                new YoutubeCleanupPending(exited.promise),
            );
            await expect(
                source.resolve("abcdefghijk", new AbortController().signal),
            ).rejects.toThrow();
            const failure = await source
                .close()
                .catch((error: unknown) => error);

            expect(failure).toBeInstanceOf(PendingCleanup);
            expect(() => extractor.claim()).toThrow("SOURCE_BUSY");

            //when
            if (closed) {
                exited.resolve(null);
            } else {
                exited.reject(new Error("exit not observed"));
            }

            //then
            expect(await (failure as PendingCleanup).confirmed).toBe(closed);

            if (closed) {
                const release = extractor.claim();

                expect(() => extractor.claim()).toThrow("SOURCE_BUSY");
                release();
            } else {
                expect(() => extractor.claim()).toThrow("SOURCE_BUSY");
            }

            slots.forEach((release) => release());
        },
    );
});
