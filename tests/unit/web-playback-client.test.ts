import { afterEach, describe, expect, it, vi } from "vitest";

import { createPlaybackTimeline } from "@discordmusic/web/features/player/playback-clock.js";
import { createPlaybackRecovery } from "@discordmusic/web/features/player/playback-recovery.js";
import {
    addPlaylistItems,
    applyPosition,
    browserTrace,
    changeQueue,
    formatPlaybackTime,
    newerPlayback,
    parsePlayback,
    readCatalog,
    readPlayback,
    setPlaybackPaused,
    startPlayback,
    startPlaylistItems,
    stopPlayback,
} from "@discordmusic/web/api/playback.js";
import { sessionRequest, sessionTrack } from "../support/session-fixture.js";
import { playlistSelection, playlistUrl } from "../support/playlist-plan.js";
import { upcomingQueueLimit as coreQueueLimit } from "@discordmusic/core/model/queue-limits.js";
import { upcomingQueueLimit as browserQueueLimit } from "@discordmusic/web/api/playback.js";

const runtimeId = "43acdf53-47f8-43ce-978c-4f2251d5250a";
const sessionId = "e6e562f2-98ca-4eb4-89e1-1c5cdd9502b1";
const idle = {
    runtimeId,
    guildId: sessionRequest.guildId,
    revision: 0,
    controlVersion: 0,
    positionMs: 0,
    state: "idle",
    currentItemId: null,
    queueVersion: 0,
    pauseRequested: false,
    upcoming: [],
    history: [],
    tracks: [],
    sessionId: null,
    voiceChannelId: null,
    track: null,
    error: null,
    cleanupComplete: null,
};
const playing = {
    ...idle,
    revision: 2,
    state: "playing",
    currentItemId: sessionId,
    queueVersion: 1,
    tracks: [sessionTrack],
    sessionId,
    voiceChannelId: sessionRequest.voiceChannelId,
    track: sessionTrack,
};
const response = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status });

describe("playback recovery", () => {
    afterEach(() => {
        vi.useRealTimers();
    });
    it("should_bound_retries_and_reset_only_after_a_confirmed_subscription", () => {
        //given
        vi.useFakeTimers();
        const notify = vi.fn();
        const retry = vi.fn();
        const recovery = createPlaybackRecovery(notify);

        //when
        for (const [index, delay] of [
            2000, 4000, 8000, 15000, 15000,
        ].entries()) {
            recovery.retry(retry);
            vi.advanceTimersByTime(delay - 1);
            expect(retry).toHaveBeenCalledTimes(index);
            vi.advanceTimersByTime(1);
            recovery.expectSnapshot(vi.fn());
        }

        //then
        expect(retry).toHaveBeenCalledTimes(5);
        expect(notify.mock.calls).toEqual([[true]]);
        recovery.reset();
        recovery.reset();
        expect(notify.mock.calls).toEqual([[true], [false]]);
        expect(vi.getTimerCount()).toBe(0);
        recovery.retry(retry);
        vi.advanceTimersByTime(2000);
        expect(retry).toHaveBeenCalledTimes(6);
    });
    it("should_expire_a_silent_subscription_and_cancel_obsolete_deadlines", () => {
        //given
        vi.useFakeTimers();
        const recovery = createPlaybackRecovery(vi.fn());
        const expired = vi.fn();
        const obsolete = vi.fn();

        //when
        recovery.expectSnapshot(obsolete);
        recovery.expectSnapshot(expired);
        vi.advanceTimersByTime(7999);

        //then
        expect(expired).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(expired).toHaveBeenCalledTimes(1);
        recovery.retry(obsolete);
        recovery.cancel();
        vi.advanceTimersByTime(15000);
        expect(obsolete).not.toHaveBeenCalled();
    });
    it("should_restore_the_clock_without_rendering_unchanged_rows_and_forget_revoked_data", () => {
        //given
        const render = vi.fn();
        const player = createPlaybackTimeline(render);
        const initial = parsePlayback(playing);

        player.reset(initial);
        //when
        player.resume({ ...initial, positionMs: 7000 });
        player.resume({ ...initial, positionMs: 4000 });
        //then
        expect(player.clock.read()).toBe(7000);
        expect(render).toHaveBeenCalledTimes(1);
        const fresh = parsePlayback({ ...idle, runtimeId: sessionId });

        player.resume(fresh);
        player.resume({ ...fresh });
        expect(render).toHaveBeenCalledTimes(2);
        expect(player.current).toBe(fresh);
        player.clear();
        expect(player.current).toBeNull();
        expect(player.clock.read()).toBe(0);
    });
});

