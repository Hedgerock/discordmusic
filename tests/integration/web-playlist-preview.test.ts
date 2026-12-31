import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createHttpServer } from "@discordmusic/app/create-http-server.js";
import { WebAuthRoutes } from "@discordmusic/adapters/http/web-auth-handler.js";
import { WebSessions } from "@discordmusic/adapters/auth/web-sessions.js";
import { PlaylistProbeFailure } from "@discordmusic/adapters/catalog/probe-http.js";
import type { PlaybackAccess } from "@discordmusic/core/model/playback-session.js";
import type { PlaylistPreview } from "@discordmusic/adapters/catalog/playlist-preview.js";
import { createWebPlayback } from "../support/web-playback.js";
import { deferred, sessionRequest } from "../support/session-fixture.js";
import {
    playlistPlan,
    playlistSelection,
    playlistUrl,
    playlistWindowPlan,
} from "../support/playlist-plan.js";

const plan: PlaylistPreview = {
    schema: 2,
    provider: "youtube",
    playlistId: "PLKoUDBO0HxQM",
    limit: 50,
    hasMore: false,
    items: [],
};
const opened: {
    server: Server;
    routes: WebAuthRoutes;
    playback: ReturnType<typeof createWebPlayback>;
}[] = [];
const releaseSourceReads: (() => void)[] = [];

async function setup(
    reader:
        | ((
              url: string,
              signal: AbortSignal,
              limit?: number,
          ) => Promise<PlaylistPreview>)
        | null = async () => plan,
) {
    const playback = createWebPlayback();
    const store = new WebSessions();
    const attempt = store.begin();

    store.claim(attempt.attempt.state, attempt.browser);
    const session = store.finish(attempt.attempt, {
        user: { id: sessionRequest.actorId, displayName: "Listener" },
        accessToken: "private-token",
        expiresAt: Date.now() + 60_000,
    });
    const publicOrigin = "http://127.0.0.1:3000";
    const read = vi.fn(reader ?? (async () => plan));
    const routes = new WebAuthRoutes({
        config: {
            publicOrigin,
            clientId: "567890123456789012",
            clientSecret: "private-secret",
            secureCookies: false,
        },
        configuredGuildIds: [sessionRequest.guildId],
        store,
        provider: {
            authorizationUrl: () => "",
            exchange: async () => {
                throw new Error();
            },
            guildIds: async () => [sessionRequest.guildId],
        },
        directory: () => ({
            listGuilds: async () => ({ status: "available", guilds: [] }),
            listVoiceChannels: async () => ({
                status: "available",
                channels: [],
            }),
        }),
        playback: {
            ...playback.options,
            ...(reader ? { playlistPreview: read } : {}),
        },
    });
    const server = createHttpServer({ isReady: () => true }, routes);

    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
    );
    opened.push({ server, routes, playback });
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const path = `/api/guilds/${sessionRequest.guildId}/playback/playlist-preview`;
    const headers = {
        Cookie: `dm_session=${session.token}`,
        Origin: publicOrigin,
        "X-CSRF-Token": session.session.csrfToken,
        "Content-Type": "application/json",
    };
    const post = (
        body: unknown = {
            url: "https://www.youtube.com/playlist?list=PLKoUDBO0HxQM",
        },
        extra: Record<string, string> = {},
    ) =>
        fetch(origin + path, {
            method: "POST",
            headers: { ...headers, ...extra },
            body: JSON.stringify(body),
        });

    return { playback, store, session, origin, path, headers, post, read };
}

afterEach(async () => {
    for (const release of releaseSourceReads.splice(0)) {
        release();
    }

    for (const entry of opened.splice(0)) {
        await entry.routes.close();
        await entry.playback.sessions.close();
        entry.server.closeAllConnections();
        await new Promise<void>((resolve, reject) =>
            entry.server.close((error) => (error ? reject(error) : resolve())),
        );
    }
});

async function batchFixture(
    reader:
        | ((
              url: string,
              signal: AbortSignal,
              limit?: number,
          ) => Promise<PlaylistPreview>)
        | null = async () => playlistPlan,
) {
    const fixture = await setup(reader);

    fixture.playback.controls.autoPlaying = true;
    fixture.playback.sessions.start(sessionRequest);
    await vi.waitFor(() =>
        expect(
            fixture.playback.sessions.read(sessionRequest.guildId)!.state,
        ).toBe("playing"),
    );
    const current = fixture.playback.sessions.read(sessionRequest.guildId)!;
    const path = `/api/guilds/${sessionRequest.guildId}/playback/${current.sessionId}/queue/playlist`;
    const body = {
        requestId: randomUUID(),
        expectedQueueVersion: current.queueVersion,
        url: playlistUrl,
        items: playlistSelection,
    };
    const post = (
        input: unknown = body,
        headers: Record<string, string> = {},
    ) =>
        fetch(fixture.origin + path, {
            method: "POST",
            headers: { ...fixture.headers, ...headers },
            body: JSON.stringify(input),
        });

    return { ...fixture, batchPath: path, body, batch: post, current };
}

