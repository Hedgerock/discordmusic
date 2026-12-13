import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createHttpServer } from "@discordmusic/app/create-http-server.js";
import { WebAuthRoutes } from "@discordmusic/adapters/http/web-auth-handler.js";
import { WebSessions } from "@discordmusic/adapters/auth/web-sessions.js";
import { parsePlayback } from "@discordmusic/web/lib/playback.js";
import type { BrowserPlayback } from "@discordmusic/web/lib/playback.js";
import { createWebPlayback } from "../support/web-playback.js";
import {
    sessionRequest as request,
    sessionTrack,
} from "../support/session-fixture.js";

const otherActor = "456789012345678902";
const otherGuild = "123456789012345679";
const cleanups: (() => Promise<void>)[] = [];

async function fixture() {
    const app = createWebPlayback(sessionTrack, {
        guildIds: [request.guildId, otherGuild],
    });

    app.controls.autoPlaying = true;
    const denied = new Set<string>();

    app.check.mockImplementation(async (_guild, actor, channel) => ({
        status: "available",
        canView: true,
        canConnect: true,
        botCanPlay: true,
        actorVoiceChannelId: denied.has(actor) ? null : channel,
        actorDisplayName:
            actor === otherActor ? "Second nickname" : "First nickname",
    }));
    const store = new WebSessions();
    const login = (actor: string) => {
        const attempt = store.begin();

        store.claim(attempt.attempt.state, attempt.browser);

        return store.finish(attempt.attempt, {
            user: { id: actor, displayName: "OAuth profile" },
            accessToken: "fixture-token",
            expiresAt: Date.now() + 60_000,
        });
    };
    const accounts = [login(request.actorId), login(otherActor)];
    const publicOrigin = "http://127.0.0.1:3000";
    const routes = new WebAuthRoutes({
        config: {
            publicOrigin,
            clientId: "567890123456789012",
            clientSecret: "fixture-secret",
            secureCookies: false,
        },
        configuredGuildIds: [request.guildId, otherGuild],
        store,
        provider: {
            authorizationUrl: () => "",
            exchange: async () => {
                throw new Error();
            },
            guildIds: async () => [request.guildId, otherGuild],
        },
        directory: () => ({
            listGuilds: async () => ({ status: "available", guilds: [] }),
            listVoiceChannels: async () => ({
                status: "available",
                channels: [],
            }),
        }),
        playback: { ...app.options, checkIntervalMs: 50, heartbeatMs: 20 },
    });
    const server = createHttpServer({ isReady: () => true }, routes);

    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
    );
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const controller = new AbortController();

    cleanups.push(async () => {
        controller.abort();
        await routes.close();
        await app.sessions.close();
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
        );
    });
    const path = (guild = request.guildId) => `/api/guilds/${guild}/playback`;
    const send = (account: number, route: string, body?: unknown) => {
        const session = accounts[account]!;

        return fetch(origin + route, {
            method: body === undefined ? "GET" : "POST",
            signal: controller.signal,
            headers: {
                Cookie: `dm_session=${session.token}`,
                Origin: publicOrigin,
                "X-CSRF-Token": session.session.csrfToken,
                "Content-Type": "application/json",
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
    };
    const stream = async (account: number) => {
        const response = await send(account, path() + "/events");

        expect(response.status).toBe(200);
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        const revision = async (minimum: number): Promise<BrowserPlayback> => {
            for (;;) {
                const at = buffer.indexOf("\n\n");

                if (at >= 0) {
                    const event = buffer.slice(0, at);

                    buffer = buffer.slice(at + 2);

                    if (event.includes("event: playback")) {
                        const data = event
                            .split("\n")
                            .find((line) => line.startsWith("data: "));
                        const snapshot = parsePlayback(
                            JSON.parse(data!.slice(6)),
                        );

                        if (snapshot.revision >= minimum) {
                            return snapshot;
                        }
                    }
                } else {
                    const chunk = await reader.read();

                    if (chunk.done) {
                        throw new Error(
                            "Stream ended before expected revision",
                        );
                    }

                    buffer += decoder.decode(chunk.value, { stream: true });
                }
            }
        };

        return { revision, close: () => reader.cancel() };
    };

    return { app, denied, send, path, stream };
}

afterEach(async () => {
    for (const close of cleanups.splice(0)) {
        await close();
    }
});

describe("shared room through independent authenticated HTTP sessions", () => {
    it("should_publish_same_contributors_to_both_streams_and_keep_playing_when_one_stream_closes", async () => {
        //given
        const f = await fixture();
        const first = await f.stream(0);
        const second = await f.stream(1);

        await Promise.all([first.revision(0), second.revision(0)]);
        //when
        await f.send(0, f.path(), {
            requestId: randomUUID(),
            voiceChannelId: request.voiceChannelId,
            trackReference: request.trackReference,
        });
        await vi.waitFor(() =>
            expect(f.app.sessions.read(request.guildId)!.state).toBe("playing"),
        );
        const current = f.app.sessions.read(request.guildId)!;
        const body = {
            requestId: randomUUID(),
            expectedQueueVersion: current.queueVersion,
            trackReference: request.trackReference,
        };
        const route = f.path() + `/${current.sessionId}/queue/items`;
        const added = await f.send(1, route, body);

        expect(added.status).toBe(201);
        const receipt = (await added.json()) as { revision: number };
        const snapshots = await Promise.all([
            first.revision(receipt.revision),
            second.revision(receipt.revision),
        ]);

        //then
        expect(snapshots[0]).toEqual(snapshots[1]);
        expect(snapshots[0]!.currentAddedBy).toEqual({
            userId: request.actorId,
            displayName: "First nickname",
        });
        expect(snapshots[0]!.upcoming[0]!.addedBy).toEqual({
            userId: otherActor,
            displayName: "Second nickname",
        });
        const replay = await f.send(1, route, body);

        expect(await replay.json()).toEqual(receipt);
        expect(f.app.sessions.read(request.guildId)!.upcoming).toHaveLength(1);
        await first.close();
        expect(f.app.sessions.read(request.guildId)!.state).toBe("playing");
        const pause = await f.send(
            1,
            f.path() + `/${current.sessionId}/pause`,
            {
                currentItemId: current.currentItemId,
                expectedControlVersion: current.controlVersion,
            },
        );

        expect(pause.status).toBe(200);
        expect(f.app.sessions.read(request.guildId)!.state).toBe("paused");
        await second.close();
    });
    it("should_apply_one_concurrent_change_and_reject_control_after_departure_when_both_accounts_share_revision", async () => {
        //given
        const f = await fixture();

        f.app.sessions.start(request);
        const current = f.app.sessions.read(request.guildId)!;
        const route = f.path() + `/${current.sessionId}/queue/items`;
        const body = () => ({
            requestId: randomUUID(),
            expectedQueueVersion: current.queueVersion,
            trackReference: request.trackReference,
        });
        //when
        const results = await Promise.all([
            f.send(0, route, body()),
            f.send(1, route, body()),
        ]);

        //then
        expect(results.map((response) => response.status).sort()).toEqual([
            201, 409,
        ]);
        expect(f.app.sessions.read(request.guildId)!.upcoming).toHaveLength(1);
        const latest = f.app.sessions.read(request.guildId)!;

        f.denied.add(otherActor);
        const rejected = await f.send(1, route, {
            ...body(),
            expectedQueueVersion: latest.queueVersion,
        });

        expect(rejected.status).toBe(403);
        expect(await rejected.json()).toMatchObject({
            error: { code: "NOT_IN_VOICE_CHANNEL" },
        });
        expect(f.app.sessions.read(request.guildId)!.upcoming).toHaveLength(1);
    });
    it("should_keep_server_queues_independent_and_reject_supplied_identity_when_request_has_extra_fields", async () => {
        //given
        const f = await fixture();
        const body = {
            requestId: randomUUID(),
            voiceChannelId: request.voiceChannelId,
            trackReference: request.trackReference,
        };
        //when
        const forged = await f.send(0, f.path(), {
            ...body,
            addedBy: { userId: otherActor, displayName: "Forged" },
        });

        //then
        expect(forged.status).toBe(400);
        expect((await f.send(0, f.path(), body)).status).toBe(202);
        expect(
            (
                await f.send(1, f.path(otherGuild), {
                    ...body,
                    requestId: randomUUID(),
                })
            ).status,
        ).toBe(202);
        const other = f.app.sessions.read(otherGuild)!;
        const current = f.app.sessions.read(request.guildId)!;

        await f.send(0, f.path() + `/${current.sessionId}/queue/items`, {
            requestId: randomUUID(),
            expectedQueueVersion: current.queueVersion,
            trackReference: request.trackReference,
        });
        expect(f.app.sessions.read(request.guildId)!.upcoming).toHaveLength(1);
        expect(f.app.sessions.read(otherGuild)!.upcoming).toHaveLength(0);
        expect(other.currentAddedBy?.userId).toBe(otherActor);
    });
});