describe("player position subscriptions", () => {
    it("should_notify_only_the_progress_subscriber_when_six_frames_arrive", () => {
        //given
        const render = vi.fn();
        const tick = vi.fn();
        const player = createPlaybackTimeline(render);
        const initial = parsePlayback(playing);

        player.reset(initial);
        const unsubscribe = player.clock.subscribe(tick);

        //when
        for (let step = 1; step <= 6; step++) {
            player.acceptPosition({ ...initial, positionMs: step * 1000 });
        }

        player.acceptPosition({ ...initial, positionMs: 6000 });
        player.acceptPosition({ ...initial, positionMs: 7000, revision: 0 });
        player.acceptSnapshot(initial);

        //then
        expect(render).toHaveBeenCalledTimes(1);
        expect(tick).toHaveBeenCalledTimes(6);
        expect(player.clock.read()).toBe(6000);
        expect(player.current?.positionMs).toBe(6000);
        unsubscribe();
        player.acceptPosition({ ...initial, positionMs: 7000 });
        expect(tick).toHaveBeenCalledTimes(6);
        expect(player.clock.read()).toBe(7000);
    });
    it("should_preserve_position_on_queue_change_and_reset_it_on_track_change", () => {
        //given
        const render = vi.fn();
        const player = createPlaybackTimeline(render);
        const other = createPlaybackTimeline(vi.fn());
        const initial = parsePlayback(playing);

        player.reset(initial);
        player.acceptPosition({ ...initial, positionMs: 4800 });

        //when
        const changed = player.acceptSnapshot({
            ...initial,
            revision: 3,
            queueVersion: 2,
        });

        //then
        expect(changed.positionMs).toBe(4800);
        expect(player.clock.read()).toBe(4800);
        expect(other.clock.read()).toBe(0);
        const next = {
            ...changed,
            revision: 4,
            currentItemId: runtimeId,
            positionMs: 0,
        };

        player.acceptSnapshot(next);
        player.acceptPosition({ ...initial, positionMs: 5000 });
        expect(render).toHaveBeenCalledTimes(3);
        expect(render).toHaveBeenLastCalledWith(next);
        expect(player.clock.read()).toBe(0);
    });
});