describe("atomic playlist batch through authenticated HTTP", () => {
    it("should_append_distinct_occurrences_once_when_same_batch_is_replayed", async () => {
        //given
        const fixture = await batchFixture();

        //when
        const first = await fixture.batch();
        const receipt = (await first.json()) as {
            itemIds: string[];
            revision: number;
        };
        const repeated = await fixture.batch();
        const snapshot = fixture.playback.sessions.read(
            sessionRequest.guildId,
        )!;

        //then
        expect(first.status).toBe(201);
        expect(repeated.status).toBe(201);
        expect(await repeated.json()).toEqual(receipt);
        expect(receipt.itemIds).toHaveLength(2);
        expect(new Set(receipt.itemIds).size).toBe(2);
        expect(snapshot.upcoming.map((item) => item.itemId)).toEqual(
            receipt.itemIds,
        );
        expect(snapshot.queueVersion).toBe(fixture.current.queueVersion + 1);
        expect(snapshot.revision).toBe(fixture.current.revision + 1);
        expect(fixture.playback.runs).toHaveLength(1);
        expect(fixture.read).toHaveBeenCalledTimes(2);
    });
    it("should_reject_changed_body_when_request_id_was_already_applied", async () => {
        //given
        const fixture = await batchFixture();

        expect((await fixture.batch()).status).toBe(201);
        const before = fixture.playback.sessions.read(sessionRequest.guildId);

        //when
        const response = await fixture.batch({
            ...fixture.body,
            items: [playlistSelection[0]],
        });

        //then
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { code: "REQUEST_CONFLICT" },
        });
        expect(fixture.playback.sessions.read(sessionRequest.guildId)).toBe(
            before,
        );
    });
    it.each([
        [{ Cookie: "" }, 401],
        [{ Origin: "https://other.example" }, 403],
        [{ "X-CSRF-Token": "wrong" }, 403],
    ])(
        "should_avoid_source_when_batch_auth_is_invalid_%#",
        async (headers, status) => {
            //given
            const fixture = await batchFixture();

            //when
            const response = await fixture.batch(undefined, headers);

            //then
            expect(response.status).toBe(status);
            expect(fixture.read).not.toHaveBeenCalled();
            expect(
                fixture.playback.sessions.read(sessionRequest.guildId)!
                    .upcoming,
            ).toHaveLength(0);
        },
    );
    it.each(["extra", "empty", "duplicate", "bad-id", "bad-version"])(
        "should_avoid_source_when_batch_body_is_%s",
        async (condition) => {
            //given
            const fixture = await batchFixture();
            const input =
                condition === "extra"
                    ? { ...fixture.body, trackReferences: ["untrusted"] }
                    : condition === "empty"
                      ? { ...fixture.body, items: [] }
                      : condition === "duplicate"
                        ? {
                              ...fixture.body,
                              items: [
                                  playlistSelection[0],
                                  playlistSelection[0],
                              ],
                          }
                        : condition === "bad-id"
                          ? { ...fixture.body, requestId: "bad" }
                          : { ...fixture.body, expectedQueueVersion: -1 };

            //when
            const response = await fixture.batch(input);

            //then
            expect(response.status).toBe(400);
            expect(fixture.read).not.toHaveBeenCalled();
        },
    );
    it("should_reject_whole_packet_when_only_one_slot_remains", async () => {
        //given
        const fixture = await batchFixture();

        for (let index = 0; index < 149; index++) {
            fixture.playback.sessions.mutateQueue({
                ...sessionRequest,
                sessionId: fixture.current.sessionId!,
                requestId: `seed-${index}`,
                action: "add",
                trackReference: sessionRequest.trackReference,
                expectedQueueVersion: fixture.playback.sessions.read(
                    sessionRequest.guildId,
                )!.queueVersion,
            });
        }

        const before = fixture.playback.sessions.read(sessionRequest.guildId)!;

        //when
        const response = await fixture.batch({
            ...fixture.body,
            expectedQueueVersion: before.queueVersion,
        });

        //then
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { code: "QUEUE_FULL" },
        });
        expect(fixture.playback.sessions.read(sessionRequest.guildId)).toBe(
            before,
        );
    });
    it("should_append_selected_subset_when_it_fits_last_slot", async () => {
        //given
        const fixture = await batchFixture();

        for (let index = 0; index < 149; index++) {
            fixture.playback.sessions.mutateQueue({
                ...sessionRequest,
                sessionId: fixture.current.sessionId!,
                requestId: `seed-${index}`,
                action: "add",
                trackReference: sessionRequest.trackReference,
                expectedQueueVersion: fixture.playback.sessions.read(
                    sessionRequest.guildId,
                )!.queueVersion,
            });
        }

        //when
        const response = await fixture.batch({
            ...fixture.body,
            expectedQueueVersion: fixture.playback.sessions.read(
                sessionRequest.guildId,
            )!.queueVersion,
            items: [playlistSelection[1]],
        });

        //then
        expect(response.status).toBe(201);
        expect(
            fixture.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(150);
    });
    it.each(["changed", "unavailable"])(
        "should_append_nothing_when_fresh_selection_is_%s",
        async (condition) => {
            //given
            const plan = {
                ...playlistPlan,
                items: playlistPlan.items.map((item) =>
                    item.position === 2
                        ? condition === "changed"
                            ? { ...item, videoId: "different01" }
                            : {
                                  position: item.position,
                                  videoId: item.videoId,
                                  title: item.title,
                                  status: "unavailable" as const,
                                  code: "MAPPED_DURATION_CHANGED" as const,
                              }
                        : item,
                ),
            };
            const fixture = await batchFixture(async () => plan);
            const before = fixture.playback.sessions.read(
                sessionRequest.guildId,
            );

            //when
            const response = await fixture.batch();

            //then
            expect(response.status).toBe(409);
            expect(await response.json()).toMatchObject({
                error: {
                    code:
                        condition === "changed"
                            ? "PLAYLIST_CHANGED"
                            : "PLAYLIST_ITEM_UNAVAILABLE",
                },
            });
            expect(fixture.playback.sessions.read(sessionRequest.guildId)).toBe(
                before,
            );
        },
    );
    it.each(["queue", "stop", "access", "voice", "logout"])(
        "should_reject_after_source_wait_when_context_changes_by_%s",
        async (condition) => {
            //given
            const gate = deferred<PlaylistPreview>();

            releaseSourceReads.push(() => gate.resolve(playlistPlan));
            const fixture = await batchFixture(async () => gate.promise);
            const pending = fixture.batch();

            await vi.waitFor(() => expect(fixture.read).toHaveBeenCalledOnce());

            if (condition === "queue") {
                fixture.playback.sessions.mutateQueue({
                    ...sessionRequest,
                    sessionId: fixture.current.sessionId!,
                    action: "add",
                    requestId: "other",
                    expectedQueueVersion: fixture.current.queueVersion,
                    trackReference: sessionRequest.trackReference,
                });
            } else if (condition === "stop") {
                fixture.playback.sessions.stop(
                    sessionRequest.guildId,
                    fixture.current.sessionId!,
                );
                await vi.waitFor(() =>
                    expect(
                        fixture.playback.sessions.read(sessionRequest.guildId)!
                            .state,
                    ).toBe("stopped"),
                );
            } else if (condition === "access") {
                fixture.playback.controls.read = false;
            } else if (condition === "voice") {
                fixture.playback.controls.control = false;
            } else {
                fixture.store.logout(fixture.session.session);
            }

            const before = fixture.playback.sessions.read(
                sessionRequest.guildId,
            );

            //when
            gate.resolve(playlistPlan);
            const response = await pending;

            //then
            expect(response.status).toBe(
                condition === "logout"
                    ? 401
                    : condition === "access" || condition === "voice"
                      ? 403
                      : 409,
            );
            expect(fixture.playback.sessions.read(sessionRequest.guildId)).toBe(
                before,
            );
        },
    );
    it("should_keep_pause_when_control_changes_during_source_wait", async () => {
        //given
        const gate = deferred<PlaylistPreview>();

        releaseSourceReads.push(() => gate.resolve(playlistPlan));
        const fixture = await batchFixture(async () => gate.promise);
        const pending = fixture.batch();

        await vi.waitFor(() => expect(fixture.read).toHaveBeenCalledOnce());
        const paused = fixture.playback.sessions.setPaused({
            ...sessionRequest,
            sessionId: fixture.current.sessionId!,
            currentItemId: fixture.current.currentItemId!,
            expectedControlVersion: fixture.current.controlVersion,
            paused: true,
        });

        expect(paused.status).toBe("applied");

        //when
        gate.resolve(playlistPlan);
        const response = await pending;

        //then
        expect(response.status).toBe(201);
        expect(
            fixture.playback.sessions.read(sessionRequest.guildId),
        ).toMatchObject({
            state: "paused",
            pauseRequested: true,
            upcoming: expect.arrayContaining([
                expect.objectContaining({
                    trackReference: sessionRequest.trackReference,
                }),
            ]),
        });
    });
    it("should_append_nothing_when_source_is_unavailable", async () => {
        //given
        const fixture = await batchFixture(async () => {
            throw new PlaylistProbeFailure("YOUTUBE_HTTP_403");
        });
        const before = fixture.playback.sessions.read(sessionRequest.guildId);

        //when
        const response = await fixture.batch();

        //then
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({
            error: { code: "PLAYLIST_SOURCE_UNAVAILABLE" },
        });
        expect(fixture.playback.sessions.read(sessionRequest.guildId)).toBe(
            before,
        );
    });
});

