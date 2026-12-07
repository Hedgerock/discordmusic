import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createHttpServer } from "@discordmusic/app/create-http-server.js";
import { WebAuthRoutes } from "@discordmusic/adapters/http/web-auth-handler.js";
import { WebSessions } from "@discordmusic/adapters/auth/web-sessions.js";
import type {
    PlaybackSession,
    SessionTrack,
} from "@discordmusic/core/model/playback-session.js";
import type { FeatureReading } from "@discordmusic/adapters/audio/audio-features.js";
import type { VisualizationEvent } from "@discordmusic/adapters/audio/visualization-event.js";
import { parsePlayback } from "@discordmusic/web/lib/playback.js";
import { createWebPlayback } from "../support/web-playback.js";
import {
    deferred,
    sessionRequest as request,
    sessionTrack,
} from "../support/session-fixture.js";

const opened: {
    server: Server;
    routes: WebAuthRoutes;
    playback: ReturnType<typeof createWebPlayback>;
}[] = [];

async function setup(
    options: {
        track?: SessionTrack;
        maxStreams?: number;
        userLimit?: number;
        expiresMs?: number;
        checkIntervalMs?: number;
        positionIntervalMs?: number;
        visualization?: (
            itemId: string,
            positionMs: number,
        ) => FeatureReading | undefined;
    } = {},
) {
    const playback = createWebPlayback(
        options.track,
        options.visualization ? { visualization: options.visualization } : {},
    );
    const store = new WebSessions();
    const attempt = store.begin();

    store.claim(attempt.attempt.state, attempt.browser);
    const session = store.finish(attempt.attempt, {
        user: { id: request.actorId, displayName: "Listener" },
        accessToken: "private-web-token",
        expiresAt: Date.now() + (options.expiresMs ?? 60_000),
    });
    const publicOrigin = "http://127.0.0.1:3000";
    const routes = new WebAuthRoutes({
        config: {
            publicOrigin,
            clientId: "567890123456789012",
            clientSecret: "private-secret",
            secureCookies: false,
        },
        configuredGuildIds: [request.guildId],
        store,
        provider: {
            authorizationUrl: () => "",
            exchange: async () => {
                throw new Error();
            },
            guildIds: async () => [request.guildId],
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
            checkIntervalMs: options.checkIntervalMs ?? 50,
            heartbeatMs: 20,
            positionIntervalMs: options.positionIntervalMs ?? 1000,
            ...(options.maxStreams ? { maxStreams: options.maxStreams } : {}),
            ...(options.userLimit ? { userLimit: options.userLimit } : {}),
        },
    });
    const server = createHttpServer({ isReady: () => true }, routes);

    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
    );
    opened.push({ server, routes, playback });
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const base = `/api/guilds/${request.guildId}/playback`;
    const headers = {
        Cookie: `dm_session=${session.token}`,
        Origin: publicOrigin,
        "X-CSRF-Token": session.session.csrfToken,
    };
    const get = (path = base, extra: RequestInit = {}) =>
        fetch(`${origin}${path}`, {
            ...extra,
            headers: { ...headers, ...extra.headers },
        });
    const post = (
        body: unknown,
        path = base,
        extra: Record<string, string> = {},
    ) =>
        fetch(`${origin}${path}`, {
            method: "POST",
            headers: {
                ...headers,
                "Content-Type": "application/json",
                ...extra,
            },
            body: JSON.stringify(
                /\/(pause|resume)$/.test(path) &&
                    body &&
                    typeof body === "object" &&
                    !Array.isArray(body)
                    ? {
                          ...body,
                          currentItemId: playback.sessions.read(request.guildId)
                              ?.currentItemId,
                      }
                    : body,
            ),
        });
    const body = {
        requestId: randomUUID(),
        voiceChannelId: request.voiceChannelId,
        trackReference: request.trackReference,
    };

    return {
        ...playback,
        origin,
        base,
        headers,
        body,
        get,
        post,
        store,
        session,
        routes,
    };
}
async function stream(response: Response) {
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const reader = response.body!.getReader();
    let buffer = "";
    const decoder = new TextDecoder();

    return {
        reader,
        next: async <T = PlaybackSession>(
            type = "playback",
        ): Promise<T | null> => {
            while (true) {
                const boundary = buffer.indexOf("\n\n");

                if (boundary !== -1) {
                    const event = buffer.slice(0, boundary);

                    buffer = buffer.slice(boundary + 2);
                    const data = event
                        .split("\n")
                        .find((line) => line.startsWith("data: "));

                    if (data && event.includes("event: " + type + "\n")) {
                        return JSON.parse(data.slice(6)) as T;
                    }

                    continue;
                }

                const chunk = await reader.read();

                if (chunk.done) {
                    return null;
                }

                buffer += decoder.decode(chunk.value, { stream: true });
            }
        },
    };
}
describe("authenticated playback HTTP and SSE", () => {
    afterEach(async () => {
        for (const entry of opened.splice(0)) {
            await entry.routes.close();
            await entry.playback.sessions.close();
            entry.server.closeAllConnections();
            await new Promise<void>((resolve, reject) =>
                entry.server.close((error) =>
                    error ? reject(error) : resolve(),
                ),
            );
        }
    });

    const visualization = (
        itemId: string,
        positionMs: number,
    ): FeatureReading => ({
        itemId,
        status: "ready",
        reason: null,
        frame: {
            sequence: Math.floor(positionMs / 100),
            positionMs: Math.floor(positionMs / 100) * 100,
            playbackPositionMs: positionMs,
            rms: 80,
            peak: 120,
            bands: Array(16).fill(90),
        },
    });

    it("should_deliver_150_entries_through_http_and_sse_when_last_slot_is_filled", async () => {
        //given
        const app = await setup({
            checkIntervalMs: 20_000,
            track: {
                ...sessionTrack,
                title: "\u0001".repeat(256),
                artist: "\u0001".repeat(256),
                attribution: "\u0001".repeat(4096),
            },
        });

        expect((await app.post(app.body)).status).toBe(202);
        const first = app.sessions.read(request.guildId)!;

        for (let index = 0; index < 149; index++) {
            expect(
                app.sessions.mutateQueue({
                    ...request,
                    sessionId: first.sessionId!,
                    action: "add",
                    requestId: randomUUID(),
                    expectedQueueVersion: app.sessions.read(request.guildId)!
                        .queueVersion,
                    trackReference: request.trackReference,
                }).status,
            ).toBe("applied");
        }

        const events = await stream(await app.get(`${app.base}/events`));

        expect((await events.next())?.upcoming).toHaveLength(149);
        const path = `${app.base}/${first.sessionId}/queue/items`;

        //when
        const added = await app.post(
            {
                requestId: randomUUID(),
                expectedQueueVersion: app.sessions.read(request.guildId)!
                    .queueVersion,
                trackReference: request.trackReference,
            },
            path,
        );
        const event = await events.next();
        const http = await app.get();
        const payload = await http.text();
        const snapshot = parsePlayback(JSON.parse(payload));
        const before = app.sessions.read(request.guildId);
        const overflow = await app.post(
            {
                requestId: randomUUID(),
                expectedQueueVersion: before!.queueVersion,
                trackReference: request.trackReference,
            },
            path,
        );

        //then
        expect(added.status).toBe(201);
        expect(http.status).toBe(200);
        expect(Buffer.byteLength(payload, "utf8")).toBeGreaterThan(64 * 1024);
        expect(Buffer.byteLength(payload, "utf8")).toBeLessThanOrEqual(
            128 * 1024,
        );
        expect(snapshot.upcoming).toHaveLength(150);
        expect(parsePlayback(event).upcoming).toEqual(snapshot.upcoming);
        expect(overflow.status).toBe(409);
        expect(await overflow.json()).toMatchObject({
            error: { code: "QUEUE_FULL" },
        });
        expect(app.sessions.read(request.guildId)).toBe(before);
        await events.reader.cancel();
    });
    it("should_deliver_only_public_bound_frames_without_per_frame_access_checks_when_http_stream_is_authorized", async () => {
        //given
        const app = await setup({ visualization, checkIntervalMs: 20000 });

        app.controls.autoPlaying = true;
        await app.post(app.body);
        app.controls.positionMs = 1050;
        const events = await stream(await app.get(`${app.base}/events`));
        const snapshot = (await events.next())!;
        const checks = app.check.mock.calls.length;
        //when
        const first = (await events.next<VisualizationEvent>("visualization"))!;

        app.controls.positionMs = 1250;
        const second =
            (await events.next<VisualizationEvent>("visualization"))!;

        //then
        expect(first).toMatchObject({
            runtimeId: snapshot.runtimeId,
            guildId: snapshot.guildId,
            sessionId: snapshot.sessionId,
            currentItemId: snapshot.currentItemId,
            revision: snapshot.revision,
            status: "ready",
            frame: { sequence: 10, positionMs: 1000, playbackPositionMs: 1050 },
        });
        expect(second.frame?.sequence).toBe(12);
        expect(app.check).toHaveBeenCalledTimes(checks);
        expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThanOrEqual(
            1024,
        );
        expect(JSON.stringify(first)).not.toMatch(
            /private-|mediaUrl|accessToken|samples|pcm/i,
        );
    });

    it("should_reset_feature_sequence_for_next_item_and_close_only_subscription_when_logged_out", async () => {
        //given
        const app = await setup({ visualization, checkIntervalMs: 20000 });

        app.controls.autoPlaying = true;
        await app.post(app.body);
        const initial = app.sessions.read(request.guildId)!;
        const prefix = `${app.base}/${initial.sessionId}`;

        await app.post(
            {
                requestId: randomUUID(),
                expectedQueueVersion: initial.queueVersion,
                trackReference: request.trackReference,
            },
            `${prefix}/queue/items`,
        );
        app.controls.positionMs = 1050;
        const events = await stream(await app.get(`${app.base}/events`));

        await events.next();
        const first = (await events.next<VisualizationEvent>("visualization"))!;

        //when
        expect(
            (
                await app.post(
                    {
                        requestId: randomUUID(),
                        currentItemId: initial.currentItemId,
                        expectedQueueVersion: app.sessions.read(
                            request.guildId,
                        )!.queueVersion,
                        expectedControlVersion: initial.controlVersion,
                    },
                    `${prefix}/next`,
                )
            ).status,
        ).toBe(202);
        await vi.waitFor(() => expect(app.runs).toHaveLength(2));
        app.controls.positionMs = 900;
        let next: VisualizationEvent | null;

        do {
            next = await events.next<VisualizationEvent>("visualization");
        } while (
            next &&
            (next.currentItemId === first.currentItemId ||
                next.status !== "ready")
        );

        //then
        expect(next).toMatchObject({
            currentItemId: app.sessions.read(request.guildId)!.currentItemId,
            frame: { sequence: 9 },
        });
        expect(next?.currentItemId).not.toBe(first.currentItemId);
        const stops = app.controls.stops;

        expect((await app.post({}, "/auth/logout")).status).toBe(204);
        expect(
            await events.next<VisualizationEvent>("visualization"),
        ).toBeNull();
        expect(app.controls.stops).toBe(stops);
        expect(app.sessions.read(request.guildId)?.state).toBe("playing");
        expect((await app.get(`${app.base}/events`)).status).toBe(401);
    });

    it("should_stop_features_and_preserve_audio_when_http_read_access_is_revoked", async () => {
        //given
        const app = await setup({ visualization, checkIntervalMs: 30 });

        app.controls.autoPlaying = true;
        await app.post(app.body);
        app.controls.positionMs = 1050;
        const events = await stream(await app.get(`${app.base}/events`));

        await events.next();
        expect(
            (await events.next<VisualizationEvent>("visualization"))?.status,
        ).toBe("ready");
        //when
        app.controls.read = false;
        //then
        expect(
            await events.next<VisualizationEvent>("visualization"),
        ).toBeNull();
        expect(app.sessions.read(request.guildId)?.state).toBe("playing");
        expect(app.controls.stops).toBe(0);
        expect((await app.get(`${app.base}/events`)).status).toBe(403);
    });

    it("should_share_order_and_cache_exact_receipts_when_queue_is_edited", async () => {
        //given
        const app = await setup();

        app.controls.autoPlaying = true;
        await app.post(app.body);
        const initial = app.sessions.read(request.guildId)!;
        const prefix = `${app.base}/${initial.sessionId}`;
        const add = {
            requestId: randomUUID(),
            expectedQueueVersion: initial.queueVersion,
            trackReference: request.trackReference,
        };
        //when
        const firstResponse = await app.post(add, `${prefix}/queue/items`);
        const first = (await firstResponse.json()) as { itemId: string };
        const repeat = await app.post(add, `${prefix}/queue/items`);
        const second = (await (
            await app.post(
                {
                    ...add,
                    requestId: randomUUID(),
                    expectedQueueVersion: app.sessions.read(request.guildId)!
                        .queueVersion,
                },
                `${prefix}/queue/items`,
            )
        ).json()) as { itemId: string };
        const move = {
            requestId: randomUUID(),
            expectedQueueVersion: app.sessions.read(request.guildId)!
                .queueVersion,
            beforeItemId: first.itemId,
        };
        const moved = await app.post(
            move,
            `${prefix}/queue/items/${second.itemId}/move`,
        );

        //then
        expect(firstResponse.status).toBe(201);
        expect(repeat.status).toBe(201);
        expect(await repeat.json()).toEqual(first);
        expect(first.itemId).not.toBe(second.itemId);
        expect(moved.status).toBe(200);
        expect(
            app.sessions.read(request.guildId)!.upcoming.map((x) => x.itemId),
        ).toEqual([second.itemId, first.itemId]);
        expect(
            (
                await app.post(
                    move,
                    `${prefix}/queue/items/${second.itemId}/move`,
                )
            ).status,
        ).toBe(200);
        const removed = await app.get(`${prefix}/queue/items/${first.itemId}`, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                requestId: randomUUID(),
                expectedQueueVersion: app.sessions.read(request.guildId)!
                    .queueVersion,
            }),
        });

        expect(removed.status).toBe(200);
        expect(
            app.sessions.read(request.guildId)!.upcoming.map((x) => x.itemId),
        ).toEqual([second.itemId]);
        expect(app.controls.starts).toBe(1);
    });
    it("should_reject_stale_reorder_without_overwriting_another_tab", async () => {
        //given
        const app = await setup();

        await app.post(app.body);
        const initial = app.sessions.read(request.guildId)!;
        const path = `${app.base}/${initial.sessionId}/queue/items`;
        const first = (await (
            await app.post(
                {
                    requestId: randomUUID(),
                    expectedQueueVersion: initial.queueVersion,
                    trackReference: request.trackReference,
                },
                path,
            )
        ).json()) as { itemId: string };
        //when
        const stale = await app.post(
            {
                requestId: randomUUID(),
                expectedQueueVersion: initial.queueVersion,
                beforeItemId: null,
            },
            `${path}/${first.itemId}/move`,
        );

        //then
        expect(stale.status).toBe(409);
        expect(await stale.json()).toMatchObject({
            error: { code: "STALE_QUEUE" },
        });
        expect(app.sessions.read(request.guildId)!.upcoming).toHaveLength(1);
    });
    it("should_address_current_occurrence_when_next_previous_and_pause_race", async () => {
        //given
        const app = await setup();

        app.controls.autoPlaying = true;
        await app.post(app.body);
        let current = app.sessions.read(request.guildId)!;
        const prefix = `${app.base}/${current.sessionId}`;

        await app.post(
            {
                requestId: randomUUID(),
                expectedQueueVersion: current.queueVersion,
                trackReference: request.trackReference,
            },
            `${prefix}/queue/items`,
        );
        current = app.sessions.read(request.guildId)!;
        //when
        const next = await app.post(
            {
                requestId: randomUUID(),
                expectedQueueVersion: current.queueVersion,
                expectedControlVersion: current.controlVersion,
                currentItemId: current.currentItemId,
            },
            `${prefix}/next`,
        );

        await vi.waitFor(() =>
            expect(app.sessions.read(request.guildId)?.state).toBe("playing"),
        );
        const stalePause = await fetch(`${app.origin}${prefix}/pause`, {
            method: "POST",
            headers: { ...app.headers, "Content-Type": "application/json" },
            body: JSON.stringify({
                expectedControlVersion: current.controlVersion,
                currentItemId: current.currentItemId,
            }),
        });

        //then
        expect(next.status).toBe(202);
        expect(stalePause.status).toBe(409);
        expect(app.controls.pauses).toBe(0);
        const selected = app.sessions.read(request.guildId)!;

        expect(selected.currentItemId).not.toBe(current.currentItemId);
        expect(selected.history[0]?.outcome).toBe("skipped");
        const previous = await app.post(
            {
                requestId: randomUUID(),
                expectedQueueVersion: selected.queueVersion,
                expectedControlVersion: selected.controlVersion,
                currentItemId: selected.currentItemId,
            },
            `${prefix}/previous`,
        );

        expect(previous.status).toBe(202);
        await vi.waitFor(() =>
            expect(app.sessions.read(request.guildId)?.state).toBe("playing"),
        );
        expect(app.sessions.read(request.guildId)!.history).toEqual([]);
        expect(app.sessions.read(request.guildId)!.upcoming).toHaveLength(1);
    });
    it("should_require_csrf_origin_and_membership_when_delete_mutates_queue", async () => {
        //given
        const app = await setup();

        await app.post(app.body);
        const current = app.sessions.read(request.guildId)!;
        const prefix = `${app.base}/${current.sessionId}`;
        const added = (await (
            await app.post(
                {
                    requestId: randomUUID(),
                    expectedQueueVersion: current.queueVersion,
                    trackReference: request.trackReference,
                },
                `${prefix}/queue/items`,
            )
        ).json()) as { itemId: string };
        const path = `${prefix}/queue/items/${added.itemId}`;
        const input = {
            requestId: randomUUID(),
            expectedQueueVersion: app.sessions.read(request.guildId)!
                .queueVersion,
        };
        const deleting = (headers: Record<string, string>) =>
            app.get(path, {
                method: "DELETE",
                headers: { "Content-Type": "application/json", ...headers },
                body: JSON.stringify(input),
            });

        //when & then
        expect((await deleting({ "X-CSRF-Token": "wrong" })).status).toBe(403);
        expect(
            (await deleting({ Origin: "https://untrusted.example" })).status,
        ).toBe(403);
        app.controls.control = false;
        expect((await deleting({})).status).toBe(403);
        expect(app.sessions.read(request.guildId)!.upcoming).toHaveLength(1);
    });
    it("should_not_mutate_queue_when_logout_finishes_during_fresh_authorization", async () => {
        //given
        const app = await setup();

        await app.post(app.body);
        const current = app.sessions.read(request.guildId)!;
        const access = deferred<Awaited<ReturnType<typeof app.check>>>();

        app.check.mockClear();
        app.check.mockReturnValueOnce(access.promise);
        const sending = app.post(
            {
                requestId: randomUUID(),
                expectedQueueVersion: current.queueVersion,
                trackReference: request.trackReference,
            },
            `${app.base}/${current.sessionId}/queue/items`,
        );

        await vi.waitFor(() => expect(app.check).toHaveBeenCalled());
        //when
        app.store.logout(app.session.session);
        access.resolve({
            status: "available",
            canView: true,
            canConnect: true,
            botCanPlay: true,
            actorVoiceChannelId: request.voiceChannelId,
        });
        //then
        expect((await sending).status).toBe(401);
        expect(app.sessions.read(request.guildId)!.upcoming).toEqual([]);
    });
    it("should_reject_pause_without_item_id_before_audio_effects", async () => {
        //given
        const app = await setup();

        app.controls.autoPlaying = true;
        await app.post(app.body);
        const current = app.sessions.read(request.guildId)!;
        //when
        const response = await fetch(
            `${app.origin}${app.base}/${current.sessionId}/pause`,
            {
                method: "POST",
                headers: { ...app.headers, "Content-Type": "application/json" },
                body: JSON.stringify({
                    expectedControlVersion: current.controlVersion,
                }),
            },
        );

        //then
        expect(response.status).toBe(400);
        expect(app.controls.pauses).toBe(0);
    });
    it("should_pause_resume_and_reject_stale_control_when_tabs_share_one_session", async () => {
        //given
        const app = await setup();

        app.controls.autoPlaying = true;
        const { sessionId } = (await (await app.post(app.body)).json()) as {
            sessionId: string;
        };
        const events = await stream(await app.get(`${app.base}/events`));

        await events.next();
        const pause = `${app.base}/${sessionId}/pause`;
        const resume = `${app.base}/${sessionId}/resume`;

        app.controls.positionMs = 12_000;
        //when
        const paused = await app.post({ expectedControlVersion: 0 }, pause);
        const repeated = await app.post({ expectedControlVersion: 0 }, pause);

        //then
        expect(paused.status).toBe(200);
        expect(await paused.json()).toMatchObject({
            snapshot: {
                state: "paused",
                controlVersion: 1,
                positionMs: 12_000,
            },
        });
        expect(repeated.status).toBe(200);
        expect((await events.next())?.state).toBe("paused");
        expect(
            (await app.post({ expectedControlVersion: 1 }, resume)).status,
        ).toBe(200);
        expect((await events.next())?.state).toBe("playing");
        const stale = await app.post({ expectedControlVersion: 0 }, pause);

        expect(stale.status).toBe(409);
        expect(await stale.json()).toMatchObject({
            error: { code: "STALE_CONTROL" },
        });
        expect(app.controls).toMatchObject({
            starts: 1,
            stops: 0,
            pauses: 1,
            resumes: 1,
        });
    });
    it.each([
        {},
        { expectedControlVersion: -1 },
        { expectedControlVersion: 0.5 },
        { expectedControlVersion: "0" },
        { expectedControlVersion: 0, actorId: "private" },
    ])(
        "should_validate_pause_body_before_effects_when_contract_is_invalid_%s",
        async (body) => {
            //given
            const app = await setup();

            app.controls.autoPlaying = true;
            const { sessionId } = (await (await app.post(app.body)).json()) as {
                sessionId: string;
            };

            app.check.mockClear();
            //when
            const response = await app.post(
                body,
                `${app.base}/${sessionId}/pause`,
            );

            //then
            expect(response.status).toBe(400);
            expect(app.controls.pauses).toBe(0);
            expect(app.check).not.toHaveBeenCalled();
        },
    );
    it("should_require_origin_csrf_and_fresh_channel_membership_when_pausing", async () => {
        //given
        const app = await setup();

        app.controls.autoPlaying = true;
        const { sessionId } = (await (await app.post(app.body)).json()) as {
            sessionId: string;
        };
        const pause = `${app.base}/${sessionId}/pause`;
        const input = { expectedControlVersion: 0 };

        //when & then
        expect(
            (
                await app.post(input, pause, {
                    Origin: "https://untrusted.example",
                })
            ).status,
        ).toBe(403);
        expect(
            (await app.post(input, pause, { "X-CSRF-Token": "invalid" }))
                .status,
        ).toBe(403);
        app.controls.control = false;
        expect((await app.post(input, pause)).status).toBe(403);
        expect(app.controls.pauses).toBe(0);
        expect(app.sessions.read(request.guildId)?.state).toBe("playing");
    });
    it("should_keep_pause_closed_when_logout_finishes_before_a_slow_access_check", async () => {
        //given
        const app = await setup();

        app.controls.autoPlaying = true;
        const { sessionId } = (await (await app.post(app.body)).json()) as {
            sessionId: string;
        };
        const access = deferred<Awaited<ReturnType<typeof app.check>>>();

        app.check.mockClear();
        app.check.mockReturnValueOnce(access.promise);
        const sending = app.post(
            { expectedControlVersion: 0 },
            `${app.base}/${sessionId}/pause`,
        );

        await vi.waitFor(() => expect(app.check).toHaveBeenCalled());
        //when
        app.store.logout(app.session.session);
        access.resolve({
            status: "available",
            canView: true,
            canConnect: true,
            botCanPlay: true,
            actorVoiceChannelId: request.voiceChannelId,
        });
        //then
        expect((await sending).status).toBe(401);
        expect(app.controls.pauses).toBe(0);
    });
    it("should_send_only_clock_fields_without_sdk_rechecks_when_audio_advances", async () => {
        //given
        const app = await setup({
            positionIntervalMs: 10,
            checkIntervalMs: 60_000,
        });

        app.controls.autoPlaying = true;
        await app.post(app.body);
        const events = await stream(await app.get(`${app.base}/events`));
        const current = (await events.next())!;
        const checks = app.check.mock.calls.length;

        //when & then
        for (const positionMs of [1_000, 2_000, 3_000]) {
            app.controls.positionMs = positionMs;
            expect(await events.next("position")).toEqual({
                runtimeId: current.runtimeId,
                guildId: current.guildId,
                sessionId: current.sessionId,
                currentItemId: current.currentItemId,
                revision: current.revision,
                positionMs,
            });
        }

        expect(app.check).toHaveBeenCalledTimes(checks);
        await app.post({}, "/auth/logout");
        app.controls.positionMs = 4_000;
        expect(await events.next("position")).toBeNull();
    });
    it("should_suspend_clock_until_authorization_finishes_when_revision_changes", async () => {
        //given
        const app = await setup({
            positionIntervalMs: 5,
            checkIntervalMs: 60_000,
        });

        await app.post(app.body);
        const events = await stream(await app.get(`${app.base}/events`));

        await events.next();
        const access = deferred<Awaited<ReturnType<typeof app.check>>>();

        app.check.mockReturnValueOnce(access.promise);
        app.runs[0]!.state("playing");
        app.controls.positionMs = 9_000;
        let arrived = false;
        const next = events.next("position").then((value) => {
            arrived = true;

            return value;
        });

        //when
        await new Promise((resolve) => setTimeout(resolve, 40));
        //then
        expect(arrived).toBe(false);
        access.resolve({ status: "rejected", code: "FORBIDDEN" });
        expect(await next).toBeNull();
    });

    it("should_admit_once_and_report_lifecycle_when_start_and_stop_are_requested", async () => {
        //given
        const app = await setup();
        const events = await stream(await app.get(`${app.base}/events`));

        expect((await events.next())?.state).toBe("idle");
        //when
        const first = await app.post(app.body);
        const accepted = (await first.json()) as {
            sessionId: string;
            requestId: string;
        };
        const repeat = await app.post(app.body);

        //then
        expect(first.status).toBe(202);
        expect(await repeat.json()).toEqual(accepted);
        expect(app.controls.starts).toBe(1);
        expect((await events.next())?.state).toBe("starting");
        app.runs[0]!.state("playing");
        expect((await events.next())?.state).toBe("playing");
        const stopped = await app.post(
            {},
            `${app.base}/${accepted.sessionId}/stop`,
        );

        expect(stopped.status).toBe(202);
        await vi.waitFor(() =>
            expect(app.sessions.read(request.guildId)?.state).toBe("stopped"),
        );
        expect((await app.get()).status).toBe(200);
        expect(
            (await app.post({}, `${app.base}/${accepted.sessionId}/stop`))
                .status,
        ).toBe(200);
        expect(app.controls.stops).toBe(1);
    });
    it("should_reject_concurrent_start_and_conflicting_key_without_replacing_music", async () => {
        //given
        const app = await setup();
        //when
        const secondBody = { ...app.body, requestId: randomUUID() };
        const responses = await Promise.all([
            app.post(app.body),
            app.post(secondBody),
        ]);

        //then
        expect(responses.map((response) => response.status).sort()).toEqual([
            202, 409,
        ]);
        expect(app.controls.starts).toBe(1);
        const acceptedBody =
            responses[0]!.status === 202 ? app.body : secondBody;

        expect(
            (
                await app.post({
                    ...acceptedBody,
                    voiceChannelId: "678901234567890123",
                })
            ).status,
        ).toBe(409);
    });
    it.each([
        { extra: "userId" },
        { voiceChannelId: "not-an-id" },
        { requestId: "not-a-uuid" },
        { trackReference: "https://untrusted.example/audio" },
    ])(
        "should_reject_invalid_body_before_effects_when_contract_is_violated",
        async (change) => {
            //given
            const app = await setup();
            //when
            const response = await app.post({ ...app.body, ...change });

            //then
            expect(response.status).toBe(400);
            expect(app.controls.starts).toBe(0);
            expect(app.check).not.toHaveBeenCalled();
        },
    );
    it("should_require_session_origin_and_csrf_before_control", async () => {
        //given
        const app = await setup();
        //when
        const anonymous = await fetch(`${app.origin}${app.base}`, {
            method: "POST",
        });
        const origin = await app.post(app.body, app.base, {
            Origin: "http://untrusted.example",
        });
        const csrf = await app.post(app.body, app.base, {
            "X-CSRF-Token": "wrong",
        });

        //then
        expect([anonymous.status, origin.status, csrf.status]).toEqual([
            401, 403, 403,
        ]);
        expect(app.controls.starts).toBe(0);
    });
    it("should_reject_oversized_or_non_json_body_before_registration", async () => {
        //given
        const app = await setup();
        //when
        const large = await app.post({
            ...app.body,
            ignored: "x".repeat(4096),
        });
        const wrongType = await app.post(app.body, app.base, {
            "Content-Type": "text/plain",
        });

        //then
        expect(large.status).toBe(413);
        expect(wrongType.status).toBe(400);
        expect(app.controls.starts).toBe(0);
    });
    it("should_recheck_actor_and_preserve_current_session_when_stop_is_stale", async () => {
        //given
        const app = await setup();
        const accepted = (await (await app.post(app.body)).json()) as {
            sessionId: string;
        };

        app.controls.control = false;
        //when
        const denied = await app.post(
            {},
            `${app.base}/${accepted.sessionId}/stop`,
        );
        const stale = await app.post({}, `${app.base}/${randomUUID()}/stop`);

        //then
        expect(denied.status).toBe(403);
        expect(stale.status).toBe(409);
        expect(app.controls.stops).toBe(0);
    });
    it("should_close_stream_and_preserve_music_when_logout_revokes_session", async () => {
        //given
        const app = await setup();

        await app.post(app.body);
        const events = await stream(await app.get(`${app.base}/events`));

        await events.next();
        //when
        const logout = await app.post({}, "/auth/logout");

        //then
        expect(logout.status).toBe(204);
        expect(await events.next()).toBeNull();
        expect(app.controls.stops).toBe(0);
        expect((await app.get()).status).toBe(401);
    });
    it("should_close_subscription_before_new_data_when_read_access_is_revoked", async () => {
        //given
        const app = await setup();
        const events = await stream(await app.get(`${app.base}/events`));

        await events.next();
        //when
        app.controls.read = false;
        //then
        expect(await events.next()).toBeNull();
        expect((await app.get()).status).toBe(403);
    });
    it("should_close_stream_when_session_expires_without_another_request", async () => {
        //given
        const app = await setup({ expiresMs: 1000 });
        const events = await stream(await app.get(`${app.base}/events`));

        await events.next();
        //when & then
        expect(await events.next()).toBeNull();
        expect((await app.get()).status).toBe(401);
    });
    it("should_keep_registration_closed_when_logout_happens_during_access_check", async () => {
        //given
        const app = await setup();
        const access = deferred<Awaited<ReturnType<typeof app.check>>>();

        app.check.mockReturnValueOnce(access.promise);
        const sending = app.post(app.body);

        await vi.waitFor(() => expect(app.check).toHaveBeenCalled());
        //when
        app.store.logout(app.session.session);
        access.resolve({
            status: "available",
            actorVoiceChannelId: request.voiceChannelId,
            canView: true,
            canConnect: true,
            botCanPlay: true,
        });
        //then
        expect((await sending).status).toBe(401);
        expect(app.controls.starts).toBe(0);
    });
    it("should_bound_subscriptions_and_command_rate_without_evicting_streams", async () => {
        //given
        const app = await setup({ maxStreams: 1, userLimit: 1 });
        const events = await stream(await app.get(`${app.base}/events`));

        await events.next();
        //when
        const extra = await app.get(`${app.base}/events`);
        const first = await app.post(app.body);
        const limited = await app.post(app.body);

        //then
        expect(extra.status).toBe(503);
        expect(first.status).toBe(202);
        expect(limited.status).toBe(429);
        expect(limited.headers.get("retry-after")).toBe("60");
        expect((await events.next())?.state).toBe("starting");
    });
    it("should_report_source_failure_and_incomplete_cleanup_as_snapshots", async () => {
        //given
        const app = await setup();

        app.controls.sourceFailure = true;
        //when
        expect((await app.post(app.body)).status).toBe(202);
        //then
        await vi.waitFor(() =>
            expect(app.sessions.read(request.guildId)?.error?.code).toBe(
                "SOURCE_UNAVAILABLE",
            ),
        );
        expect(await (await app.get()).json()).toMatchObject({
            state: "failed",
            cleanupComplete: true,
        });
        app.controls.sourceFailure = false;
        app.controls.cleanupComplete = false;
        const second = (await (
            await app.post({ ...app.body, requestId: randomUUID() })
        ).json()) as {
            sessionId: string;
        };

        await app.post({}, `${app.base}/${second.sessionId}/stop`);
        await vi.waitFor(() =>
            expect(app.sessions.read(request.guildId)?.cleanupComplete).toBe(
                false,
            ),
        );
        expect(
            (await app.post({ ...app.body, requestId: randomUUID() })).status,
        ).toBe(409);
    });
    it("should_limit_catalog_and_snapshot_to_public_fields", async () => {
        //given
        const app = await setup();
        //when
        const catalog = await app.get("/api/catalog");
        const snapshot = await app.get();

        //then
        expect(await catalog.json()).toEqual({ tracks: [app.options.track] });
        expect(snapshot.headers.get("cache-control")).toBe("no-store");
        expect(JSON.stringify(await snapshot.json())).not.toMatch(
            /private-|accessToken|cause|ffmpeg/i,
        );
        expect(
            (await app.get("/api/guilds/789012345678901234/playback")).status,
        ).toBe(404);
    });
});