describe("browser playback contract and ordering", () => {
    it("should_translate_a_waiting_deadline_from_server_time_and_reject_missing_clocks", () => {
        //given
        const waiting = {
            ...playing,
            state: "waiting",
            positionMs: 190_000,
            waitingUntil: 160_000,
            serverTimeMs: 100_000,
        };
        const now = vi.spyOn(Date, "now").mockReturnValue(500_000);

        try {
            //when
            const parsed = parsePlayback(waiting);

            //then
            expect(parsed.waitingUntil).toBe(560_000);
            expect(() =>
                parsePlayback({ ...waiting, waitingUntil: undefined }),
            ).toThrow();
            expect(() =>
                parsePlayback({ ...waiting, serverTimeMs: undefined }),
            ).toThrow();
            expect(() =>
                parsePlayback({ ...waiting, pauseRequested: true }),
            ).toThrow();
        } finally {
            now.mockRestore();
        }
    });
    it("should_send_one_batch_and_verify_receipt_when_selected_items_are_added", async () => {
        //given
        const ids = [
            "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
            "aaaaaaaa-aaaa-4aaa-8aaa-000000000002",
        ];
        const fetcher = vi
            .fn<typeof fetch>()
            .mockImplementation(async (_input, options) => {
                const body = JSON.parse(options!.body as string) as {
                    requestId: string;
                };

                return response(
                    {
                        requestId: body.requestId,
                        sessionId,
                        revision: 3,
                        itemIds: ids,
                    },
                    201,
                );
            });

        vi.stubGlobal("fetch", fetcher);

        //when
        const receipt = await addPlaylistItems(
            parsePlayback(playing),
            playlistUrl,
            playlistSelection,
            "csrf-private",
            new AbortController().signal,
        );

        //then
        expect(receipt).toEqual({ revision: 3, itemIds: ids });
        expect(fetcher).toHaveBeenCalledOnce();
        const [path, options] = fetcher.mock.calls[0]!;

        expect(path).toBe(
            `/api/guilds/${sessionRequest.guildId}/playback/${sessionId}/queue/playlist`,
        );
        expect(options).toMatchObject({
            method: "POST",
            credentials: "same-origin",
            redirect: "error",
            headers: {
                "Content-Type": "application/json",
                "X-CSRF-Token": "csrf-private",
            },
        });
        expect(JSON.parse(options!.body as string)).toMatchObject({
            url: playlistUrl,
            items: playlistSelection,
            expectedQueueVersion: 1,
        });
    });
    it.each(["duplicate", "count", "revision", "session"])(
        "should_reject_receipt_when_batch_response_has_wrong_%s",
        async (condition) => {
            //given
            vi.stubGlobal(
                "fetch",
                vi
                    .fn<typeof fetch>()
                    .mockImplementation(async (_input, options) => {
                        const body = JSON.parse(options!.body as string) as {
                            requestId: string;
                        };
                        const first = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";

                        return response(
                            {
                                requestId: body.requestId,
                                sessionId:
                                    condition === "session"
                                        ? "other"
                                        : sessionId,
                                revision: condition === "revision" ? 2 : 3,
                                itemIds:
                                    condition === "count"
                                        ? [first]
                                        : [
                                              first,
                                              condition === "duplicate"
                                                  ? first
                                                  : "aaaaaaaa-aaaa-4aaa-8aaa-000000000002",
                                          ],
                            },
                            201,
                        );
                    }),
            );

            //when
            const pending = addPlaylistItems(
                parsePlayback(playing),
                playlistUrl,
                playlistSelection,
                "csrf-private",
                new AbortController().signal,
            );

            //then
            await expect(pending).rejects.toMatchObject({
                code: "INVALID_RESPONSE",
            });
        },
    );
    it("should_not_replay_batch_when_fetch_outcome_is_unknown", async () => {
        //given
        const fetcher = vi
            .fn<typeof fetch>()
            .mockRejectedValue(new TypeError("transport lost"));

        vi.stubGlobal("fetch", fetcher);

        //when
        const pending = addPlaylistItems(
            parsePlayback(playing),
            playlistUrl,
            playlistSelection,
            "csrf-private",
            new AbortController().signal,
        );

        //then
        await expect(pending).rejects.toThrow("transport lost");
        expect(fetcher).toHaveBeenCalledOnce();
    });
    it("should_accept_full_150_entry_snapshot_when_browser_and_core_limits_agree", () => {
        //given
        const items = Array.from({ length: 150 }, (_, index) => ({
            itemId: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`,
            trackReference: sessionTrack.trackReference,
        }));

        //when
        const value = parsePlayback({ ...playing, upcoming: items });

        //then
        expect(coreQueueLimit).toBe(150);
        expect(browserQueueLimit).toBe(coreQueueLimit);
        expect(value.upcoming).toHaveLength(150);
    });
    it("should_reject_151_entry_snapshot_when_future_capacity_is_exceeded", () => {
        //given
        const items = Array.from({ length: 151 }, (_, index) => ({
            itemId: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`,
            trackReference: sessionTrack.trackReference,
        }));

        //when
        const parse = () => parsePlayback({ ...playing, upcoming: items });

        //then
        expect(parse).toThrow();
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });
    it.each(["ok", "transport_or_body", "snapshot_timeout"] as const)(
        "should_correlate_snapshot_without_private_data_when_diagnostic_outcome_is_%s",
        async (outcome) => {
            //given
            vi.stubGlobal("window", { sessionStorage: { getItem: () => "1" } });
            const info = vi.spyOn(console, "info").mockImplementation(() => {});
            const abort = new AbortController();
            const fetcher = vi
                .fn<typeof fetch>()
                .mockImplementation(async () => {
                    if (outcome === "transport_or_body") {
                        throw new TypeError("private-cookie");
                    }

                    if (outcome === "snapshot_timeout") {
                        abort.abort("snapshot_timeout");

                        throw new Error("private-token");
                    }

                    return response(playing);
                });

            vi.stubGlobal("fetch", fetcher);

            //when
            if (outcome === "ok") {
                await readPlayback(
                    sessionRequest.guildId,
                    abort.signal,
                    "command_recovery",
                );
            } else {
                await expect(
                    readPlayback(sessionRequest.guildId, abort.signal),
                ).rejects.toBeInstanceOf(Error);
            }

            //then
            const records = info.mock.calls.map(([line]) =>
                JSON.parse(String(line).replace("[music-diagnostic] ", "")),
            );
            const header = (
                fetcher.mock.calls[0]![1]!.headers as Record<string, string>
            )["X-Music-Trace"];

            expect(records).toHaveLength(2);
            expect(records[0]).toMatchObject({
                requestId: header,
                event: "snapshot.start",
            });
            expect(records[1]).toMatchObject({
                requestId: header,
                event: "snapshot.end",
                reason: outcome,
            });
            expect(JSON.stringify(records)).not.toMatch(
                /private|attribution|title|csrf|Cookie/,
            );
        },
    );
    it.each(["disabled", "blocked"] as const)(
        "should_preserve_requests_when_browser_diagnostics_are_%s",
        async (setting) => {
            //given
            vi.stubGlobal("window", {
                sessionStorage: {
                    getItem: () => {
                        if (setting === "blocked") {
                            throw new Error();
                        }

                        return null;
                    },
                },
            });
            const info = vi.spyOn(console, "info").mockImplementation(() => {});
            const fetcher = vi
                .fn<typeof fetch>()
                .mockResolvedValue(response(playing));

            vi.stubGlobal("fetch", fetcher);
            //when
            await readPlayback(
                sessionRequest.guildId,
                new AbortController().signal,
            );
            //then
            expect(fetcher.mock.calls[0]![1]!.headers).toBeUndefined();
            expect(info).not.toHaveBeenCalled();
            expect(browserTrace("sse")).toBeUndefined();
        },
    );
    it("should_apply_clock_only_to_current_playing_revision_when_frames_are_reordered", () => {
        //given
        const current = parsePlayback({ ...playing, positionMs: 4_000 });
        const frame = {
            runtimeId,
            guildId: current.guildId,
            sessionId,
            currentItemId: sessionId,
            revision: current.revision,
            positionMs: 5_000,
            private: "ignored",
        };

        //when & then
        expect(applyPosition(current, frame)).toEqual({
            ...current,
            positionMs: 5_000,
        });

        for (const change of [
            { revision: 1 },
            { sessionId: runtimeId },
            { runtimeId: sessionId },
            { guildId: "678901234567890123" },
            { positionMs: 3_000 },
        ]) {
            expect(applyPosition(current, { ...frame, ...change })).toBe(
                current,
            );
        }

        const paused = parsePlayback({
            ...playing,
            state: "paused",
            pauseRequested: true,
            controlVersion: 1,
        });

        expect(applyPosition(paused, frame)).toBe(paused);
    });
    it.each([-1, NaN, 1.5, 190_001])(
        "should_reject_invalid_clock_when_position_is_%s",
        (positionMs) => {
            //given
            const current = parsePlayback(playing);

            //when & then
            expect(() =>
                applyPosition(current, {
                    runtimeId,
                    guildId: current.guildId,
                    sessionId,
                    currentItemId: sessionId,
                    revision: current.revision,
                    positionMs,
                }),
            ).toThrow();
        },
    );
    it("should_send_one_versioned_desired_action_when_pause_response_is_lost", async () => {
        //given
        const sending = vi.fn().mockRejectedValue(new TypeError("lost"));

        vi.stubGlobal("fetch", sending);
        //when & then
        await expect(
            setPlaybackPaused(
                playing.guildId,
                sessionId,
                true,
                3,
                sessionId,
                "csrf",
                new AbortController().signal,
            ),
        ).rejects.toThrow("lost");
        expect(sending).toHaveBeenCalledOnce();
        expect(sending.mock.calls[0]![0]).toContain("/" + sessionId + "/pause");
        expect(JSON.parse(sending.mock.calls[0]![1].body as string)).toEqual({
            expectedControlVersion: 3,
            currentItemId: sessionId,
        });
        expect(sending.mock.calls[0]![1].headers).toMatchObject({
            "X-CSRF-Token": "csrf",
        });
        expect(formatPlaybackTime(65_999)).toBe("1:05");
    });

    it.each([
        { action: "add" as const, trackReference: sessionTrack.trackReference },
        { action: "remove" as const, itemId: runtimeId },
        {
            action: "move" as const,
            itemId: runtimeId,
            beforeItemId: null,
            expectedQueueVersion: 7,
        },
        { action: "next" as const },
        { action: "previous" as const },
    ])(
        "should_send_one_versioned_queue_command_when_$action_response_is_lost",
        async (operation) => {
            //given
            const sending = vi.fn().mockRejectedValue(new TypeError("lost"));

            vi.stubGlobal("fetch", sending);
            const snapshot = parsePlayback({
                ...playing,
                queueVersion: 3,
                controlVersion: 4,
            });

            //when
            await expect(
                changeQueue(
                    snapshot,
                    operation,
                    "csrf",
                    new AbortController().signal,
                ),
            ).rejects.toThrow("lost");
            //then
            expect(sending).toHaveBeenCalledOnce();
            const options = sending.mock.calls[0]![1];
            const body = JSON.parse(options.body as string);

            expect(options).toMatchObject({
                method: operation.action === "remove" ? "DELETE" : "POST",
                credentials: "same-origin",
                redirect: "error",
                headers: { "X-CSRF-Token": "csrf" },
            });
            expect(body).toMatchObject({
                requestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
                expectedQueueVersion: operation.action === "move" ? 7 : 3,
            });

            if (
                operation.action === "next" ||
                operation.action === "previous"
            ) {
                expect(body).toMatchObject({
                    currentItemId: sessionId,
                    expectedControlVersion: 4,
                });
            }

            if (operation.action === "move") {
                expect(body.beforeItemId).toBeNull();
            }
        },
    );
    it("should_accept_held_transition_and_reject_duplicate_or_unknown_items_when_decoding_queue", () => {
        //given
        const item = {
            itemId: runtimeId,
            trackReference: sessionTrack.trackReference,
        };

        //when & then
        expect(
            parsePlayback({
                ...playing,
                state: "transitioning",
                pauseRequested: true,
                upcoming: [item],
            }).state,
        ).toBe("transitioning");

        for (const upcoming of [
            [item, item],
            [{ ...item, itemId: sessionId }],
            [{ ...item, trackReference: "audius:unknown" }],
        ]) {
            expect(() => parsePlayback({ ...playing, upcoming })).toThrow();
        }
    });
    it.each(["add", "remove", "move", "next", "previous"] as const)(
        "should_return_committed_queue_revision_when_%s_receipt_matches_request_and_session",
        async (action) => {
            //given
            const sending = vi.fn(
                async (_url: string, options: RequestInit) => {
                    const { requestId } = JSON.parse(
                        options.body as string,
                    ) as { requestId: string };

                    return response({
                        requestId,
                        sessionId,
                        revision: 4,
                        itemId: runtimeId,
                    });
                },
            );

            vi.stubGlobal("fetch", sending);
            const snapshot = parsePlayback(playing);
            const operation =
                action === "add"
                    ? { action, trackReference: sessionTrack.trackReference }
                    : action === "remove"
                      ? { action, itemId: runtimeId }
                      : action === "move"
                        ? {
                              action,
                              itemId: runtimeId,
                              beforeItemId: null,
                              expectedQueueVersion: 1,
                          }
                        : { action };
            //when
            const revision = await changeQueue(
                snapshot,
                operation,
                "csrf",
                new AbortController().signal,
            );

            //then
            expect(revision).toBe(4);
            expect(sending).toHaveBeenCalledOnce();
        },
    );
    it.each([
        { revision: 1 },
        { revision: -1 },
        { revision: 2.5 },
        { revision: null },
        { revision: Number.MAX_SAFE_INTEGER + 1 },
        { requestId: runtimeId },
        { sessionId: runtimeId },
        { itemId: null },
    ])(
        "should_reject_unconfirmed_queue_receipt_when_fields_are_%j",
        async (change) => {
            //given
            const sending = vi.fn(
                async (_url: string, options: RequestInit) => {
                    const { requestId } = JSON.parse(
                        options.body as string,
                    ) as { requestId: string };

                    return response({
                        requestId,
                        sessionId,
                        revision: 4,
                        itemId: runtimeId,
                        ...change,
                    });
                },
            );

            vi.stubGlobal("fetch", sending);
            //when & then
            await expect(
                changeQueue(
                    parsePlayback(playing),
                    {
                        action: "add",
                        trackReference: sessionTrack.trackReference,
                    },
                    "csrf",
                    new AbortController().signal,
                ),
            ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
            expect(sending).toHaveBeenCalledOnce();
        },
    );
    it("should_keep_clock_monotonic_for_same_item_and_reset_for_successor_when_structural_snapshot_arrives", () => {
        //given
        const current = parsePlayback({ ...playing, positionMs: 8000 });

        //when & then
        expect(
            newerPlayback(
                current,
                parsePlayback({
                    ...playing,
                    revision: 3,
                    queueVersion: 2,
                    positionMs: 7000,
                }),
            )?.positionMs,
        ).toBe(8000);
        expect(
            newerPlayback(
                current,
                parsePlayback({
                    ...playing,
                    revision: 3,
                    currentItemId: runtimeId,
                    positionMs: 0,
                }),
            )?.positionMs,
        ).toBe(0);
        expect(
            applyPosition(current, {
                runtimeId,
                guildId: playing.guildId,
                sessionId,
                currentItemId: runtimeId,
                revision: 2,
                positionMs: 9000,
            }),
        ).toBe(current);
    });

    it("should_drop_private_fields_when_a_snapshot_is_decoded", () => {
        //given
        const incoming = {
            ...playing,
            cause: "private-error",
            track: { ...sessionTrack, temporaryUrl: "private-url" },
        };
        //when
        const result = parsePlayback(incoming);

        //then
        expect(result).toEqual(playing);
        expect(JSON.stringify(result)).not.toContain("private");
    });
    it.each([
        { ...idle, revision: -1 },
        { ...idle, runtimeId: "bad" },
        { ...idle, state: "unknown" },
        { ...playing, sessionId: null },
        { ...playing, cleanupComplete: true },
        {
            ...playing,
            state: "failed",
            cleanupComplete: true,
            error: { code: "RAW_ERROR", message: "private" },
        },
    ])("should_reject_when_snapshot_invariants_are_broken", (value) => {
        //when & then
        expect(() => parsePlayback(value)).toThrow();
    });
    it("should_ignore_old_other_guild_and_previous_runtime_events_when_state_is_current", () => {
        //given
        const current = parsePlayback(playing);

        //when & then
        expect(newerPlayback(current, parsePlayback(idle))).toBe(current);
        expect(
            newerPlayback(
                current,
                parsePlayback({
                    ...playing,
                    guildId: "678901234567890123",
                    revision: 5,
                }),
            ),
        ).toBe(current);
        expect(
            newerPlayback(
                current,
                parsePlayback({
                    ...playing,
                    runtimeId: sessionId,
                    revision: 100,
                }),
            ),
        ).toBe(current);
        expect(
            newerPlayback(
                current,
                parsePlayback({ ...playing, revision: 3, state: "stopping" }),
            )?.state,
        ).toBe("stopping");
    });
    it("should_reject_a_substituted_guild_when_snapshot_response_is_received", async () => {
        //given
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValue(
                    response({ ...idle, guildId: "678901234567890123" }),
                ),
        );
        //when & then
        await expect(
            readPlayback(sessionRequest.guildId, new AbortController().signal),
        ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    });
    it("should_make_one_mutation_and_preserve_key_when_response_is_lost", async () => {
        //given
        const sending = vi
            .fn()
            .mockRejectedValue(new TypeError("connection lost"));

        vi.stubGlobal("fetch", sending);
        //when & then
        await expect(
            startPlayback(
                sessionRequest.guildId,
                sessionRequest.voiceChannelId,
                sessionTrack.trackReference,
                sessionId,
                "csrf",
                new AbortController().signal,
            ),
        ).rejects.toThrow("connection lost");
        expect(sending).toHaveBeenCalledOnce();
        expect(JSON.parse(sending.mock.calls[0]![1].body as string)).toEqual({
            requestId: sessionId,
            voiceChannelId: sessionRequest.voiceChannelId,
            trackReference: sessionTrack.trackReference,
        });
        expect(sending.mock.calls[0]![1]).toMatchObject({
            credentials: "same-origin",
            redirect: "error",
            headers: { "X-CSRF-Token": "csrf" },
        });
    });
    it("should_use_structured_code_when_server_denies_command", async () => {
        //given
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(
                response(
                    {
                        error: {
                            code: "NOT_IN_VOICE_CHANNEL",
                            message: "untrusted text",
                        },
                    },
                    403,
                ),
            ),
        );
        //when & then
        await expect(
            startPlayback(
                sessionRequest.guildId,
                sessionRequest.voiceChannelId,
                sessionTrack.trackReference,
                sessionId,
                "csrf",
                new AbortController().signal,
            ),
        ).rejects.toMatchObject({ status: 403, code: "NOT_IN_VOICE_CHANNEL" });
    });
    it("should_reject_stop_receipt_when_it_targets_a_different_session", async () => {
        //given
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValue(
                    response(
                        { snapshot: { ...playing, state: "stopping" } },
                        202,
                    ),
                ),
        );
        //when & then
        await expect(
            stopPlayback(
                sessionRequest.guildId,
                runtimeId,
                "csrf",
                new AbortController().signal,
            ),
        ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    });
    it("should_preserve_complete_approved_attribution_when_catalog_is_read", async () => {
        //given
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(
                response({
                    tracks: [{ ...sessionTrack, accessToken: "private" }],
                }),
            ),
        );
        //when
        const result = await readCatalog(new AbortController().signal);

        //then
        expect(result).toEqual(sessionTrack);
    });
});