describe("playlist preview through authenticated HTTP", () => {
    it("should_recheck_access_without_changing_queue_when_preview_completes", async () => {
        //given
        const fixture = await setup();
        const before = fixture.playback.sessions.read(sessionRequest.guildId);

        //when
        const response = await fixture.post();

        //then
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual(plan);
        expect(fixture.playback.check).toHaveBeenCalledTimes(2);
        expect(fixture.playback.sessions.read(sessionRequest.guildId)).toEqual(
            before,
        );
        expect(fixture.playback.runs).toHaveLength(0);
    });

    it.each([
        [{ Cookie: "" }, 401],
        [{ Origin: "https://other.example" }, 403],
        [{ "X-CSRF-Token": "wrong" }, 403],
    ])(
        "should_reject_before_metadata_when_auth_headers_are_invalid_%#",
        async (extra, status) => {
            //given
            const fixture = await setup();

            //when
            const response = await fixture.post(undefined, extra);

            //then
            expect(response.status).toBe(status);
            expect(fixture.read).not.toHaveBeenCalled();
        },
    );

    it.each([
        { url: "" },
        { url: "x", trackReference: "audius:other" },
        { url: "x".repeat(2049) },
    ])(
        "should_reject_before_metadata_when_body_is_invalid_%#",
        async (body) => {
            //given
            const fixture = await setup();

            //when
            const response = await fixture.post(body);

            //then
            expect(response.status).toBe(400);
            expect(fixture.read).not.toHaveBeenCalled();
        },
    );

    it("should_reject_without_metadata_when_guild_access_is_denied", async () => {
        //given
        const fixture = await setup();

        fixture.playback.controls.read = false;

        //when
        const response = await fixture.post();

        //then
        expect(response.status).toBe(403);
        expect(fixture.read).not.toHaveBeenCalled();
    });

    it("should_discard_result_when_access_is_revoked_during_metadata_read", async () => {
        //given
        const gate = deferred<PlaylistPreview>();
        const fixture = await setup(async () => gate.promise);
        const pending = fixture.post();

        await vi.waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(1));
        fixture.playback.controls.read = false;

        //when
        gate.resolve(plan);
        const response = await pending;

        //then
        expect(response.status).toBe(403);
        expect(await response.text()).not.toContain("playlistId");
    });

    it("should_discard_result_when_session_is_revoked_during_metadata_read", async () => {
        //given
        const gate = deferred<PlaylistPreview>();
        const fixture = await setup(async () => gate.promise);
        const pending = fixture.post();

        await vi.waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(1));
        fixture.store.logout(fixture.session.session);

        //when
        gate.resolve(plan);
        const response = await pending;

        //then
        expect(response.status).toBe(401);
        expect(await response.text()).not.toContain("playlistId");
    });

    it("should_keep_playback_available_when_preview_rate_limit_is_reached", async () => {
        //given
        const fixture = await setup();

        for (let index = 0; index < 4; index++) {
            expect((await fixture.post()).status).toBe(200);
        }

        //when
        const response = await fixture.post();
        const playback = await fetch(
            `${fixture.origin}/api/guilds/${sessionRequest.guildId}/playback`,
            { headers: fixture.headers },
        );

        //then
        expect(response.status).toBe(429);
        expect(fixture.read).toHaveBeenCalledTimes(4);
        expect(playback.status).toBe(200);
    });

    it("should_reject_parallel_preview_when_same_actor_has_unsettled_read", async () => {
        //given
        const gate = deferred<PlaylistPreview>();
        const fixture = await setup(async () => gate.promise);
        const pending = fixture.post();

        await vi.waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(1));

        //when
        const response = await fixture.post();

        gate.resolve(plan);

        //then
        expect(response.status).toBe(429);
        expect((await pending).status).toBe(200);
        expect(fixture.read).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["INVALID_PLAYLIST_URL", 400, "INVALID_PLAYLIST_URL"],
        ["YOUTUBE_RADIO_NOT_SUPPORTED", 400, "YOUTUBE_RADIO_NOT_SUPPORTED"],
        ["YOUTUBE_HTTP_403", 503, "PLAYLIST_SOURCE_UNAVAILABLE"],
        ["YOUTUBE_QUOTA_EXCEEDED", 503, "PLAYLIST_LIMIT_REACHED"],
        ["YOUTUBE_RATE_LIMITED", 503, "PLAYLIST_RATE_LIMITED"],
        ["YOUTUBE_ACCESS_DENIED", 503, "PLAYLIST_ACCESS_DENIED"],
        ["YOUTUBE_REQUEST_FAILED", 503, "PLAYLIST_CONNECTION_FAILED"],
        ["YOUTUBE_TIMEOUT", 503, "PLAYLIST_CONNECTION_FAILED"],
    ])(
        "should_return_safe_code_when_source_fails_with_%s",
        async (code, status, expected) => {
            //given
            const fixture = await setup(async () => {
                throw new PlaylistProbeFailure(code!);
            });

            //when
            const response = await fixture.post();

            //then
            expect(response.status).toBe(status);
            expect(await response.json()).toEqual({
                error: {
                    code: expected,
                    message: "Playback request could not be completed.",
                },
            });
        },
    );

    it("should_keep_backend_usable_when_youtube_key_is_not_configured", async () => {
        //given
        const fixture = await setup(null);

        //when
        const response = await fixture.post();

        //then
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({
            error: { code: "PLAYLIST_PREVIEW_UNAVAILABLE" },
        });
        expect(fixture.read).not.toHaveBeenCalled();
    });
});

