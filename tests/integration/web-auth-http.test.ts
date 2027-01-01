import { EventEmitter, once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { Events } from "discord.js";
import type { Client } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createHttpServer } from "@discordmusic/app/create-http-server.js";
import { watchVoiceRooms } from "@discordmusic/adapters/discord/voice-room-events.js";
import { WebAuthRoutes } from "@discordmusic/adapters/http/web-auth-handler.js";
import { YoutubeDataUsage } from "@discordmusic/adapters/diagnostics/youtube-data-usage.js";
import { WebSessions } from "@discordmusic/adapters/auth/web-sessions.js";
import type {
    OAuthIdentity,
    OAuthProvider,
} from "@discordmusic/adapters/auth/auth-types.js";
import {
    deferred,
    sessionRequest as request,
} from "../support/session-fixture.js";

const config = {
    publicOrigin: "http://127.0.0.1:3000",
    clientId: "567890123456789012",
    clientSecret: "private-client-secret",
    secureCookies: false,
};
const identity = (): OAuthIdentity => ({
    user: { id: request.actorId, displayName: "Listener" },
    accessToken: "private-access-token",
    expiresAt: Date.now() + 3_600_000,
});
const opened: { server: Server; routes: WebAuthRoutes }[] = [];

async function setup(
    options: {
        store?: WebSessions;
        maxInFlight?: number;
        secure?: boolean;
        disabled?: boolean;
        quotaAdminIds?: Set<string>;
        youtubeUsage?: YoutubeDataUsage;
        voice?: EventEmitter;
    } = {},
) {
    const provider = {
        authorizationUrl: vi.fn(
            (state: string, challenge: string) =>
                `https://discord.com/oauth2/authorize?state=${state}&code_challenge=${challenge}`,
        ),
        exchange: vi
            .fn<OAuthProvider["exchange"]>()
            .mockImplementation(async () => identity()),
        guildIds: vi
            .fn<OAuthProvider["guildIds"]>()
            .mockResolvedValue([request.guildId]),
    };
    const directory = {
        voicePeers: vi.fn().mockReturnValue({
            total: 1,
            preview: [{ displayName: "Ivy", private: "not-public" }],
        }),
        listGuilds: vi.fn().mockResolvedValue({
            status: "available",
            guilds: [
                {
                    id: request.guildId,
                    name: "Test guild",
                    private: "not-public",
                },
            ],
        }),
        listVoiceChannels: vi.fn().mockResolvedValue({
            status: "available",
            channels: [
                { id: request.voiceChannelId, name: "Voice", isCurrent: true },
            ],
        }),
    };
    const routes = new WebAuthRoutes(
        options.disabled
            ? undefined
            : {
                  config: {
                      ...config,
                      secureCookies: options.secure ?? false,
                      ...(options.quotaAdminIds
                          ? { quotaAdminIds: options.quotaAdminIds }
                          : {}),
                  },
                  ...(options.youtubeUsage
                      ? { youtubeUsage: options.youtubeUsage }
                      : {}),
                  provider,
                  configuredGuildIds: [request.guildId],
                  directory: () => directory,
                  ...(options.voice
                      ? {
                            watchVoice: (changed, peersChanged) =>
                                watchVoiceRooms(
                                    options.voice as unknown as Client,
                                    [request.guildId],
                                    changed,
                                    false,
                                    undefined,
                                    peersChanged,
                                ),
                        }
                      : {}),
                  ...(options.store ? { store: options.store } : {}),
                  ...(options.maxInFlight
                      ? { maxInFlight: options.maxInFlight }
                      : {}),
              },
    );
    const server = createHttpServer({ isReady: () => true }, routes);

    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
    );
    opened.push({ server, routes });
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const get = (path: string, cookie = "") =>
        fetch(`${origin}${path}`, {
            redirect: "manual",
            headers: { Cookie: cookie },
        });
    const begin = async (previous = "") => {
        const response = await get("/auth/discord", previous);

        return {
            cookie: response.headers.getSetCookie()[0]!.split(";")[0]!,
            state: new URL(response.headers.get("location")!).searchParams.get(
                "state",
            )!,
            response,
        };
    };
    const callback = (state: string, cookie: string, suffix = "") =>
        get(
            `/auth/discord/callback?iss=https%3A%2F%2Fdiscord.com&state=${state}&code=private-code${suffix}`,
            cookie,
        );
    const login = async (previous = "") => {
        const pending = await begin(previous);
        const response = await callback(
            pending.state,
            `${pending.cookie}; ${previous}`,
        );
        const cookie = response.headers.getSetCookie()[0]!.split(";")[0]!;
        const profile = (await (await get("/api/session", cookie)).json()) as {
            user: OAuthIdentity["user"];
            csrfToken: string;
            expiresAt: number;
            voiceRevision?: string;
        };

        return { cookie, profile, response, pending };
    };
    const logout = (
        cookie: string,
        csrf: string,
        originHeader = config.publicOrigin,
        body?: string,
    ) =>
        fetch(`${origin}/auth/logout`, {
            method: "POST",
            headers: {
                Cookie: cookie,
                Origin: originHeader,
                "X-CSRF-Token": csrf,
                "Content-Type": "application/json",
            },
            ...(body === undefined ? {} : { body }),
        });

    return {
        origin,
        server,
        routes,
        provider,
        directory,
        get,
        begin,
        callback,
        login,
        logout,
    };
}
describe("HTTP OAuth and web sessions", () => {
    afterEach(async () => {
        for (const { server, routes } of opened.splice(0)) {
            const closed = routes.close();

            server.closeAllConnections();
            await new Promise<void>((resolve, reject) =>
                server.close((error) => (error ? reject(error) : resolve())),
            );
            await closed;
        }
    });
    it("should_scope_youtube_quota_to_the_current_allowlisted_session", async () => {
        //given
        const usage = new YoutubeDataUsage(10_000);
        const ids = new Set([request.actorId, "345678901234567890"]);
        const context = await setup({
            quotaAdminIds: ids,
            youtubeUsage: usage,
        });
        const url = context.origin + "/api/session/youtube-quota";
        const read = (cookie: string, csrf: string, suffix = "") =>
            fetch(url + suffix, {
                headers: { Cookie: cookie, "X-CSRF-Token": csrf },
            });
        const admin = await context.login();

        context.provider.exchange.mockResolvedValueOnce({
            ...identity(),
            user: { id: "456789012345678902", displayName: "Listener" },
        });
        const other = await context.login();
        const snapshot = vi.spyOn(usage, "snapshot");

        //when
        const denied = await read(other.cookie, other.profile.csrfToken);

        //then
        expect(admin.profile).toHaveProperty("canViewYoutubeQuota", true);
        expect(JSON.stringify(admin.profile)).not.toMatch(
            /345678901234567890|configuredDailyLimit|estimatedUnits|quotaAdminIds/,
        );
        expect(other.profile).not.toHaveProperty("canViewYoutubeQuota");
        expect(denied.status).toBe(403);
        expect(await denied.text()).not.toMatch(
            /estimatedUnits|10000|345678901234567890/,
        );
        expect((await read("", admin.profile.csrfToken)).status).toBe(401);
        expect((await read(other.cookie, admin.profile.csrfToken)).status).toBe(
            403,
        );
        expect((await read(admin.cookie, other.profile.csrfToken)).status).toBe(
            403,
        );
        expect(
            (await read(admin.cookie, admin.profile.csrfToken, "?userId=1"))
                .status,
        ).toBe(400);
        expect((await fetch(url, { method: "POST" })).status).toBe(405);
        expect(snapshot).not.toHaveBeenCalled();

        //when
        usage.observe("videos.list")()(null);
        const result = await read(admin.cookie, admin.profile.csrfToken);

        //then
        expect(result.status).toBe(200);
        expect(result.headers.get("cache-control")).toBe("no-store");
        expect(await result.json()).toEqual({
            status: "ready",
            source: "backend_process_estimate",
            estimatedUnits: 1,
            configuredDailyLimit: 10_000,
            observedSince: expect.any(String),
            measuredAt: expect.any(String),
            nextResetAt: expect.any(String),
        });
        expect(context.provider.guildIds).not.toHaveBeenCalled();
        ids.clear();
        expect((await read(admin.cookie, admin.profile.csrfToken)).status).toBe(
            403,
        );
        expect(snapshot).toHaveBeenCalledTimes(1);
        await context.logout(admin.cookie, admin.profile.csrfToken);
        expect((await read(admin.cookie, admin.profile.csrfToken)).status).toBe(
            401,
        );
    });
    it("should_distinguish_disabled_monitoring_from_an_unknown_limit", async () => {
        //given
        const quotaAdminIds = new Set([request.actorId]);
        const read = async (context: Awaited<ReturnType<typeof setup>>) => {
            const { cookie, profile } = await context.login();

            return fetch(context.origin + "/api/session/youtube-quota", {
                headers: { Cookie: cookie, "X-CSRF-Token": profile.csrfToken },
            });
        };

        //when & then
        const usage = new YoutubeDataUsage();

        expect((await read(await setup({ youtubeUsage: usage }))).status).toBe(
            403,
        );
        expect(
            await (await read(await setup({ quotaAdminIds }))).json(),
        ).toEqual({ status: "unavailable" });
        expect(
            await (
                await read(await setup({ quotaAdminIds, youtubeUsage: usage }))
            ).json(),
        ).toMatchObject({
            status: "ready",
            configuredDailyLimit: null,
            estimatedUnits: 0,
        });
    });
    it("should_update_a_confirmed_room_preview_without_refreshing_the_directory", async () => {
        //given
        const voice = new EventEmitter();
        const context = await setup({ voice });
        const { cookie, profile } = await context.login();
        const url = context.origin + "/api/session/voice";
        const read = (cursor: string, wait = false) =>
            fetch(url, {
                headers: {
                    Cookie: cookie,
                    "X-Voice-Peers": cursor,
                    ...(wait
                        ? { "X-Voice-Revision": profile.voiceRevision! }
                        : {}),
                },
            });
        const move = (id: string, from: string | null, to: string | null) =>
            voice.emit(
                Events.VoiceStateUpdate,
                { channelId: from },
                { guild: { id: request.guildId }, id, channelId: to },
            );
        const channelId = request.voiceChannelId;
        const other = "123456789012345679";

        expect((await read(channelId)).status).toBe(400);
        expect(await (await read("-")).json()).toEqual({
            voiceRevision: profile.voiceRevision,
        });
        expect(context.directory.voicePeers).not.toHaveBeenCalled();
        await context.get(
            `/api/guilds/${request.guildId}/voice-channels`,
            cookie,
        );
        const first = (await (await read("-", true)).json()) as {
            peersRevision: string;
        };

        expect(first).toEqual({
            voiceRevision: profile.voiceRevision,
            peersRevision: expect.any(String),
            peers: { channelId, total: 1, preview: [{ displayName: "Ivy" }] },
        });
        expect(context.directory.voicePeers).toHaveBeenCalledWith(
            request.actorId,
            expect.objectContaining({ guildId: request.guildId, channelId }),
        );
        move(other, null, "999");
        move(other, channelId, channelId);
        expect(await (await read("-")).json()).toEqual(first);

        //when
        const received = once(context.server, "request");
        const pending = read(first.peersRevision, true);

        await received;
        context.directory.voicePeers.mockReturnValue({ total: 0, preview: [] });
        move(other, channelId, null);
        const reply = await pending;
        const second = (await reply.json()) as { peersRevision: string };

        //then
        expect(reply.headers.get("cache-control")).toBe("no-store");
        expect(second).toEqual({
            voiceRevision: profile.voiceRevision,
            peersRevision: expect.any(String),
            peers: { channelId, total: 0, preview: [] },
        });
        expect(second.peersRevision).not.toBe(first.peersRevision);
        expect(await (await read(first.peersRevision, true)).json()).toEqual(
            second,
        );
        expect(context.provider.guildIds).toHaveBeenCalledOnce();
        move(request.actorId, channelId, null);
        expect(await (await read(second.peersRevision, true)).json()).toEqual({
            voiceRevision: expect.any(String),
        });
    });
    it("should_notify_only_the_moving_listener_without_revealing_voice_metadata", async () => {
        //given
        const voice = new EventEmitter();
        const context = await setup({ voice, maxInFlight: 1 });
        const a = await context.login();
        const bId = "123456789012345679";

        context.provider.exchange.mockResolvedValueOnce({
            ...identity(),
            user: { id: bId, displayName: "Another" },
        });
        const b = await context.login();
        const url = context.origin + "/api/session/voice";
        const revision = async (cookie: string) =>
            (await context.get("/api/session/voice", cookie)).json();
        const move = (
            from: string | null,
            to: string | null,
            guildId = request.guildId,
        ) =>
            voice.emit(
                Events.VoiceStateUpdate,
                { channelId: from },
                {
                    guild: { id: guildId },
                    id: request.actorId,
                    channelId: to,
                },
            );
        const wait = () =>
            fetch(url, {
                headers: {
                    Cookie: a.cookie,
                    "X-Voice-Revision": a.profile.voiceRevision!,
                },
            });

        expect((await context.get("/api/session/voice")).status).toBe(401);
        const invalid = await fetch(url, {
            headers: { Cookie: a.cookie, "X-Voice-Revision": "-".repeat(36) },
        });

        expect(invalid.status).toBe(400);
        expect(
            (await context.get("/api/session/voice?user=other", a.cookie))
                .status,
        ).toBe(400);
        expect(a.profile.voiceRevision).toBeDefined();
        move(null, request.voiceChannelId, "999999999999999999");
        move(request.voiceChannelId, request.voiceChannelId);
        expect(await revision(a.cookie)).toEqual({
            voiceRevision: a.profile.voiceRevision,
        });
        const received = once(context.server, "request");
        const pending = wait();

        await received;
        expect((await context.get("/api/guilds", b.cookie)).status).toBe(200);

        //when
        move(null, request.voiceChannelId);
        const reply = await pending;
        const updated = await revision(a.cookie);

        //then
        expect(reply.headers.get("cache-control")).toBe("no-store");
        expect(await reply.json()).toEqual(updated);
        expect(updated).toEqual({ voiceRevision: expect.any(String) });
        expect(updated).not.toEqual({ voiceRevision: a.profile.voiceRevision });
        expect(await (await wait()).json()).toEqual(updated);
        expect(await revision(b.cookie)).toEqual({
            voiceRevision: b.profile.voiceRevision,
        });
        expect(context.provider.guildIds).toHaveBeenCalledTimes(1);
        voice.emit(Events.ShardResume, 0);
        expect(await revision(b.cookie)).not.toEqual({
            voiceRevision: b.profile.voiceRevision,
        });
        await context.routes.close();
        expect(voice.listenerCount(Events.VoiceStateUpdate)).toBe(0);
        expect(voice.listenerCount(Events.ShardResume)).toBe(0);
        expect(voice.listenerCount(Events.ShardReady)).toBe(0);
    });
    it("should_end_pending_room_wait_when_the_session_logs_out", async () => {
        //given
        const context = await setup({ voice: new EventEmitter() });
        const { cookie, profile } = await context.login();
        const received = once(context.server, "request");
        const wait = fetch(context.origin + "/api/session/voice", {
            headers: {
                Cookie: cookie,
                "X-Voice-Revision": profile.voiceRevision!,
            },
        });

        await received;

        //when
        await context.logout(cookie, profile.csrfToken);
        const reply = await wait;

        //then
        expect(reply.status).toBe(401);
        expect(reply.headers.has("set-cookie")).toBe(false);
        expect(await reply.text()).toBe("");
    });
    it("should_complete_bound_login_and_expose_only_public_profile_when_callback_is_valid", async () => {
        //given
        const context = await setup();
        //when
        const login = await context.login();

        //then
        expect(login.response.status).toBe(303);
        expect(login.response.headers.get("location")).toBe("/");
        expect(login.response.headers.get("cache-control")).toBe("no-store");
        expect(login.profile.user).toEqual(identity().user);
        expect(login.profile).toMatchObject({ youtubeAccess: "disabled" });
        expect(Object.keys(login.profile).sort()).toEqual([
            "csrfToken",
            "expiresAt",
            "user",
            "youtubeAccess",
        ]);
        expect(JSON.stringify(login.profile)).not.toContain("private");
        expect(login.response.headers.getSetCookie()[0]).toMatch(
            /Path=\/; HttpOnly; SameSite=Lax; Max-Age=/,
        );
        expect(context.provider.exchange).toHaveBeenCalledOnce();
        expect(context.provider.exchange.mock.calls[0]?.[1]).toMatch(
            /^[A-Za-z0-9_-]{43}$/,
        );
    });
    it("should_use_host_cookie_prefix_when_https_is_configured", async () => {
        //given
        const context = await setup({ secure: true });
        //when
        const started = await context.begin();

        //then
        expect(started.response.headers.getSetCookie()[0]).toMatch(
            /^__Host-dm_login=.+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=300; Secure$/,
        );
    });
    it("should_leave_attempt_usable_by_owner_when_foreign_browser_sends_callback", async () => {
        //given
        const context = await setup();
        const login = await context.begin();
        //when
        const denied = await context.callback(login.state, "dm_login=foreign");
        const accepted = await context.callback(login.state, login.cookie);

        //then
        expect(denied.headers.get("location")).toBe("/?auth=failed");
        expect(denied.headers.getSetCookie()).toEqual([]);
        expect(accepted.headers.get("location")).toBe("/");
        expect(context.provider.exchange).toHaveBeenCalledOnce();
    });
    it.each([
        "&state=duplicate",
        "&code=duplicate",
        "&iss=https://evil.example",
    ])(
        "should_reject_callback_before_exchange_when_parameters_are_ambiguous_%s",
        async (suffix) => {
            //given
            const context = await setup();
            const pending = await context.begin();
            //when
            const response = await context.callback(
                pending.state,
                pending.cookie,
                suffix,
            );

            //then
            expect(response.headers.get("location")).toBe("/?auth=failed");
            expect(context.provider.exchange).not.toHaveBeenCalled();
        },
    );
    it("should_reject_replayed_callback_when_state_was_consumed", async () => {
        //given
        const context = await setup();
        const pending = await context.begin();

        await context.callback(pending.state, pending.cookie);
        //when
        const response = await context.callback(pending.state, pending.cookie);

        //then
        expect(response.headers.get("location")).toBe("/?auth=failed");
        expect(context.provider.exchange).toHaveBeenCalledOnce();
    });
    it("should_consume_denied_attempt_without_exchange_when_discord_user_declines", async () => {
        //given
        const context = await setup();
        const pending = await context.begin();
        //when
        const response = await context.get(
            `/auth/discord/callback?iss=https%3A%2F%2Fdiscord.com&state=${pending.state}&error=access_denied&error_description=private`,
            pending.cookie,
        );

        //then
        expect(response.headers.get("location")).toBe("/?auth=denied");
        expect(context.provider.exchange).not.toHaveBeenCalled();
        expect(
            (await context.callback(pending.state, pending.cookie)).headers.get(
                "location",
            ),
        ).toBe("/?auth=failed");
    });
    it.each([
        "/api/session",
        "/api/guilds",
        `/api/guilds/${request.guildId}/voice-channels`,
    ])("should_return_json_401_when_cookie_is_absent_for_%s", async (path) => {
        //given
        const context = await setup();
        //when
        const response = await context.get(path);

        //then
        expect(response.status).toBe(401);
        expect(await response.json()).toMatchObject({
            error: { code: "AUTH_REQUIRED" },
        });
        expect(response.headers.get("location")).toBeNull();
    });
    it.each(["origin", "csrf", "missing origin"])(
        "should_preserve_session_when_logout_%s_is_invalid",
        async (condition) => {
            //given
            const context = await setup();
            const login = await context.login();
            //when
            const response = await context.logout(
                login.cookie,
                condition === "csrf" ? "invalid" : login.profile.csrfToken,
                condition === "origin"
                    ? "https://evil.example"
                    : condition === "missing origin"
                      ? ""
                      : config.publicOrigin,
            );

            //then
            expect(response.status).toBe(403);
            expect(
                (await context.get("/api/session", login.cookie)).status,
            ).toBe(200);
        },
    );
    it.each([
        ['{"unexpected":true}', 400],
        ["x".repeat(4097), 413],
    ] as const)(
        "should_reject_logout_body_without_mutation_when_payload_is_invalid",
        async (body, status) => {
            //given
            const context = await setup();
            const login = await context.login();
            //when
            const response = await context.logout(
                login.cookie,
                login.profile.csrfToken,
                config.publicOrigin,
                body,
            );

            //then
            expect(response.status).toBe(status);
            expect(
                (await context.get("/api/session", login.cookie)).status,
            ).toBe(200);
        },
    );
    it("should_clear_session_without_playback_effect_when_logout_is_valid", async () => {
        //given
        const context = await setup();
        const login = await context.login();
        //when
        const response = await context.logout(
            login.cookie,
            login.profile.csrfToken,
        );

        //then
        expect(response.status).toBe(204);
        expect(response.headers.getSetCookie()).toHaveLength(2);
        expect(response.headers.getSetCookie()[0]).toContain("Max-Age=0");
        expect((await context.get("/api/session", login.cookie)).status).toBe(
            401,
        );
        expect(context.directory.listGuilds).not.toHaveBeenCalled();
    });
    it("should_return_only_filtered_public_fields_when_directory_is_read", async () => {
        //given
        const context = await setup();
        const login = await context.login();
        //when
        const response = await context.get("/api/guilds", login.cookie);
        const channels = await context.get(
            `/api/guilds/${request.guildId}/voice-channels`,
            login.cookie,
        );

        //then
        expect(await response.json()).toEqual({
            guilds: [{ id: request.guildId, name: "Test guild" }],
        });
        expect(await channels.json()).toEqual({
            channels: [
                { id: request.voiceChannelId, name: "Voice", isCurrent: true },
            ],
        });
        expect(context.directory.listGuilds).toHaveBeenCalledWith(
            request.actorId,
            [request.guildId],
        );
    });
    it("should_filter_the_current_room_and_recheck_oauth_when_channels_are_requested_manually", async () => {
        //given
        const context = await setup();
        const login = await context.login();
        const guild = {
            id: request.guildId,
            name: "Test guild",
            hasCurrentVoice: true,
        };
        const channel = {
            id: request.voiceChannelId,
            name: "Main",
            isCurrent: true,
        };

        context.directory.listGuilds.mockResolvedValue({
            status: "available",
            guilds: [{ ...guild, private: "secret" }],
        });
        context.directory.listVoiceChannels.mockResolvedValue({
            status: "available",
            channels: [{ ...channel, private: "secret" }],
        });
        //when
        const response = await context.get("/api/guilds", login.cookie);

        //then
        expect(await response.json()).toEqual({
            guilds: [{ ...guild, voice: { channels: [channel] } }],
        });
        expect(context.provider.guildIds).toHaveBeenCalledOnce();
        expect(
            context.directory.listVoiceChannels,
        ).toHaveBeenCalledExactlyOnceWith(request.actorId, request.guildId);
        context.provider.guildIds.mockResolvedValueOnce([]);
        const manual = await context.get(
            `/api/guilds/${request.guildId}/voice-channels`,
            login.cookie,
        );

        expect(manual.status).toBe(404);
        expect(context.provider.guildIds).toHaveBeenCalledTimes(2);
        expect(context.directory.listVoiceChannels).toHaveBeenCalledOnce();
    });
    it("should_discard_the_combined_directory_when_logout_precedes_channel_completion", async () => {
        //given
        const context = await setup();
        const login = await context.login();
        const voice = deferred<{ status: "available"; channels: [] }>();

        context.directory.listGuilds.mockResolvedValue({
            status: "available",
            guilds: [
                {
                    id: request.guildId,
                    name: "Test guild",
                    hasCurrentVoice: true,
                },
            ],
        });
        context.directory.listVoiceChannels.mockReturnValueOnce(voice.promise);
        const reading = context.get("/api/guilds", login.cookie);

        await vi.waitFor(() =>
            expect(context.directory.listVoiceChannels).toHaveBeenCalledOnce(),
        );
        //when
        await context.logout(login.cookie, login.profile.csrfToken);
        voice.resolve({ status: "available", channels: [] });

        //then
        expect((await reading).status).toBe(401);
    });
    it("should_hide_unconfigured_server_when_client_substitutes_guild_id", async () => {
        //given
        const context = await setup();
        const login = await context.login();
        //when
        const response = await context.get(
            "/api/guilds/987654321098765432/voice-channels",
            login.cookie,
        );

        //then
        expect(response.status).toBe(404);
        expect(context.directory.listVoiceChannels).not.toHaveBeenCalled();
    });
    it("should_rotate_and_invalidate_old_cookie_when_existing_browser_logs_in_again", async () => {
        //given
        const context = await setup();
        const first = await context.login();
        //when
        const second = await context.login(first.cookie);

        //then
        expect(second.cookie).not.toBe(first.cookie);
        expect(second.profile.csrfToken).not.toBe(first.profile.csrfToken);
        expect((await context.get("/api/session", first.cookie)).status).toBe(
            401,
        );
        expect((await context.get("/api/session", second.cookie)).status).toBe(
            200,
        );
    });
    it("should_reject_late_directory_response_when_user_logs_out_during_request", async () => {
        //given
        const context = await setup();
        const login = await context.login();
        const ids = deferred<readonly string[]>();

        context.provider.guildIds.mockReturnValueOnce(ids.promise);
        const reading = context.get("/api/guilds", login.cookie);

        await vi.waitFor(() =>
            expect(context.provider.guildIds).toHaveBeenCalledOnce(),
        );
        //when
        await context.logout(login.cookie, login.profile.csrfToken);
        ids.resolve([request.guildId]);
        //then
        expect((await reading).status).toBe(401);
        expect(context.directory.listGuilds).not.toHaveBeenCalled();
    });
    it("should_prevent_late_sign_in_when_logout_cancels_inflight_callback", async () => {
        //given
        const context = await setup();
        const login = await context.login();
        const pending = await context.begin(login.cookie);
        const exchanged = deferred<OAuthIdentity>();

        context.provider.exchange.mockReturnValueOnce(exchanged.promise);
        const callback = context.callback(
            pending.state,
            `${pending.cookie}; ${login.cookie}`,
        );

        await vi.waitFor(() =>
            expect(context.provider.exchange).toHaveBeenCalledTimes(2),
        );
        //when
        await context.logout(login.cookie, login.profile.csrfToken);
        exchanged.resolve(identity());
        //then
        const response = await callback;

        expect(response.headers.get("location")).toBe("/?auth=failed");
        expect(response.headers.getSetCookie()).toEqual([]);
        expect((await context.get("/api/session", login.cookie)).status).toBe(
            401,
        );
    });
    it("should_keep_capacity_reserved_for_unsettled_work_when_client_disconnects", async () => {
        //given
        const context = await setup({ maxInFlight: 1 });
        const login = await context.login();
        const ids = deferred<readonly string[]>();

        context.provider.guildIds.mockReturnValueOnce(ids.promise);
        const cancellation = new AbortController();
        const reading = fetch(`${context.origin}/api/guilds`, {
            headers: { Cookie: login.cookie },
            signal: cancellation.signal,
        });
        const rejected = expect(reading).rejects.toThrow();

        await vi.waitFor(() =>
            expect(context.provider.guildIds).toHaveBeenCalledOnce(),
        );
        //when
        cancellation.abort();
        await rejected;
        const capacity = await context.get("/api/guilds", login.cookie);

        //then
        expect(capacity.status).toBe(503);
        expect(await capacity.json()).toMatchObject({
            error: { code: "AUTH_CAPACITY" },
        });
        ids.resolve([]);
        await vi.waitFor(async () =>
            expect(
                (await context.get("/api/guilds", login.cookie)).status,
            ).toBe(200),
        );
    });
    it("should_keep_health_available_when_web_auth_is_not_configured", async () => {
        //given
        const context = await setup({ disabled: true });
        //when
        const auth = await context.get("/api/session");
        const health = await context.get("/api/health");

        //then
        expect(auth.status).toBe(503);
        expect(health.status).toBe(200);
    });
    it("should_bound_shutdown_without_issuing_cookie_when_provider_ignores_cancellation", async () => {
        //given
        const context = await setup();
        const pending = await context.begin();
        const exchanged = deferred<OAuthIdentity>();

        context.provider.exchange.mockReturnValueOnce(exchanged.promise);
        const response = context.callback(pending.state, pending.cookie);

        await vi.waitFor(() =>
            expect(context.provider.exchange).toHaveBeenCalledOnce(),
        );
        //when
        const closed = context.routes.close(20);
        const result = await response;

        //then
        expect(await closed).toBe(false);
        expect(result.headers.getSetCookie()).toEqual([]);
        expect(result.headers.get("location")).toBe("/?auth=failed");
        exchanged.resolve(identity());
    });
});