describe("initial playlist browser request", () => {
    const ids = [
        "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
        "aaaaaaaa-aaaa-4aaa-8aaa-000000000002",
    ];

    it("should_bind_start_to_observed_runtime_and_revision_when_idle_items_are_confirmed", async () => {
        //given
        const fetcher = vi
            .fn<typeof fetch>()
            .mockImplementation(async (_input, options) => {
                const body = JSON.parse(options!.body as string) as {
                    requestId: string;
                };

                return response(
                    {
                        requestId: body.requestId,
                        sessionId,
                        revision: 1,
                        itemIds: ids,
                    },
                    202,
                );
            });

        vi.stubGlobal("fetch", fetcher);

        //when
        const receipt = await startPlaylistItems(
            parsePlayback(idle),
            sessionRequest.voiceChannelId,
            playlistUrl,
            playlistSelection,
            "csrf",
            new AbortController().signal,
        );

        //then
        expect(receipt).toEqual({ sessionId, revision: 1, itemIds: ids });
        expect(fetcher).toHaveBeenCalledOnce();
        expect(fetcher.mock.calls[0]![0]).toBe(
            `/api/guilds/${sessionRequest.guildId}/playback/playlist`,
        );
        expect(
            JSON.parse(fetcher.mock.calls[0]![1]!.body as string),
        ).toMatchObject({
            expectedRuntimeId: runtimeId,
            expectedRevision: 0,
            voiceChannelId: sessionRequest.voiceChannelId,
            items: playlistSelection,
        });
    });
    it.each(["session", "revision", "duplicate", "count"])(
        "should_reject_receipt_and_never_replay_when_%s_is_invalid",
        async (kind) => {
            //given
            const fetcher = vi
                .fn<typeof fetch>()
                .mockImplementation(async (_input, options) => {
                    const body = JSON.parse(options!.body as string) as {
                        requestId: string;
                    };

                    return response(
                        {
                            requestId: body.requestId,
                            sessionId: kind === "session" ? "wrong" : sessionId,
                            revision: kind === "revision" ? 0 : 1,
                            itemIds:
                                kind === "duplicate"
                                    ? [ids[0], ids[0]]
                                    : kind === "count"
                                      ? [ids[0]]
                                      : ids,
                        },
                        202,
                    );
                });

            vi.stubGlobal("fetch", fetcher);

            //when / then
            await expect(
                startPlaylistItems(
                    parsePlayback(idle),
                    sessionRequest.voiceChannelId,
                    playlistUrl,
                    playlistSelection,
                    "csrf",
                    new AbortController().signal,
                ),
            ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
            expect(fetcher).toHaveBeenCalledOnce();
        },
    );
    it("should_send_no_retry_when_playlist_start_response_is_lost", async () => {
        //given
        const fetcher = vi
            .fn<typeof fetch>()
            .mockRejectedValue(new TypeError("connection lost"));

        vi.stubGlobal("fetch", fetcher);

        //when / then
        await expect(
            startPlaylistItems(
                parsePlayback(idle),
                sessionRequest.voiceChannelId,
                playlistUrl,
                playlistSelection,
                "csrf",
                new AbortController().signal,
            ),
        ).rejects.toBeDefined();
        expect(fetcher).toHaveBeenCalledOnce();
    });
});