async function playlistStartFixture(
    reader: (
        url: string,
        signal: AbortSignal,
    ) => Promise<PlaylistPreview> = async () => playlistPlan,
) {
    const fixture = await setup(reader);
    const initial = fixture.playback.sessions.read(sessionRequest.guildId)!;
    const body = {
        requestId: randomUUID(),
        expectedRuntimeId: initial.runtimeId,
        expectedRevision: initial.revision,
        voiceChannelId: sessionRequest.voiceChannelId,
        url: playlistUrl,
        items: playlistSelection,
    };
    const path = `/api/guilds/${sessionRequest.guildId}/playback/playlist`;
    const start = (input: unknown = body, extra: Record<string, string> = {}) =>
        fetch(fixture.origin + path, {
            method: "POST",
            headers: { ...fixture.headers, ...extra },
            body: JSON.stringify(input),
        });

    fixture.playback.controls.autoPlaying = true;

    return { ...fixture, body, start, initial };
}

describe("initial playlist through authenticated HTTP", () => {
    it("should_create_one_ordered_queue_when_idle_playlist_start_is_replayed", async () => {
        //given
        const fixture = await playlistStartFixture();

        //when
        const first = await fixture.start();
        const receipt = (await first.json()) as {
            sessionId: string;
            itemIds: string[];
            revision: number;
        };
        const repeated = await fixture.start();
        const snapshot = fixture.playback.sessions.read(
            sessionRequest.guildId,
        )!;

        //then
        expect(first.status).toBe(202);
        expect(repeated.status).toBe(202);
        expect(await repeated.json()).toEqual(receipt);
        expect(receipt.revision).toBe(1);
        expect(receipt.itemIds).toEqual([
            snapshot.currentItemId,
            snapshot.upcoming[0]!.itemId,
        ]);
        expect(snapshot.sessionId).toBe(receipt.sessionId);
        expect(snapshot.upcoming).toHaveLength(1);
        expect(snapshot.queueVersion).toBe(1);
        expect(snapshot.pauseRequested).toBe(false);
        expect(fixture.playback.runs).toHaveLength(1);
        expect(
            (
                await fixture.start({
                    ...fixture.body,
                    items: [playlistSelection[0]],
                })
            ).status,
        ).toBe(409);
        expect(fixture.playback.runs).toHaveLength(1);
    });
    it.each([
        { expectedRuntimeId: "bad" },
        { expectedRevision: -1 },
        { voiceChannelId: 123 },
        { expectedQueueVersion: 0 },
        { items: [] },
        { items: [playlistSelection[0], playlistSelection[0]] },
    ])(
        "should_reject_without_source_read_when_start_shape_is_invalid_%#",
        async (change) => {
            //given
            const fixture = await playlistStartFixture();

            //when
            const response = await fixture.start({
                ...fixture.body,
                ...change,
            });

            //then
            expect(response.status).toBe(400);
            expect(fixture.read).not.toHaveBeenCalled();
            expect(
                fixture.playback.sessions.read(sessionRequest.guildId),
            ).toEqual(fixture.initial);
        },
    );
    it.each([
        { Cookie: "" },
        { Origin: "http://other.invalid" },
        { "X-CSRF-Token": "invalid" },
    ])(
        "should_reject_without_read_or_start_when_session_or_mutation_headers_fail_%#",
        async (headers) => {
            //given
            const fixture = await playlistStartFixture();

            //when
            const response = await fixture.start(fixture.body, headers);

            //then
            expect([401, 403]).toContain(response.status);
            expect(fixture.read).not.toHaveBeenCalled();
            expect(fixture.playback.runs).toHaveLength(0);
        },
    );
    it.each([
        "concurrent-start",
        "start-and-stop",
        "voice",
        "access",
        "logout",
    ])(
        "should_not_launch_late_playlist_when_%s_changes_during_source_read",
        async (condition) => {
            //given
            const gate = deferred<PlaylistPreview>();

            releaseSourceReads.push(() => gate.resolve(playlistPlan));
            const fixture = await playlistStartFixture(
                async () => gate.promise,
            );
            const pending = fixture.start();

            await vi.waitFor(() => expect(fixture.read).toHaveBeenCalledOnce());

            if (
                condition.startsWith("concurrent") ||
                condition === "start-and-stop"
            ) {
                fixture.playback.sessions.start({
                    ...sessionRequest,
                    requestId: "other-launch",
                });
                await vi.waitFor(() =>
                    expect(fixture.playback.runs).toHaveLength(1),
                );

                if (condition === "start-and-stop") {
                    fixture.playback.sessions.stop(
                        sessionRequest.guildId,
                        fixture.playback.sessions.read(sessionRequest.guildId)!
                            .sessionId!,
                    );
                    await vi.waitFor(() =>
                        expect(
                            fixture.playback.sessions.read(
                                sessionRequest.guildId,
                            )!.cleanupComplete,
                        ).toBe(true),
                    );
                }
            } else if (condition === "voice") {
                fixture.playback.controls.control = false;
            } else if (condition === "access") {
                fixture.playback.controls.read = false;
            } else {
                fixture.store.logout(fixture.session.session);
            }

            const before = fixture.playback.sessions.read(
                sessionRequest.guildId,
            )!;

            //when
            gate.resolve(playlistPlan);
            const response = await pending;

            //then
            expect(response.status).toBe(
                condition === "logout"
                    ? 401
                    : ["voice", "access"].includes(condition)
                      ? 403
                      : 409,
            );
            expect(
                fixture.playback.sessions.read(sessionRequest.guildId),
            ).toEqual(before);
        },
    );
    it.each(["changed", "unavailable"])(
        "should_keep_idle_when_selected_source_item_is_%s",
        async (kind) => {
            //given
            const fixture = await playlistStartFixture(async () => ({
                ...playlistPlan,
                items: playlistPlan.items.map((item) =>
                    item.position === 0
                        ? { ...item, videoId: "other_id_11" }
                        : item,
                ),
            }));

            //when
            const response = await fixture.start({
                ...fixture.body,
                ...(kind === "unavailable"
                    ? {
                          items: [
                              {
                                  position: 1,
                                  videoId: playlistPlan.items[1]!.videoId,
                              },
                          ],
                      }
                    : {}),
            });

            //then
            expect(response.status).toBe(409);
            expect(
                fixture.playback.sessions.read(sessionRequest.guildId)!.state,
            ).toBe("idle");
            expect(fixture.playback.runs).toHaveLength(0);
        },
    );
    it("should_create_new_session_only_after_clean_stop_when_playlist_is_started_again", async () => {
        //given
        const fixture = await playlistStartFixture();
        const first = await fixture.start();
        const receipt = (await first.json()) as { sessionId: string };

        fixture.playback.sessions.stop(
            sessionRequest.guildId,
            receipt.sessionId,
        );
        await vi.waitFor(() =>
            expect(
                fixture.playback.sessions.read(sessionRequest.guildId)!
                    .cleanupComplete,
            ).toBe(true),
        );
        const terminal = fixture.playback.sessions.read(
            sessionRequest.guildId,
        )!;

        //when
        const response = await fixture.start({
            ...fixture.body,
            requestId: randomUUID(),
            expectedRevision: terminal.revision,
        });
        const second = (await response.json()) as { sessionId: string };

        //then
        expect(response.status).toBe(202);
        expect(second.sessionId).not.toBe(receipt.sessionId);
        expect(
            fixture.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(1);
    });
});

describe("playlist launch final mutation boundary", () => {
    it("should_forbid_launch_when_logout_occurs_during_final_access_check", async () => {
        //given
        const fixture = await playlistStartFixture();
        const access = deferred<PlaybackAccess>();
        const allowed = {
            status: "available" as const,
            canView: true,
            canConnect: true,
            actorVoiceChannelId: sessionRequest.voiceChannelId,
            botCanPlay: true,
        };

        releaseSourceReads.push(() => access.resolve(allowed));
        fixture.playback.check.mockImplementation(
            async (_guild, _actor, _channel, action) =>
                action === "start" ? access.promise : allowed,
        );
        const pending = fixture.start();

        await vi.waitFor(() =>
            expect(
                fixture.playback.check.mock.calls.some(
                    (args) => args[3] === "start",
                ),
            ).toBe(true),
        );

        //when
        fixture.store.logout(fixture.session.session);
        access.resolve(allowed);
        const response = await pending;

        //then
        expect(response.status).toBe(401);
        expect(
            fixture.playback.sessions.read(sessionRequest.guildId)!.state,
        ).toBe("idle");
        expect(fixture.playback.runs).toHaveLength(0);
    });
    it("should_forbid_new_playlist_when_previous_cleanup_is_incomplete", async () => {
        //given
        const fixture = await playlistStartFixture();

        fixture.playback.controls.cleanupComplete = false;
        fixture.playback.sessions.start(sessionRequest);
        await vi.waitFor(() => expect(fixture.playback.runs).toHaveLength(1));
        const sessionId = fixture.playback.sessions.read(
            sessionRequest.guildId,
        )!.sessionId!;

        fixture.playback.sessions.stop(sessionRequest.guildId, sessionId);
        await vi.waitFor(() =>
            expect(
                fixture.playback.sessions.read(sessionRequest.guildId)!
                    .cleanupComplete,
            ).toBe(false),
        );
        const before = fixture.playback.sessions.read(sessionRequest.guildId)!;

        //when
        const response = await fixture.start({
            ...fixture.body,
            expectedRevision: before.revision,
        });

        //then
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { code: "CLEANUP_INCOMPLETE" },
        });
        expect(fixture.playback.sessions.read(sessionRequest.guildId)).toEqual(
            before,
        );
        expect(fixture.playback.runs).toHaveLength(1);
    });
});

