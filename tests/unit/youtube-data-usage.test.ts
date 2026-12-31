import { describe, expect, it, vi } from "vitest";

import { probeJson } from "@discordmusic/adapters/catalog/probe-http.js";
import { YoutubeDataUsage } from "@discordmusic/adapters/diagnostics/youtube-data-usage.js";

const request = (
    usage: YoutubeDataUsage,
    fetcher: typeof fetch,
    signal = new AbortController().signal,
) =>
    probeJson(
        new URL(
            "https://www.googleapis.com/youtube/v3/playlistItems?key=private-key",
        ),
        "YOUTUBE",
        signal,
        fetcher,
        {},
        usage.observe("playlistItems.list"),
    );
const refused = (reason: string, status = 403) =>
    Response.json(
        {
            error: {
                errors: [{ reason }],
                message: "private-provider-message",
            },
        },
        { status },
    );

describe("backend YouTube Data API estimates", () => {
    it("should_count_invalid_json_as_a_response_failure_without_claiming_a_network_error", async () => {
        //given
        const usage = new YoutubeDataUsage();

        //when
        const result = request(
            usage,
            async () =>
                new Response("{", {
                    headers: { "content-type": "application/json" },
                }),
        );

        //then
        await expect(result).rejects.toMatchObject({
            code: "INVALID_RESPONSE",
        });
        expect(usage.snapshot().outcomes).toMatchObject({
            network: 0,
            other: 1,
        });
    });

    it.each([
        [403, "quotaExceeded", "YOUTUBE_QUOTA_EXCEEDED", "quotaExceeded"],
        [403, "dailyLimitExceeded", "YOUTUBE_QUOTA_EXCEEDED", "quotaExceeded"],
        [403, "rateLimitExceeded", "YOUTUBE_RATE_LIMITED", "rateLimited"],
        [403, "userRateLimitExceeded", "YOUTUBE_RATE_LIMITED", "rateLimited"],
        [
            403,
            "playlistItemsNotAccessible",
            "YOUTUBE_ACCESS_DENIED",
            "accessDenied",
        ],
        [403, "forbidden", "YOUTUBE_ACCESS_DENIED", "accessDenied"],
        [403, "private-other", "YOUTUBE_HTTP_403", "other"],
        [401, "private-other", "YOUTUBE_ACCESS_DENIED", "accessDenied"],
        [429, "private-other", "YOUTUBE_RATE_LIMITED", "rateLimited"],
        [500, "quotaExceeded", "YOUTUBE_HTTP_500", "other"],
    ] as const)(
        "should_only_count_safe_outcome_for_http_%s_case_%#",
        async (status, reason, expected, result) => {
            //given
            const usage = new YoutubeDataUsage();

            //when
            const pending = request(usage, async () => refused(reason, status));

            //then
            await expect(pending).rejects.toMatchObject({
                code: expected,
                message: `Playlist probe failed: ${expected}.`,
            });
            expect(usage.snapshot()).toMatchObject({
                estimatedUnits: 1,
                pending: 0,
                outcomes: { [result]: 1 },
            });
            expect(JSON.stringify(usage.snapshot())).not.toMatch(
                /private-|https|googleapis/,
            );
        },
    );

    it.each([
        "{",
        '{"error":{"message":"quotaExceeded"}}',
        '{"error":{"errors":[{"reason":"quotaExceeded"}]}}' +
            " ".repeat(16_384),
    ])(
        "should_preserve_generic_failure_for_untrusted_body_%#",
        async (body) => {
            //given
            const usage = new YoutubeDataUsage();

            //when
            const result = request(
                usage,
                async () =>
                    new Response(body, {
                        status: 403,
                        headers: { "content-type": "application/json" },
                    }),
            );

            //then
            await expect(result).rejects.toMatchObject({
                code: "YOUTUBE_HTTP_403",
            });
            expect(usage.snapshot().outcomes.other).toBe(1);
        },
    );

    it("should_not_record_cancellation_before_dispatch", async () => {
        //given
        const usage = new YoutubeDataUsage();
        const fetcher = vi.fn<typeof fetch>();

        //when
        const result = request(usage, fetcher, AbortSignal.abort());

        //then
        await expect(result).rejects.toMatchObject({ code: "CANCELLED" });
        expect(fetcher).not.toHaveBeenCalled();
        expect(usage.snapshot().estimatedUnits).toBe(0);
    });

    it("should_count_a_dispatched_attempt_cancelled_during_the_read", async () => {
        //given
        const usage = new YoutubeDataUsage();
        const controller = new AbortController();

        //when
        const result = request(
            usage,
            async () => {
                controller.abort();

                return Response.json({});
            },
            controller.signal,
        );

        //then
        await expect(result).rejects.toMatchObject({ code: "CANCELLED" });
        expect(usage.snapshot()).toMatchObject({
            estimatedUnits: 1,
            pending: 0,
            outcomes: { cancelled: 1 },
        });
    });

    it("should_count_network_rejection_without_disclosing_the_problem_url", async () => {
        //given
        const usage = new YoutubeDataUsage();

        //when
        const result = request(usage, async (url) => {
            throw new Error(String(url));
        });

        //then
        await expect(result).rejects.toMatchObject({
            message: "Playlist probe failed: YOUTUBE_REQUEST_FAILED.",
        });
        expect(usage.snapshot().outcomes.network).toBe(1);
    });

    it("should_mark_timeout_as_uncertain_without_retrying", async () => {
        //given
        const usage = new YoutubeDataUsage();
        const timeout = new AbortController();
        const spy = vi
            .spyOn(AbortSignal, "timeout")
            .mockReturnValue(timeout.signal);

        try {
            //when
            const result = request(usage, async () => {
                timeout.abort();

                throw new Error("private");
            });

            //then
            await expect(result).rejects.toMatchObject({
                code: "YOUTUBE_TIMEOUT",
            });
            expect(usage.snapshot()).toMatchObject({
                estimatedUnits: 1,
                outcomes: { timeout: 1 },
                pending: 0,
            });
        } finally {
            spy.mockRestore();
        }
    });

    it.each([
        ["2026-03-08T08:00:00Z", "2026-03-09T07:00:00.000Z"],
        ["2026-11-01T07:00:00Z", "2026-11-02T08:00:00.000Z"],
    ])("should_roll_over_at_Pacific_midnight_after_%s", (start, reset) => {
        //given
        let now = Date.parse(start);
        const usage = new YoutubeDataUsage(12500, () => now);
        const finish = usage.observe("videos.list")();

        now = Date.parse(reset) - 1;
        const before = usage.snapshot();

        //when
        now++;
        finish("YOUTUBE_QUOTA_EXCEEDED");
        const current = usage.snapshot();

        //then
        expect(before).toMatchObject({
            pending: 1,
            estimatedUnits: 1,
            nextResetAt: reset,
        });
        expect(current).toMatchObject({
            observedSince: reset,
            pending: 0,
            estimatedUnits: 0,
            outcomes: { quotaExceeded: 0 },
        });
    });

    it("should_start_a_separate_observation_after_restart", () => {
        //given
        const first = new YoutubeDataUsage();

        first.observe("videos.list")()(null);

        //when
        const second = new YoutubeDataUsage();

        //then
        expect(first.snapshot().estimatedUnits).toBe(1);
        expect(second.snapshot()).toMatchObject({
            source: "backend_process_estimate",
            configuredDailyLimit: null,
            estimatedUnits: 0,
        });
    });
});
