import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createHttpServer } from "@discordmusic/app/create-http-server.js";
import { WebAuthRoutes } from "@discordmusic/adapters/http/web-auth-handler.js";
import { WebSessions } from "@discordmusic/adapters/auth/web-sessions.js";
import { PlaylistProbeFailure } from "@discordmusic/adapters/catalog/probe-http.js";
import type { PlaylistPreview } from "@discordmusic/adapters/catalog/playlist-preview.js";
import { createWebPlayback } from "../support/web-playback.js";
import { deferred, sessionRequest } from "../support/session-fixture.js";

const plan: PlaylistPreview = {
    schema: 1,
    provider: "youtube",
    playlistId: "PLKoUDBO0HxQM",
    limit: 5,
    hasMore: false,
    items: [],
};
const opened: {
    server: Server;
    routes: WebAuthRoutes;
    playback: ReturnType<typeof createWebPlayback>;
}[] = [];

async function setup(
    reader:
        | ((url: string, signal: AbortSignal) => Promise<PlaylistPreview>)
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
    for (const entry of opened.splice(0)) {
        await entry.routes.close();
        await entry.playback.sessions.close();
        entry.server.closeAllConnections();
        await new Promise<void>((resolve, reject) =>
            entry.server.close((error) => (error ? reject(error) : resolve())),
        );
    }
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