describe("bounded paginated playlist HTTP", () => {
    it("should_read_three_explicit_windows_and_start_all_150_occurrences_within_shared_quota", async () => {
        //given
        const fixture = await setup(async (_url, _signal, limit = 50) =>
            playlistWindowPlan(limit, limit, true),
        );

        fixture.playback.controls.autoPlaying = true;

        //when
        for (const limit of [50, 100, 150]) {
            const response = await fixture.post({ url: playlistUrl, limit });

            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({
                schema: 2,
                limit,
                hasMore: true,
            });
        }

        const before = fixture.playback.sessions.read(sessionRequest.guildId)!;
        const body = {
            requestId: randomUUID(),
            expectedRuntimeId: before.runtimeId,
            expectedRevision: before.revision,
            voiceChannelId: sessionRequest.voiceChannelId,
            url: playlistUrl,
            items: playlistWindowPlan(150).items.map(
                ({ position, videoId }) => ({ position, videoId }),
            ),
        };

        expect(Buffer.byteLength(JSON.stringify(body))).toBeGreaterThan(4096);
        expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThan(16 * 1024);
        const response = await fetch(
            fixture.origin +
                `/api/guilds/${sessionRequest.guildId}/playback/playlist`,
            {
                method: "POST",
                headers: fixture.headers,
                body: JSON.stringify(body),
            },
        );
        const receipt = (await response.json()) as { itemIds: string[] };
        const current = fixture.playback.sessions.read(sessionRequest.guildId)!;

        //then
        expect(response.status).toBe(202);
        expect(receipt.itemIds).toHaveLength(150);
        expect(new Set(receipt.itemIds).size).toBe(150);
        expect(receipt.itemIds).toEqual([
            current.currentItemId,
            ...current.upcoming.map((item) => item.itemId),
        ]);
        expect(current.upcoming).toHaveLength(149);
        expect(current.queueVersion).toBe(1);
        expect(fixture.read.mock.calls.map((args) => args[2])).toEqual([
            50, 100, 150, 150,
        ]);
        expect(fixture.playback.runs).toHaveLength(1);
    });
    it("should_append_150_items_atomically_and_replay_once_when_full_selection_spans_three_pages", async () => {
        //given
        const fixture = await batchFixture(async (_url, _signal, limit = 50) =>
            playlistWindowPlan(limit, limit),
        );
        const body = {
            ...fixture.body,
            items: playlistWindowPlan(150).items.map(
                ({ position, videoId }) => ({ position, videoId }),
            ),
        };

        //when
        const first = await fixture.batch(body);
        const receipt = (await first.json()) as {
            itemIds: string[];
            revision: number;
        };
        const repeated = await fixture.batch(body);
        const current = fixture.playback.sessions.read(sessionRequest.guildId)!;

        //then
        expect(first.status).toBe(201);
        expect(repeated.status).toBe(201);
        expect(await repeated.json()).toEqual(receipt);
        expect(current.upcoming).toHaveLength(150);
        expect(current.queueVersion).toBe(fixture.current.queueVersion + 1);
        expect(receipt.revision).toBe(fixture.current.revision + 1);
        expect(fixture.read.mock.calls.map((args) => args[2])).toEqual([
            150, 150,
        ]);
    });
    it("should_reject_entire_batch_when_selected_position_on_last_page_changed", async () => {
        //given
        const source = playlistWindowPlan(150, 150);
        const fixture = await batchFixture(async () => ({
            ...source,
            items: source.items.map((item) =>
                item.position === 149
                    ? { ...item, videoId: "different01" }
                    : item,
            ),
        }));
        const body = {
            ...fixture.body,
            items: source.items.map(({ position, videoId }) => ({
                position,
                videoId,
            })),
        };
        const before = fixture.playback.sessions.read(sessionRequest.guildId)!;

        //when
        const response = await fixture.batch(body);

        //then
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { code: "PLAYLIST_CHANGED" },
        });
        expect(fixture.playback.sessions.read(sessionRequest.guildId)).toEqual(
            before,
        );
    });
    it.each([null, 5, 0, 51, 151, "150", { page: 2 }])(
        "should_reject_before_source_when_preview_window_is_invalid_%#",
        async (limit) => {
            //given
            const fixture = await setup();

            //when
            const response = await fixture.post({ url: playlistUrl, limit });

            //then
            expect(response.status).toBe(400);
            expect(fixture.read).not.toHaveBeenCalled();
        },
    );
    it("should_reject_raw_provider_cursor_when_browser_requests_next_page", async () => {
        //given
        const fixture = await setup();

        //when
        const response = await fixture.post({
            url: playlistUrl,
            limit: 100,
            pageToken: "untrusted-cursor",
        });

        //then
        expect(response.status).toBe(400);
        expect(fixture.read).not.toHaveBeenCalled();
    });
    it("should_preserve_old_4k_budget_for_preview_and_ordinary_commands_when_playlist_bodies_expand", async () => {
        //given
        const fixture = await setup();

        //when
        const preview = await fixture.post({
            url: playlistUrl,
            padding: "x".repeat(5000),
        });
        const normal = await fetch(
            fixture.origin + `/api/guilds/${sessionRequest.guildId}/playback`,
            {
                method: "POST",
                headers: fixture.headers,
                body: JSON.stringify({
                    ...sessionRequest,
                    padding: "x".repeat(5000),
                }),
            },
        );

        //then
        expect(preview.status).toBe(413);
        expect(normal.status).toBe(413);
        expect(fixture.read).not.toHaveBeenCalled();
    });
    it.each(["start", "append"])(
        "should_reject_before_source_when_%s_body_exceeds_16k",
        async (kind) => {
            //given
            const fixture = await playlistStartFixture();
            const before = fixture.playback.sessions.read(
                sessionRequest.guildId,
            )!;
            const path =
                kind === "start"
                    ? `/api/guilds/${sessionRequest.guildId}/playback/playlist`
                    : `/api/guilds/${sessionRequest.guildId}/playback/${randomUUID()}/queue/playlist`;

            //when
            const response = await fetch(fixture.origin + path, {
                method: "POST",
                headers: fixture.headers,
                body: JSON.stringify({
                    ...fixture.body,
                    padding: "x".repeat(16 * 1024),
                }),
            });

            //then
            expect(response.status).toBe(413);
            expect(fixture.read).not.toHaveBeenCalled();
            expect(
                fixture.playback.sessions.read(sessionRequest.guildId),
            ).toEqual(before);
        },
    );
    it("should_refuse_oversized_preview_before_serializing_success_response", async () => {
        //given
        const source = playlistWindowPlan(150, 150);
        const fixture = await setup(async () => ({
            ...source,
            items: source.items.map((item) => ({
                ...item,
                title: "界".repeat(2048),
            })),
        }));

        //when
        const response = await fixture.post({ url: playlistUrl, limit: 150 });

        //then
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({
            error: { code: "PLAYLIST_RESPONSE_TOO_LARGE" },
        });
    });
});
