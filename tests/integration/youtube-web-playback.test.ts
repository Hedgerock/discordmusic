import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { createHttpServer } from "@discordmusic/app/create-http-server.js";
import { WebAuthRoutes } from "@discordmusic/adapters/http/web-auth-handler.js";
import { WebSessions } from "@discordmusic/adapters/auth/web-sessions.js";
import { YoutubeLibrary } from "@discordmusic/adapters/youtube/preview-library.js";
import { youtubeTrack } from "@discordmusic/adapters/youtube/source-metadata.js";
import type { YoutubePlan } from "@discordmusic/adapters/youtube/source-metadata.js";
import { parsePlayback } from "@discordmusic/web/lib/playback.js";
import { createWebPlayback } from "../support/web-playback.js";
import { deferred, sessionRequest } from "../support/session-fixture.js";
import {
    sourceUrl,
    youtubePlan,
    youtubeSelection,
} from "../support/youtube-plan.js";

async function setup(
    plan: YoutubePlan = youtubePlan(),
    verify?: ConstructorParameters<typeof YoutubeLibrary>[2],
) {
    const playback = createWebPlayback();
    const store = new WebSessions();
    const attempt = store.begin();

    store.claim(attempt.attempt.state, attempt.browser);
    const session = store.finish(attempt.attempt, {
        user: { id: sessionRequest.actorId, displayName: "Listener" },
        accessToken: "test-private-token",
        expiresAt: Date.now() + 600_000,
    });
    let now = 0;
    const read = vi.fn().mockResolvedValue(plan);
    const library = new YoutubeLibrary(read, () => now, verify);
    const publicOrigin = "http://127.0.0.1:3000";
    const routes = new WebAuthRoutes({
        config: {
            publicOrigin,
            clientId: "567890123456789012",
            clientSecret: "test-private-secret",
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
        playback: { ...playback.options, youtube: library },
    });
    const server = createHttpServer({ isReady: () => true }, routes);

    onTestFinished(async () => {
        await routes.close();
        await playback.sessions.close();
        server.closeAllConnections();

        if (server.listening) {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    }, 20000);
    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
    );
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const base = `/api/guilds/${sessionRequest.guildId}/playback`;
    const headers = {
        Cookie: `dm_session=${session.token}`,
        Origin: publicOrigin,
        "X-CSRF-Token": session.session.csrfToken,
        "Content-Type": "application/json",
    };
    const post = (path: string, body: unknown) =>
        fetch(origin + path, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
        });
    const preview = () =>
        post(base + "/playlist-preview", {
            url: sourceUrl,
            mode: plan.preview.kind,
            limit: plan.preview.limit,
        });
    const startBody = (previewId: string) => ({
        url: sourceUrl,
        previewId,
        items: youtubeSelection(plan),
        requestId: randomUUID(),
        voiceChannelId: sessionRequest.voiceChannelId,
        expectedRuntimeId: playback.sessions.read(sessionRequest.guildId)!
            .runtimeId,
        expectedRevision: playback.sessions.read(sessionRequest.guildId)!
            .revision,
    });

    return {
        playback,
        store,
        session,
        read,
        library,
        origin,
        base,
        headers,
        post,
        preview,
        startBody,
        expire: () => {
            now = 600_001;
        },
    };
}

