import { randomUUID } from "node:crypto";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { PlaylistImports } from "@discordmusic/adapters/session/playlist-imports.js";
import { PlaylistProbeFailure } from "@discordmusic/adapters/catalog/probe-http.js";
import { YoutubeLibrary } from "@discordmusic/adapters/youtube/preview-library.js";
import { bounded } from "@discordmusic/adapters/music/pilot-control.js";
import { createWebPlayback } from "../support/web-playback.js";
import { deferred, sessionRequest } from "../support/session-fixture.js";
import { sourceUrl, youtubePlan } from "../support/youtube-plan.js";

function setup(repeatFirst = false, mode: "playlist" | "radio" = "playlist") {
    const app = createWebPlayback();

    app.controls.autoPlaying = true;
    const base = youtubePlan(mode, [
        "abcdefghijk",
        "lmnopqrstuv",
        "zyxwvutsrqp",
        "12345678901",
        "22222222222",
        "33333333333",
    ]);
    const rest = deferred<void>();

    const plan = repeatFirst
        ? {
              ...base,
              preview: {
                  ...base.preview,
                  items: [
                      ...base.preview.items,
                      {
                          ...base.preview.items[0]!,
                          position: base.preview.items.length,
                      },
                  ],
              },
          }
        : base;
    const check = vi.fn(
        async (track: (typeof plan.tracks)[number], signal: AbortSignal) => {
            if (plan.tracks.indexOf(track) >= 3) {
                await bounded(
                    rest.promise,
                    5_000,
                    "test remaining verification",
                    signal,
                );
            }

            return undefined;
        },
    );
    const library = new YoutubeLibrary(async () => plan, Date.now, check);
    const jobs = new PlaylistImports({
        youtube: library,
        commands: app.options.commands,
        retainQueue: app.options.retainQueue!,
    });
    const origin = app.sessions.read(sessionRequest.guildId)!;
    const input = {
        requestId: randomUUID(),
        sessionKey: "web-session",
        actorId: sessionRequest.actorId,
        guildId: sessionRequest.guildId,
        voiceChannelId: sessionRequest.voiceChannelId,
        url:
            mode === "radio"
                ? sourceUrl
                : "https://www.youtube.com/playlist?list=PL1234567890",
        mode,
        limit: base.preview.limit,
        origin,
        expectedRuntimeId: origin.runtimeId,
        expectedSessionId: origin.sessionId,
        expectedRevision: origin.revision,
    };

    onTestFinished(async () => {
        await jobs.close();
        library.close();
        await app.sessions.close();
    });

    return {
        app,
        plan,
        rest,
        check,
        library,
        jobs,
        input,
        report: () => jobs.read(input.sessionKey, input.guildId)!,
    };
}