describe("frozen YouTube source through HTTP admission", () => {
    it("should_start_previewed_radio_in_original_order_when_provider_changes_after_preview", async () => {
        //given
        const plan = youtubePlan();
        const app = await setup(plan);
        const response = await app.preview();

        expect(response.status).toBe(200);
        const preview = await response.json();

        app.read.mockResolvedValue({
            ...plan,
            tracks: [...plan.tracks].reverse(),
        });
        //when
        const started = await app.post(
            app.base + "/source",
            app.startBody(preview.previewId),
        );

        //then
        expect(started.status).toBe(202);
        expect(app.read).toHaveBeenCalledOnce();
        const snapshot = app.playback.sessions.read(sessionRequest.guildId)!;

        expect(snapshot.track).toEqual(plan.tracks[0]);
        expect(snapshot.upcoming.map((item) => item.trackReference)).toEqual([
            plan.tracks[1]!.trackReference,
        ]);
        expect(parsePlayback(snapshot).tracks).toEqual(plan.tracks);
    });
    it("should_replay_start_receipt_when_snapshot_has_expired_after_acceptance", async () => {
        //given
        const app = await setup();
        const preview = await (await app.preview()).json();
        const input = app.startBody(preview.previewId);
        const first = await app.post(app.base + "/source", input);
        const receipt = await first.json();

        //when
        app.expire();
        const repeated = await app.post(app.base + "/source", input);

        //then
        expect(repeated.status).toBe(202);
        expect(await repeated.json()).toEqual(receipt);
        expect(app.read).toHaveBeenCalledOnce();
        expect(
            app.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(1);
    });
    it("should_reject_new_start_when_snapshot_expires_before_first_admission", async () => {
        //given
        const app = await setup();
        const preview = await (await app.preview()).json();

        //when
        app.expire();
        const result = await app.post(
            app.base + "/source",
            app.startBody(preview.previewId),
        );

        //then
        expect(result.status).toBe(409);
        expect((await result.json()).error.code).toBe("SOURCE_PREVIEW_EXPIRED");
        expect(app.playback.sessions.read(sessionRequest.guildId)!.state).toBe(
            "idle",
        );
    });
    it("should_reject_tampered_card_without_changing_queue_when_selection_reuses_position", async () => {
        //given
        const app = await setup();
        const preview = await (await app.preview()).json();
        const input = app.startBody(preview.previewId);

        input.items[0]!.trackReference = `youtube:abcdefghijk:${"f".repeat(64)}`;
        //when
        const result = await app.post(app.base + "/source", input);

        //then
        expect(result.status).toBe(409);
        expect((await result.json()).error.code).toBe("PLAYLIST_CHANGED");
        expect(app.playback.sessions.read(sessionRequest.guildId)!.state).toBe(
            "idle",
        );
    });
    it("should_refuse_preview_before_source_when_access_is_denied", async () => {
        //given
        const app = await setup();

        app.playback.controls.read = false;
        //when
        const response = await app.preview();

        //then
        expect(response.status).toBe(403);
        expect(app.read).not.toHaveBeenCalled();
    });
    it("should_refuse_stale_access_after_source_read_without_starting_audio", async () => {
        //given
        const app = await setup();

        app.read.mockImplementation(async () => {
            app.playback.controls.read = false;

            return youtubePlan();
        });
        //when
        const response = await app.preview();

        //then
        expect(response.status).toBe(403);
        expect(app.playback.controls.starts).toBe(0);
    });
    it("should_discard_late_snapshot_when_logout_occurs_during_preview", async () => {
        //given
        const app = await setup();
        const pending = deferred<YoutubePlan>();

        app.read.mockReturnValue(pending.promise);
        const request = app.preview();

        await vi.waitFor(() => expect(app.read).toHaveBeenCalledOnce());
        //when
        app.store.logout(app.session.session);
        pending.resolve(youtubePlan());

        //then
        expect((await request).status).toBe(401);
        expect(app.playback.controls.starts).toBe(0);
    });
    it("should_refuse_final_start_when_actor_leaves_voice_after_preview", async () => {
        //given
        const app = await setup();
        const preview = await (await app.preview()).json();

        app.playback.controls.control = false;
        //when
        const result = await app.post(
            app.base + "/source",
            app.startBody(preview.previewId),
        );

        //then
        expect(result.status).toBe(403);
        expect(app.playback.sessions.read(sessionRequest.guildId)!.state).toBe(
            "idle",
        );
    });
    it("should_append_once_and_replay_receipt_after_expiry_when_current_session_is_unchanged", async () => {
        //given
        const app = await setup();

        app.playback.controls.autoPlaying = true;
        app.playback.sessions.start(sessionRequest);
        await vi.waitFor(() =>
            expect(
                app.playback.sessions.read(sessionRequest.guildId)!.state,
            ).toBe("playing"),
        );
        const preview = await (await app.preview()).json();
        const snapshot = app.playback.sessions.read(sessionRequest.guildId)!;
        const input = {
            url: sourceUrl,
            previewId: preview.previewId,
            requestId: randomUUID(),
            expectedQueueVersion: snapshot.queueVersion,
            items: youtubeSelection(youtubePlan()),
        };
        const path = `${app.base}/${snapshot.sessionId}/queue/source`;

        //when
        const first = await app.post(path, input);
        const receipt = await first.json();

        app.expire();
        const replay = await app.post(path, input);
        const denied = await app.post(path, {
            ...input,
            requestId: randomUUID(),
            expectedQueueVersion: app.playback.sessions.read(
                sessionRequest.guildId,
            )!.queueVersion,
        });

        //then
        expect(first.status).toBe(201);
        expect(replay.status).toBe(201);
        expect(await replay.json()).toEqual(receipt);
        expect((await denied.json()).error.code).toBe("SOURCE_PREVIEW_EXPIRED");
        expect(
            app.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(2);
    });
    it("should_start_150_distinct_cards_and_bound_snapshot_when_source_body_exceeds_old_16k_budget", async () => {
        //given
        const ids = Array.from(
            { length: 150 },
            (_, index) => `v${String(index).padStart(10, "0")}`,
        );
        const tracks = ids.map((videoId) =>
            youtubeTrack({
                videoId,
                title: "界".repeat(160),
                artist: "界".repeat(80),
                durationSeconds: 2,
            }),
        );
        const plan: YoutubePlan = {
            preview: {
                ...youtubePlan("playlist", ids).preview,
                limit: 150,
                items: tracks.map((track, position) => ({
                    position,
                    videoId: ids[position]!,
                    title: track.title,
                    status: "admitted",
                    trackReference: track.trackReference,
                })),
            },
            tracks,
        };
        const app = await setup(plan);
        const preview = await (await app.preview()).json();
        const body = app.startBody(preview.previewId);

        expect(Buffer.byteLength(JSON.stringify(body))).toBeGreaterThan(
            16 * 1024,
        );
        //when
        const started = await app.post(app.base + "/source", body);
        const result = await fetch(app.origin + app.base, {
            headers: app.headers,
        });
        const text = await result.text();

        //then
        expect(started.status).toBe(202);
        expect(result.status).toBe(200);
        expect(Buffer.byteLength(text)).toBeGreaterThan(128 * 1024);
        expect(Buffer.byteLength(text)).toBeLessThanOrEqual(512 * 1024);
        const snapshot = parsePlayback(JSON.parse(text));

        expect(snapshot.tracks).toHaveLength(150);
        expect(snapshot.upcoming).toHaveLength(149);
        expect(new Set(snapshot.upcoming.map((item) => item.itemId)).size).toBe(
            149,
        );
    });
    it("should_block_pending_import_and_exclude_bad_video_when_verified_through_http", async () => {
        //given
        const plan = youtubePlan("playlist");
        const app = await setup(plan, async (track) =>
            track === plan.tracks[1] ? "YOUTUBE_VIDEO_UNAVAILABLE" : undefined,
        );
        const preview = await (await app.preview()).json();
        //when / then
        const pending = await app.post(
            app.base + "/source",
            app.startBody(preview.previewId),
        );

        expect(pending.status).toBe(409);
        expect((await pending.json()).error.code).toBe(
            "SOURCE_PREVIEW_PENDING",
        );
        expect(app.playback.controls.starts).toBe(0);
        const response = await app.post(
            app.base + `/playlist-preview/${preview.previewId}/verify`,
            { url: sourceUrl },
        );

        expect(response.status).toBe(200);
        const final = await response.json();

        expect(final.verification).toEqual({
            checked: 2,
            total: 2,
            complete: true,
        });
        expect(final.items[1]).toMatchObject({
            status: "unavailable",
            code: "YOUTUBE_VIDEO_UNAVAILABLE",
        });
        const body = app.startBody(preview.previewId);

        body.items = body.items.slice(0, 1);
        expect((await app.post(app.base + "/source", body)).status).toBe(202);
        expect(
            app.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toEqual([]);
    });
});

describe("progressive import HTTP lifecycle", () => {
    async function progressive() {
        const plan = youtubePlan("playlist", [
            "abcdefghijk",
            "lmnopqrstuv",
            "zyxwvutsrqp",
            "12345678901",
            "22222222222",
            "33333333333",
        ]);
        const rest = deferred<void>();
        const app = await setup(plan, async (track, signal) => {
            if (plan.tracks.indexOf(track) >= 3) {
                await new Promise<void>((resolve, reject) => {
                    const abort = () => reject(signal.reason);

                    signal.addEventListener("abort", abort, { once: true });
                    void rest.promise
                        .then(resolve)
                        .finally(() =>
                            signal.removeEventListener("abort", abort),
                        );

                    if (signal.aborted) {
                        abort();
                    }
                });
            }
        });

        app.playback.controls.autoPlaying = true;
        const snapshot = app.playback.sessions.read(sessionRequest.guildId)!;
        const body = {
            requestId: randomUUID(),
            voiceChannelId: sessionRequest.voiceChannelId,
            url: sourceUrl,
            mode: "playlist",
            limit: 50,
            expectedRuntimeId: snapshot.runtimeId,
            expectedSessionId: snapshot.sessionId,
            expectedRevision: snapshot.revision,
        };
        const read = async () =>
            (
                await (
                    await fetch(app.origin + app.base + "/imports", {
                        headers: app.headers,
                    })
                ).json()
            ).operation;

        return { ...app, plan, rest, body, report: read };
    }
    it("should_continue_after_the_admitting_http_client_disconnects_and_replay_without_duplicates", async () => {
        //given
        const app = await progressive();
        const request = new AbortController();
        const admitted = await fetch(app.origin + app.base + "/imports", {
            method: "POST",
            headers: app.headers,
            body: JSON.stringify(app.body),
            signal: request.signal,
        });
        const accepted = await admitted.json();

        expect(admitted.status).toBe(202);
        //when
        request.abort();
        await vi.waitFor(async () =>
            expect((await app.report()).addedPositions).toEqual([0, 1, 2]),
        );

        //then
        expect(app.playback.sessions.read(sessionRequest.guildId)!.state).toBe(
            "playing",
        );
        expect((await app.post(app.base + "/imports", app.body)).status).toBe(
            202,
        );
        expect((await app.report()).id).toBe(accepted.operation.id);

        //when
        app.rest.resolve();
        await vi.waitFor(async () =>
            expect((await app.report()).state).toBe("completed"),
        );

        //then
        expect((await app.report()).addedPositions).toEqual([0, 1, 2, 3, 4, 5]);
        expect(
            app.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(5);
        expect(app.read).toHaveBeenCalledOnce();
    });
    it("should_cancel_remaining_work_on_logout_without_stopping_already_queued_audio", async () => {
        //given
        const app = await progressive();

        await app.post(app.base + "/imports", app.body);
        await vi.waitFor(async () =>
            expect((await app.report()).addedPositions).toHaveLength(3),
        );
        //when
        app.store.logout(app.session.session);
        app.rest.resolve();
        await new Promise<void>((resolve) => setTimeout(resolve, 40));

        //then
        expect(
            (
                await fetch(app.origin + app.base + "/imports", {
                    headers: app.headers,
                })
            ).status,
        ).toBe(401);
        expect(
            app.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(2);
        expect(app.playback.sessions.read(sessionRequest.guildId)!.state).toBe(
            "playing",
        );
    });
    it("should_require_csrf_and_reauthorize_cancel_then_preserve_the_inserted_prefix", async () => {
        //given
        const app = await progressive();
        const noCsrf = { ...app.headers, "X-CSRF-Token": "wrong" };

        //when
        const denied = await fetch(app.origin + app.base + "/imports", {
            method: "POST",
            headers: noCsrf,
            body: JSON.stringify(app.body),
        });

        //then
        expect(denied.status).toBe(403);
        expect(app.read).not.toHaveBeenCalled();
        await app.post(app.base + "/imports", app.body);
        await vi.waitFor(async () =>
            expect((await app.report()).addedPositions).toHaveLength(3),
        );
        const operation = await app.report();

        //when
        const cancelled = await app.post(
            app.base + "/imports/" + operation.id + "/cancel",
            {},
        );

        app.rest.resolve();
        await vi.waitFor(async () =>
            expect((await app.report()).state).toBe("cancelled"),
        );

        //then
        expect(cancelled.status).toBe(202);
        expect(
            app.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(2);
    });
});

describe("selected queue card through HTTP", () => {
    it("should_replay_activation_receipt_and_keep_other_occurrences_when_selected_from_pause", async () => {
        //given
        const plan = youtubePlan("playlist", [
            "abcdefghijk",
            "lmnopqrstuv",
            "zyxwvutsrqp",
            "12345678901",
        ]);
        const app = await setup(plan);

        app.playback.controls.autoPlaying = true;
        const preview = await (await app.preview()).json();

        expect(
            (
                await app.post(
                    app.base + "/source",
                    app.startBody(preview.previewId),
                )
            ).status,
        ).toBe(202);
        await vi.waitFor(() =>
            expect(
                app.playback.sessions.read(sessionRequest.guildId)!.state,
            ).toBe("playing"),
        );
        const origin = app.playback.sessions.read(sessionRequest.guildId)!;

        expect(
            app.playback.sessions.setPaused({
                ...sessionRequest,
                sessionId: origin.sessionId!,
                currentItemId: origin.currentItemId!,
                expectedControlVersion: origin.controlVersion,
                paused: true,
            }).status,
        ).toBe("applied");
        const paused = app.playback.sessions.read(sessionRequest.guildId)!;
        const selected = paused.upcoming[1]!.itemId;
        const body = {
            requestId: randomUUID(),
            itemId: selected,
            currentItemId: paused.currentItemId,
            expectedQueueVersion: paused.queueVersion,
            expectedControlVersion: paused.controlVersion,
        };
        const path = app.base + "/" + paused.sessionId + "/activate";

        //when
        const response = await app.post(path, body);
        const replay = await app.post(path, body);

        //then
        expect(response.status).toBe(202);
        expect(replay.status).toBe(202);
        expect(await replay.json()).toEqual(await response.json());
        await vi.waitFor(() =>
            expect(
                app.playback.sessions.read(sessionRequest.guildId)!.state,
            ).toBe("playing"),
        );
        const current = app.playback.sessions.read(sessionRequest.guildId)!;

        expect(current.currentItemId).toBe(selected);
        expect(current.upcoming.map((item) => item.itemId)).toEqual(
            paused.upcoming
                .filter((item) => item.itemId !== selected)
                .map((item) => item.itemId),
        );
        expect(current.history).toHaveLength(1);
        expect(current.pauseRequested).toBe(false);
        expect(app.playback.controls.starts).toBe(2);
    });
});