describe("server-owned progressive playlist import", () => {
    it("should_not_restore_a_pending_preview_after_removal_of_its_guild", async () => {
        //given
        const plan = youtubePlan("track", ["abcdefghijk"]);
        const library = new YoutubeLibrary(async () => plan);
        const preview = (guildId: string) =>
            library.preview(
                "session:" + guildId,
                sourceUrl,
                "track",
                new AbortController().signal,
                1,
            );
        const removed = preview("111");
        const other = preview("222");

        //when
        library.revokeGuild("111");

        //then
        await expect(removed).rejects.toThrow("SOURCE_UNAVAILABLE");
        await expect(other).resolves.toHaveProperty("previewId");
        library.close();
    });

    it("should_expire_completed_reports_even_when_cancel_is_the_first_request_after_the_deadline", async () => {
        //given
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const { jobs, input, report, rest } = setup();
        const { id } = jobs.start(input, () => {});

        rest.resolve();
        await vi.advanceTimersByTimeAsync(0);
        const completed = report();

        expect(completed.state).toBe("completed");
        vi.setSystemTime(completed.updatedAt + 599_999);
        expect(report()).toEqual(completed);

        //when & then
        vi.setSystemTime(completed.updatedAt + 600_000);
        expect(() => jobs.cancel(input.sessionKey, input.guildId, id)).toThrow(
            "IMPORT_NOT_FOUND",
        );
        expect(report()).toBeNull();
    });

    it("should_hide_a_running_import_immediately_on_logout_and_preserve_the_playable_prefix", async () => {
        //given
        const { jobs, app, input, rest, report } = setup();
        const { id } = jobs.start(input, () => {});

        await vi.waitFor(() => expect(report().addedPositions).toHaveLength(3));

        //when
        jobs.revoke(input.sessionKey);

        //then
        expect(report()).toBeNull();
        expect(() => jobs.cancel(input.sessionKey, input.guildId, id)).toThrow(
            "IMPORT_NOT_FOUND",
        );
        expect(() =>
            jobs.start({ ...input, sessionKey: "other" }, () => {}),
        ).toThrow("IMPORT_BUSY");
        rest.resolve();
        await jobs.close();
        expect(app.sessions.read(input.guildId)?.state).toBe("playing");
        expect(app.sessions.read(input.guildId)?.upcoming).toHaveLength(2);
    });

    it("should_discard_only_the_matching_session_or_guild_reports", async () => {
        //given
        const { jobs, input, rest, report } = setup();

        rest.resolve();
        jobs.start(input, () => {});
        await vi.waitFor(() => expect(report().state).toBe("completed"));
        const second = { ...input, sessionKey: "second" };

        jobs.start(second, () => {});
        await vi.waitFor(() =>
            expect(jobs.read(second.sessionKey, input.guildId)?.state).toBe(
                "cancelled",
            ),
        );

        //when & then
        jobs.revoke(input.sessionKey);
        expect(report()).toBeNull();
        jobs.revokeGuild("another");
        expect(jobs.read(second.sessionKey, input.guildId)).not.toBeNull();
        jobs.revokeGuild(input.guildId);
        expect(jobs.read(second.sessionKey, input.guildId)).toBeNull();
    });

    it("should_finish_a_new_import_when_only_previous_history_expires_during_verification", async () => {
        //given
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const { app, input, rest, library, jobs, report } = setup();
        const read = () => app.sessions.read(input.guildId)!;

        app.sessions.start(sessionRequest);
        await vi.advanceTimersByTimeAsync(0);
        app.sessions.stop(input.guildId, read().sessionId!);
        await vi.advanceTimersByTimeAsync(599_999);
        const origin = read();
        const gate = deferred<void>();
        const original = library.preview.bind(library);

        vi.spyOn(library, "preview").mockImplementationOnce(async (...args) => {
            await gate.promise;

            return original(...args);
        });

        //when
        jobs.start(
            {
                ...input,
                origin,
                expectedSessionId: origin.sessionId,
                expectedRevision: origin.revision,
            },
            () => {},
        );
        await vi.advanceTimersByTimeAsync(1);
        expect(read().state).toBe("idle");
        rest.resolve();
        gate.resolve();
        await vi.advanceTimersByTimeAsync(0);

        //then
        expect(report().state).toBe("completed");
        expect(read().state).toBe("playing");
        expect(read().sessionId).not.toBe(origin.sessionId);
    });

    it.each([
        ["YOUTUBE_QUOTA_EXCEEDED", "PLAYLIST_LIMIT_REACHED"],
        ["YOUTUBE_RATE_LIMITED", "PLAYLIST_RATE_LIMITED"],
        ["YOUTUBE_ACCESS_DENIED", "PLAYLIST_ACCESS_DENIED"],
        ["YOUTUBE_REQUEST_FAILED", "PLAYLIST_CONNECTION_FAILED"],
        ["YOUTUBE_TIMEOUT", "PLAYLIST_CONNECTION_FAILED"],
        ["sensitive-provider-text", "PLAYLIST_SOURCE_UNAVAILABLE"],
    ] as const)(
        "should_keep_playback_intact_when_playlist_read_fails_%#",
        async (code, expected) => {
            //given
            const { app, input, jobs, library, report } = setup();

            app.sessions.start(sessionRequest);
            await vi.waitFor(() =>
                expect(app.sessions.read(input.guildId)?.state).toBe("playing"),
            );
            const origin = app.sessions.read(input.guildId)!;
            const preview = vi
                .spyOn(library, "preview")
                .mockRejectedValueOnce(new PlaylistProbeFailure(code));
            const request = {
                ...input,
                origin,
                expectedSessionId: origin.sessionId,
                expectedRevision: origin.revision,
            };

            //when
            jobs.start(request, () => {});
            await vi.waitFor(() => expect(report().state).toBe("failed"));
            jobs.start(request, () => {});

            //then
            expect(report().errorCode).toBe(expected);
            expect(preview).toHaveBeenCalledTimes(1);
            expect(app.sessions.read(input.guildId)).toBe(origin);
        },
    );
    it("should_hold_a_waiting_session_during_the_first_access_check_of_an_accepted_import", async () => {
        //given
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const test = setup();
        const { app, input, jobs, rest } = test;
        const read = () => app.sessions.read(input.guildId)!;

        app.sessions.start(sessionRequest);
        await vi.advanceTimersByTimeAsync(0);
        app.runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.advanceTimersByTimeAsync(119_000);
        const origin = read();
        const access = deferred<void>();

        expect(origin.state).toBe("waiting");
        app.check.mockImplementationOnce(async () => {
            await access.promise;

            return {
                status: "available",
                actorVoiceChannelId: input.voiceChannelId,
                canView: true,
                canConnect: true,
                botCanPlay: true,
            };
        });

        //when
        jobs.start(
            {
                ...input,
                origin,
                expectedSessionId: origin.sessionId,
                expectedRevision: origin.revision,
            },
            () => {},
        );
        await vi.advanceTimersByTimeAsync(2_000);
        expect(read().state).toBe("waiting");
        access.resolve();
        rest.resolve();
        await vi.advanceTimersByTimeAsync(0);

        //then
        expect(test.report().state).toBe("completed");
        expect(read()).toMatchObject({
            sessionId: origin.sessionId,
            state: "playing",
        });
        expect([
            read().track!.trackReference,
            ...read().upcoming.map((item) => item.trackReference),
        ]).toEqual(test.plan.tracks.map((track) => track.trackReference));
    });
    it("should_keep_repeated_positions_behind_unchecked_earlier_entries", async () => {
        //given
        const test = setup(true);

        //when
        test.jobs.start(test.input, () => {});
        await vi.waitFor(() => expect(test.report().checked).toBe(3));
        await vi.waitFor(() => expect(test.check).toHaveBeenCalledTimes(6));

        //then
        expect(test.report().addedPositions).toEqual([0, 1, 2]);
        test.rest.resolve();
        await vi.waitFor(() => expect(test.report().state).toBe("completed"));
        expect(test.report().addedPositions).toEqual([0, 1, 2, 3, 4, 5, 6]);
        expect(
            test.app.sessions.read(test.input.guildId)!.upcoming.at(-1)!
                .trackReference,
        ).toBe(test.plan.tracks[0]!.trackReference);
    });
    it.each(["playlist", "radio"] as const)(
        "should_keep_source_order_as_a_%s_is_added_in_batches",
        async (mode) => {
            //given
            const test = setup(false, mode);

            //when
            test.jobs.start(test.input, () => {});
            await vi.waitFor(() =>
                expect(test.report().addedPositions).toEqual([0, 1, 2]),
            );

            //then
            const first = test.app.sessions.read(test.input.guildId)!;

            expect(first.state).toBe("playing");
            expect(first.track?.trackReference).toBe(
                test.plan.tracks[0]!.trackReference,
            );
            expect(first.upcoming.map((item) => item.trackReference)).toEqual(
                test.plan.tracks
                    .slice(1, 3)
                    .map((track) => track.trackReference),
            );
            expect(test.report().state).toBe("checking");
            expect(test.report().checked).toBe(3);
            expect(
                test
                    .report()
                    .preview?.items.slice(3)
                    .every((item) => item.status === "pending"),
            ).toBe(true);

            //when
            test.rest.resolve();
            await vi.waitFor(() =>
                expect(test.report().state).toBe("completed"),
            );

            //then
            expect(test.report().addedPositions).toEqual([0, 1, 2, 3, 4, 5]);
            expect(
                test.app.sessions
                    .read(test.input.guildId)!
                    .upcoming.map((item) => item.trackReference),
            ).toEqual(
                test.plan.tracks.slice(1).map((track) => track.trackReference),
            );
            expect(test.app.controls.starts).toBe(1);
        },
    );
    it("should_replay_the_same_operation_without_restarting_or_appending_twice", async () => {
        //given
        const test = setup();
        const accepted = test.jobs.start(test.input, () => {});

        await vi.waitFor(() =>
            expect(test.report().addedPositions).toHaveLength(3),
        );

        //when
        const replay = test.jobs.start(
            {
                ...test.input,
                origin: test.app.sessions.read(test.input.guildId)!,
            },
            () => {},
        );

        //then
        expect(replay.id).toBe(accepted.id);
        expect(
            test.app.sessions.read(test.input.guildId)!.upcoming,
        ).toHaveLength(2);
        expect(() =>
            test.jobs.start(
                { ...test.input, url: sourceUrl + "&different=1" },
                () => {},
            ),
        ).toThrow("REQUEST_CONFLICT");
    });
    it("should_stop_future_additions_on_cancel_and_preserve_the_inserted_prefix", async () => {
        //given
        const test = setup();
        const accepted = test.jobs.start(test.input, () => {});

        await vi.waitFor(() =>
            expect(test.report().addedPositions).toHaveLength(3),
        );

        //when
        test.jobs.cancel(
            test.input.sessionKey,
            test.input.guildId,
            accepted.id,
        );
        await vi.waitFor(() => expect(test.report().state).toBe("cancelled"));
        test.rest.resolve();

        //then
        expect(test.report().addedPositions).toEqual([0, 1, 2]);
        expect(test.app.sessions.read(test.input.guildId)!.state).toBe(
            "playing",
        );
        expect(
            test.app.sessions.read(test.input.guildId)!.upcoming,
        ).toHaveLength(2);
        expect(
            test.jobs.read("another-session", test.input.guildId),
        ).toBeNull();
        expect(() =>
            test.jobs.cancel(
                "another-session",
                test.input.guildId,
                accepted.id,
            ),
        ).toThrow("IMPORT_NOT_FOUND");
    });
    it("should_cancel_when_access_is_lost_before_the_next_mutation", async () => {
        //given
        const test = setup();

        test.jobs.start(test.input, () => {});
        await vi.waitFor(() =>
            expect(test.report().addedPositions).toHaveLength(3),
        );

        //when
        test.app.controls.read = false;
        test.rest.resolve();
        await vi.waitFor(() => expect(test.report().state).toBe("cancelled"));

        //then
        expect(test.report().errorCode).toBe("FORBIDDEN");
        expect(
            test.app.sessions.read(test.input.guildId)!.upcoming,
        ).toHaveLength(2);
    });
    it("should_keep_the_queue_alive_when_its_prefix_drains_during_verification", async () => {
        //given
        const test = setup();

        test.jobs.start(test.input, () => {});
        await vi.waitFor(() => expect(test.app.runs).toHaveLength(1));

        //when
        for (let index = 0; index < 3; index++) {
            test.app.runs[index]!.result.resolve({
                outcome: "completed",
                cleanupComplete: true,
            });

            if (index < 2) {
                await vi.waitFor(() =>
                    expect(test.app.runs).toHaveLength(index + 2),
                );
            }
        }

        await vi.waitFor(() =>
            expect(test.app.sessions.read(test.input.guildId)!.state).toBe(
                "transitioning",
            ),
        );

        //then
        expect(
            test.app.sessions.read(test.input.guildId)!.cleanupComplete,
        ).toBeNull();
        expect(test.app.runs).toHaveLength(3);

        //when
        test.rest.resolve();
        await vi.waitFor(() => expect(test.app.runs).toHaveLength(4));

        //then
        expect(test.app.sessions.read(test.input.guildId)!.sessionId).toBe(
            test.report().sessionId,
        );
        expect(
            test.app.sessions.read(test.input.guildId)!.track?.trackReference,
        ).toBe(test.plan.tracks[3]!.trackReference);
        expect(test.app.sessions.read(test.input.guildId)!.state).toBe(
            "playing",
        );
    });
});

describe("progressive import capacity and target guards", () => {
    it("should_add_only_available_capacity_and_report_every_remaining_position", async () => {
        //given
        const test = setup();
        const start = test.app.sessions.start({
            ...sessionRequest,
            requestId: randomUUID(),
        });

        expect(start.status).toBe("accepted");
        await vi.waitFor(() =>
            expect(test.app.sessions.read(test.input.guildId)!.state).toBe(
                "playing",
            ),
        );
        const snapshot = test.app.sessions.read(test.input.guildId)!;

        expect(
            test.app.sessions.mutateQueue({
                ...sessionRequest,
                action: "addMany",
                batchKey: "capacity-fixture",
                sessionId: snapshot.sessionId!,
                requestId: randomUUID(),
                expectedQueueVersion: snapshot.queueVersion,
                trackReferences: Array<string>(149).fill(
                    sessionRequest.trackReference,
                ),
            }).status,
        ).toBe("applied");
        const origin = test.app.sessions.read(test.input.guildId)!;

        //when
        test.jobs.start(
            {
                ...test.input,
                origin,
                expectedSessionId: origin.sessionId,
                expectedRevision: origin.revision,
            },
            () => {},
        );
        await vi.waitFor(() => expect(test.report().state).toBe("completed"));

        //then
        expect(test.report().addedPositions).toEqual([0]);
        expect(
            test.report().excluded.map((entry) => [entry.position, entry.code]),
        ).toEqual([1, 2, 3, 4, 5].map((position) => [position, "QUEUE_FULL"]));
        expect(
            test.app.sessions.read(test.input.guildId)!.upcoming,
        ).toHaveLength(150);
        expect(test.check).toHaveBeenCalledTimes(3);
    });
    it("should_not_resurrect_a_stopped_target_when_later_verification_finishes", async () => {
        //given
        const test = setup();

        test.jobs.start(test.input, () => {});
        await vi.waitFor(() =>
            expect(test.report().addedPositions).toHaveLength(3),
        );
        const active = test.app.sessions.read(test.input.guildId)!;

        //when
        await test.app.sessions.stop(test.input.guildId, active.sessionId!);
        test.rest.resolve();
        await vi.waitFor(() => expect(test.report().state).toBe("cancelled"));

        //then
        expect(test.app.sessions.read(test.input.guildId)!.state).toBe(
            "stopped",
        );
        expect(test.app.sessions.read(test.input.guildId)!.upcoming).toEqual(
            [],
        );
        expect(test.app.controls.starts).toBe(1);
    });
});
