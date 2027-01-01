import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ChannelType, Client, Events } from "discord.js";
import type { Guild, TextChannel } from "discord.js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { BackendLog } from "@discordmusic/adapters/diagnostics/backend-log.js";
import { DiagnosticLog } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import { DiscordWebDirectory } from "@discordmusic/adapters/discord/web-directory.js";
import { queueRuntimeFromRunner } from "../support/queue-runtime.js";
import type { QueueRuntimeFactory } from "@discordmusic/adapters/session/queue-sessions.js";
import { startMusicBackend } from "@discordmusic/app/start-music-backend.js";
import { readPersistentConfig } from "@discordmusic/app/persistent-config.js";
import type { MusicBackend } from "@discordmusic/app/start-music-backend.js";
import { SessionStop } from "@discordmusic/adapters/session/playback-sessions.js";
import { WebSessions } from "@discordmusic/adapters/auth/web-sessions.js";
import type { SessionRunner } from "@discordmusic/adapters/session/playback-sessions.js";
import {
    controlledRunner,
    deferred,
    sessionRequest as request,
} from "../support/session-fixture.js";

const config = {
    token: "private-token",
    guilds: [
        { guildId: request.guildId, textChannelId: "345678901234567890" },
        { guildId: "second-guild", textChannelId: "second-text" },
    ],
    ffmpegPath: "test-binary",
    port: 0,
};

function setup() {
    const client = new Client({
        intents: [],
        rest: { hashSweepInterval: 0, handlerSweepInterval: 0 },
    });

    vi.spyOn(client, "isReady").mockReturnValue(true);
    vi.spyOn(client, "destroy").mockResolvedValue();
    vi.spyOn(client, "login").mockImplementation(async () => {
        client.emit(Events.ClientReady, client as Client<true>);

        return config.token;
    });
    const runner = controlledRunner();
    const run: SessionRunner = (input, signal, state) => {
        const result = runner.run(input, signal, state);
        const current = runner.runs.at(-1)!;
        const cancelled = () =>
            current.result.resolve({
                outcome:
                    signal.reason instanceof SessionStop ? "stopped" : "failed",
                cleanupComplete: true,
                ...(signal.reason instanceof SessionStop
                    ? {}
                    : {
                          error: {
                              code: "DISCORD_UNAVAILABLE" as const,
                              message: "Discord unavailable.",
                          },
                      }),
            });

        signal.addEventListener("abort", cancelled, { once: true });

        if (signal.aborted) {
            cancelled();
        }

        return result.finally(() =>
            signal.removeEventListener("abort", cancelled),
        );
    };
    const verify = vi.fn().mockResolvedValue(undefined);
    const createClient = vi.fn(() => client);
    const access = {
        check: vi.fn().mockResolvedValue({
            status: "available",
            actorVoiceChannelId: request.voiceChannelId,
            canView: true,
            canConnect: true,
            botCanPlay: true,
        }),
    };

    return {
        client,
        ...runner,
        verify,
        createClient,
        dependencies: {
            createClient,
            verify,
            createRunner: (): QueueRuntimeFactory => (queue, signal, changed) =>
                queueRuntimeFromRunner(queue, signal, changed, run),
            createAccess: () => access,
        },
    };
}
const opened: MusicBackend[] = [];

function storedSettings() {
    const directory = mkdtempSync(join(tmpdir(), "music-backend-"));
    const file = join(directory, "guild-settings.sqlite");

    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));

    return (text = "", extra = "", discovery = false) =>
        readPersistentConfig(
            {
                DISCORD_TOKEN: config.token,
                DISCORD_GUILD_ID: discovery ? "" : request.guildId,
                DISCORD_GUILD_DISCOVERY: discovery ? "1" : "0",
                DISCORD_TEXT_CHANNEL_ID: text,
                DISCORD_ADDITIONAL_GUILDS: extra,
                SERVER_PORT: "0",
            },
            file,
        );
}

function textChannel(guildId: string, id: string, allowed = true) {
    return {
        id,
        type: ChannelType.GuildText,
        guild: {
            id: guildId,
            members: { fetchMe: vi.fn().mockResolvedValue({}) },
        },
        permissionsFor: () => ({ has: () => allowed }),
    } as unknown as TextChannel;
}

async function open(context: ReturnType<typeof setup>, signal?: AbortSignal) {
    const backend = await startMusicBackend(config, {
        ...context.dependencies,
        ...(signal ? { signal } : {}),
    });

    opened.push(backend);

    return backend;
}
describe("persistent Discord client and session assembly", () => {
    afterEach(async () => {
        for (const backend of opened.splice(0)) {
            await backend.close();
        }

        vi.useRealTimers();
    });
    it("should_follow_installation_removal_and_fresh_gateway_membership_without_exposing_other_servers", async () => {
        //given
        const { client, createClient, verify } = setup();
        const store = new WebSessions();
        const login = store.begin();

        store.claim(login.attempt.state, login.browser);
        const session = store.finish(login.attempt, {
            user: { id: request.actorId, displayName: "Listener" },
            accessToken: "private-token",
            expiresAt: Date.now() + 60_000,
        });
        const active = request.guildId;
        const clientId = "567890123456789012";
        const add = (id: string) => {
            const guild = {
                id,
                name: "Server " + id,
                available: true,
                members: { fetch: vi.fn().mockResolvedValue({}) },
                voiceStates: { cache: new Map() },
            };

            client.guilds.cache.set(id, guild as unknown as Guild);

            return guild;
        };
        const first = add(active);
        const hidden = add("333");
        const memberships = vi
            .fn()
            .mockResolvedValue([
                { id: active, invitationName: "First" },
                { id: "222", invitationName: "Second" },
                { id: "444" },
            ]);
        const backend = await startMusicBackend(
            {
                ...config,
                discoverGuilds: true,
                auth: {
                    publicOrigin: "http://127.0.0.1:3000",
                    clientId,
                    clientSecret: "private-secret",
                    secureCookies: false,
                },
            },
            {
                createClient,
                verify,
                webAuth: {
                    store,
                    provider: {
                        authorizationUrl: () => "",
                        exchange: async () => {
                            throw new Error();
                        },
                        guildIds: vi.fn(),
                        memberships,
                    },
                    directory: (signal) =>
                        new DiscordWebDirectory(client, () => true, signal),
                },
            },
        );

        opened.push(backend);
        const get = (path: string) =>
            fetch(`http://127.0.0.1:${backend.address.port}/api/${path}`, {
                headers: { Cookie: `dm_session=${session.token}` },
            });
        const list = async () => (await get("guilds")).json();
        const revision = async () =>
            ((await (await get("session")).json()) as { voiceRevision: string })
                .voiceRevision;
        const ready = (ids: string[]) =>
            client.emit(
                Events.Raw,
                { t: "READY", d: { guilds: ids.map((id) => ({ id })) } },
                0,
            );
        const playable = { id: active, name: first.name };
        const invite = { id: "222", name: "Second", inviteClientId: clientId };
        const setupRequired = {
            id: "222",
            name: "Server 222",
            setupRequired: true,
        };

        //when & then
        ready([active, "333"]);
        expect(await list()).toEqual({ guilds: [playable, invite] });
        expect(hidden.members.fetch).not.toHaveBeenCalled();
        expect(memberships).toHaveBeenCalledTimes(1);
        const initial = await revision();
        const second = add("222");

        client.emit(Events.Raw, { t: "GUILD_CREATE", d: { id: "222" } }, 0);
        client.emit(Events.GuildCreate, second as unknown as Guild);
        expect(await revision()).not.toBe(initial);
        expect(await list()).toEqual({ guilds: [playable, setupRequired] });
        expect((await get("guilds/222/voice-channels")).status).toBe(404);
        expect((await get("guilds/222/playback")).status).toBe(404);
        first.available = false;
        client.emit(
            Events.Raw,
            { t: "GUILD_DELETE", d: { id: active, unavailable: true } },
            0,
        );
        client.emit(Events.GuildUnavailable, first as unknown as Guild);
        expect(await list()).toEqual({ guilds: [setupRequired] });
        first.available = true;
        client.emit(Events.GuildAvailable, first as unknown as Guild);
        expect(await list()).toEqual({ guilds: [playable, setupRequired] });
        client.emit(Events.Raw, { t: "GUILD_DELETE", d: { id: "222" } }, 0);
        client.guilds.cache.delete("222");
        client.emit(Events.GuildDelete, second as unknown as Guild);
        expect(await list()).toEqual({ guilds: [playable, invite] });
        ready(["333"]);
        client.emit(Events.ShardReady, 0, new Set());
        expect(await list()).toEqual({
            guilds: [
                { id: active, name: "First", inviteClientId: clientId },
                invite,
            ],
        });
        expect((await get(`guilds/${active}/playback`)).status).toBe(404);
        await backend.close();
        expect(client.listenerCount(Events.Raw)).toBe(0);
        expect(client.listenerCount(Events.GuildCreate)).toBe(0);
    });
    it("should_delete_only_a_confirmed_removed_installation_in_discovery_mode", async () => {
        //given
        const load = storedSettings();

        load("111", "222:333").settings.commit();
        const discover = () => load("", "", true);
        const initial = discover();
        const { client, dependencies } = setup();
        const backend = await startMusicBackend(initial.config, {
            ...dependencies,
            settings: initial.settings,
        });

        opened.push(backend);
        const ready = (ids: string[]) =>
            client.emit(
                Events.Raw,
                { t: "READY", d: { guilds: ids.map((id) => ({ id })) } },
                0,
            );
        const id = request.guildId;

        //when & then
        ready([id, "222"]);
        client.emit(
            Events.Raw,
            { t: "GUILD_DELETE", d: { id, unavailable: true } },
            0,
        );
        expect(discover().config.guilds).toEqual(initial.config.guilds);
        client.emit(Events.Raw, { t: "GUILD_DELETE", d: { id } }, 0);
        client.emit(Events.Raw, { t: "GUILD_CREATE", d: { id } }, 0);
        expect(discover().config.guilds).toEqual([
            { guildId: "222", textChannelId: "333" },
        ]);
        expect(await backend.commands.start.execute(request)).toMatchObject({
            code: "GUILD_UNAVAILABLE",
        });
        ready([id]);
        expect(discover().config.guilds).toEqual([]);
    });

    it("should_keep_unseen_bindings_and_report_failed_removal_without_leaking_storage_errors", async () => {
        //given
        const load = storedSettings();

        load("111", "222:333").settings.commit();
        const discover = () => load("", "", true);
        const initial = discover();
        const { client, dependencies } = setup();
        const lines: string[] = [];
        const log = new BackendLog({
            append: async (_, line) => {
                lines.push(line);
            },
            prune: async () => {},
        });

        onTestFinished(() => log.close());
        const backend = await startMusicBackend(initial.config, {
            ...dependencies,
            settings: initial.settings,
            log,
        });

        opened.push(backend);
        const remove = vi
            .spyOn(initial.settings.channels!, "remove")
            .mockImplementation(() => {
                throw new Error("private-storage-path");
            });
        const id = request.guildId;

        //when
        client.emit(Events.Raw, { t: "READY", d: { guilds: [{ id }] } }, 0);
        client.emit(Events.Raw, { t: "READY", d: { guilds: [] } }, 1);
        expect(remove).not.toHaveBeenCalled();
        client.emit(Events.Raw, { t: "GUILD_DELETE", d: { id } }, 0);
        client.emit(Events.Raw, { t: "GUILD_CREATE", d: { id } }, 0);

        //then
        expect(remove).toHaveBeenCalledOnce();
        expect(await backend.commands.start.execute(request)).toMatchObject({
            code: "GUILD_UNAVAILABLE",
        });
        expect(discover().config.guilds).toEqual(initial.config.guilds);
        await backend.close();
        await log.close();
        expect(lines.join("")).toContain("settings.cleanup_failed");
        expect(lines.join("")).not.toContain("private-storage-path");
        expect(lines.join("")).not.toContain(id);
    });

    it("should_reopen_both_guilds_without_replaying_anything_after_a_channel_change", async () => {
        //given
        const load = storedSettings();
        const first = load("111", "222:333");
        const initial = setup();

        vi.spyOn(initial.client.channels, "fetch").mockImplementation(
            async (id) =>
                textChannel(id === "111" ? request.guildId : "222", id),
        );
        const backend = await startMusicBackend(first.config, {
            ...initial.dependencies,
            settings: first.settings,
        });

        opened.push(backend);
        expect((await backend.commands.start.execute(request)).status).toBe(
            "accepted",
        );
        await vi.waitFor(() => expect(initial.run).toHaveBeenCalledOnce());
        expect(await backend.close()).toBe(true);

        //when
        const update = load("444", "222");
        const next = setup();
        const fetch = vi
            .spyOn(next.client.channels, "fetch")
            .mockResolvedValue(textChannel(request.guildId, "444"));
        const updated = await startMusicBackend(update.config, {
            ...next.dependencies,
            settings: update.settings,
        });

        opened.push(updated);
        expect(fetch).toHaveBeenCalledExactlyOnceWith("444", { force: true });
        expect(await updated.close()).toBe(true);
        const saved = load("", "222");
        const final = setup();
        const unchanged = vi.spyOn(final.client.channels, "fetch");
        const restored = await startMusicBackend(saved.config, {
            ...final.dependencies,
            settings: saved.settings,
        });

        opened.push(restored);

        //then
        expect(unchanged).not.toHaveBeenCalled();
        expect(saved.config.guilds).toEqual([
            { guildId: request.guildId, textChannelId: "444" },
            { guildId: "222", textChannelId: "333" },
        ]);

        for (const { guildId } of saved.config.guilds) {
            expect(restored.readSnapshot(guildId)).toMatchObject({
                state: "idle",
                sessionId: null,
                upcoming: [],
                history: [],
            });
        }

        expect(final.run).not.toHaveBeenCalled();
    });
    it.each([
        "other guild",
        "other channel",
        "no send permission",
        "unavailable",
    ])(
        "should_keep_the_previous_channel_when_verification_fails_due_to_%s",
        async (reason) => {
            //given
            const load = storedSettings();

            load("111").settings.commit();
            const update = load("444");
            const context = setup();

            vi.spyOn(context.client.channels, "fetch").mockResolvedValue(
                reason === "unavailable"
                    ? null
                    : textChannel(
                          reason === "other guild" ? "222" : request.guildId,
                          reason === "other channel" ? "555" : "444",
                          reason !== "no send permission",
                      ),
            );

            //when
            await expect(
                startMusicBackend(update.config, {
                    ...context.dependencies,
                    settings: update.settings,
                }),
            ).rejects.toThrow("guild text channel verification");

            //then
            expect(context.client.destroy).toHaveBeenCalledOnce();
            expect(load().config.guilds[0]?.textChannelId).toBe("111");
        },
    );
    it("should_close_the_backend_when_a_concurrent_write_prevents_saving", async () => {
        //given
        const load = storedSettings();
        const update = load("444");
        const context = setup();

        vi.spyOn(context.client.channels, "fetch").mockResolvedValue(
            textChannel(request.guildId, "444"),
        );
        load("111").settings.commit();

        //when
        await expect(
            startMusicBackend(update.config, {
                ...context.dependencies,
                settings: update.settings,
            }),
        ).rejects.toThrow("guild settings save");

        //then
        expect(context.client.destroy).toHaveBeenCalledOnce();
        expect(load().config.guilds[0]?.textChannelId).toBe("111");
    });
    it("should_link_http_access_and_new_session_when_diagnostics_are_enabled", async () => {
        //given
        const context = setup();
        const records: Record<string, unknown>[] = [];
        const store = new WebSessions();
        const attempt = store.begin();

        store.claim(attempt.attempt.state, attempt.browser);
        const signedIn = store.finish(attempt.attempt, {
            user: { id: request.actorId, displayName: "Listener" },
            accessToken: "private-access",
            expiresAt: Date.now() + 60000,
        });
        const publicOrigin = "http://127.0.0.1:3000";
        const backend = await startMusicBackend(
            {
                ...config,
                auth: {
                    publicOrigin,
                    clientId: "567890123456789012",
                    clientSecret: "private-secret",
                    secureCookies: false,
                },
            },
            {
                ...context.dependencies,
                diagnostics: new DiagnosticLog((line) =>
                    records.push(JSON.parse(line)),
                ),
                webAuth: {
                    store,
                    provider: {
                        authorizationUrl: () => "",
                        exchange: async () => {
                            throw new Error();
                        },
                        guildIds: async () => [request.guildId],
                    },
                    directory: () => ({
                        listGuilds: async () => ({
                            status: "available",
                            guilds: [],
                        }),
                        listVoiceChannels: async () => ({
                            status: "available",
                            channels: [],
                        }),
                    }),
                },
            },
        );

        opened.push(backend);
        const requestId = randomUUID();
        //when
        const response = await fetch(
            `http://127.0.0.1:${backend.address.port}/api/guilds/${request.guildId}/playback`,
            {
                method: "POST",
                headers: {
                    Cookie: `dm_session=${signedIn.token}`,
                    Origin: publicOrigin,
                    "X-CSRF-Token": signedIn.session.csrfToken,
                    "X-Music-Trace": requestId,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    requestId: randomUUID(),
                    voiceChannelId: request.voiceChannelId,
                    trackReference: request.trackReference,
                }),
            },
        );
        const receipt = (await response.json()) as { sessionId: string };

        //then
        expect(response.status).toBe(202);
        expect(response.headers.get("x-music-trace")).toBe(requestId);
        expect(records).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    event: "http.start",
                    requestId,
                    route: "snapshot",
                    method: "POST",
                }),
                expect.objectContaining({
                    event: "phase.end",
                    requestId,
                    phase: "access",
                    outcome: "ok",
                }),
                expect.objectContaining({
                    event: "session.accepted",
                    requestId,
                    sessionId: receipt.sessionId,
                    guildId: request.guildId,
                }),
                expect.objectContaining({
                    event: "http.end",
                    requestId,
                    reason: "finish",
                    status: 202,
                }),
            ]),
        );
        expect(JSON.stringify(records)).not.toMatch(
            /private|Cookie|csrf|Approved/,
        );
    });
    it("should_prevent_admission_when_logout_happens_during_real_app_access_check", async () => {
        //given
        const context = setup();
        const store = new WebSessions();
        const attempt = store.begin();

        store.claim(attempt.attempt.state, attempt.browser);
        const signedIn = store.finish(attempt.attempt, {
            user: { id: request.actorId, displayName: "Listener" },
            accessToken: "private-access",
            expiresAt: Date.now() + 60_000,
        });
        const publicOrigin = "http://127.0.0.1:3000";
        const backend = await startMusicBackend(
            {
                ...config,
                auth: {
                    publicOrigin,
                    clientId: "567890123456789012",
                    clientSecret: "private-secret",
                    secureCookies: false,
                },
            },
            {
                ...context.dependencies,
                webAuth: {
                    store,
                    provider: {
                        authorizationUrl: () => "",
                        exchange: async () => {
                            throw new Error();
                        },
                        guildIds: async () => [request.guildId],
                    },
                    directory: () => ({
                        listGuilds: async () => ({
                            status: "available",
                            guilds: [],
                        }),
                        listVoiceChannels: async () => ({
                            status: "available",
                            channels: [],
                        }),
                    }),
                },
            },
        );

        opened.push(backend);
        const access = context.dependencies.createAccess();
        const pending = deferred<Awaited<ReturnType<typeof access.check>>>();

        access.check.mockReturnValueOnce(pending.promise);
        const posting = fetch(
            `http://127.0.0.1:${backend.address.port}/api/guilds/${request.guildId}/playback`,
            {
                method: "POST",
                headers: {
                    Cookie: `dm_session=${signedIn.token}`,
                    Origin: publicOrigin,
                    "X-CSRF-Token": signedIn.session.csrfToken,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    requestId: randomUUID(),
                    voiceChannelId: request.voiceChannelId,
                    trackReference: request.trackReference,
                }),
            },
        );

        await vi.waitFor(() => expect(access.check).toHaveBeenCalled());
        //when
        store.logout(signedIn.session);
        pending.resolve({
            status: "available",
            actorVoiceChannelId: request.voiceChannelId,
            canView: true,
            canConnect: true,
            botCanPlay: true,
        });
        //then
        expect((await posting).status).toBe(401);
        expect(context.run).not.toHaveBeenCalled();
        expect(backend.readSnapshot(request.guildId)?.state).toBe("idle");
    });
    it("should_preserve_playback_when_web_session_is_logged_out", async () => {
        //given
        const context = setup();
        const store = new WebSessions();
        const login = store.begin();

        store.claim(login.attempt.state, login.browser);
        const signedIn = store.finish(login.attempt, {
            user: { id: request.actorId, displayName: "Listener" },
            accessToken: "private-oauth-access",
            expiresAt: Date.now() + 60_000,
        });
        const publicOrigin = "http://127.0.0.1:3000";
        const backend = await startMusicBackend(
            {
                ...config,
                auth: {
                    publicOrigin,
                    clientId: "567890123456789012",
                    clientSecret: "private-secret",
                    secureCookies: false,
                },
            },
            {
                ...context.dependencies,
                webAuth: {
                    store,
                    provider: {
                        authorizationUrl: () => "",
                        exchange: async () => {
                            throw new Error();
                        },
                        guildIds: async () => [],
                    },
                    directory: () => ({
                        listGuilds: async () => ({
                            status: "available",
                            guilds: [],
                        }),
                        listVoiceChannels: async () => ({
                            status: "available",
                            channels: [],
                        }),
                    }),
                },
            },
        );

        opened.push(backend);
        await backend.commands.start.execute(request);
        //when
        const response = await fetch(
            `http://127.0.0.1:${backend.address.port}/auth/logout`,
            {
                method: "POST",
                headers: {
                    Origin: publicOrigin,
                    Cookie: `dm_session=${signedIn.token}`,
                    "X-CSRF-Token": signedIn.session.csrfToken,
                },
            },
        );

        //then
        expect(response.status).toBe(204);
        expect(store.get(signedIn.token)).toBeUndefined();
        expect(context.runs[0]?.signal.aborted).toBe(false);
        expect(context.client.destroy).not.toHaveBeenCalled();
    });
    it("should_keep_one_client_across_completed_and_failed_sessions_when_new_commands_arrive", async () => {
        //given
        const context = setup();
        const backend = await open(context);

        //when
        await backend.commands.start.execute(request);
        context.runs[0]!.state("playing");
        context.runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.waitFor(() =>
            expect(backend.readSnapshot(request.guildId)?.state).toBe(
                "completed",
            ),
        );
        await backend.commands.start.execute({
            ...request,
            requestId: "second",
        });
        context.runs[1]!.result.resolve({
            outcome: "failed",
            cleanupComplete: true,
            error: {
                code: "SOURCE_UNAVAILABLE",
                message: "Source unavailable.",
            },
            cause: new Error(config.token),
        });
        await vi.waitFor(() =>
            expect(backend.readSnapshot(request.guildId)?.state).toBe("failed"),
        );
        const third = await backend.commands.start.execute({
            ...request,
            requestId: "third",
        });

        //then
        expect(third.status).toBe("accepted");
        expect(context.createClient).toHaveBeenCalledOnce();
        expect(context.client.login).toHaveBeenCalledExactlyOnceWith(
            config.token,
        );
        expect(context.client.destroy).not.toHaveBeenCalled();
        expect(backend.isReady()).toBe(true);
        expect(
            JSON.stringify(backend.readSnapshot(request.guildId)),
        ).not.toContain(config.token);
    });
    it("should_serve_real_readiness_without_playback_routes_when_client_is_connected", async () => {
        //given
        const context = setup();
        const backend = await open(context);
        const origin = `http://127.0.0.1:${backend.address.port}`;
        //when
        const ready = await fetch(`${origin}/api/health`);
        const playback = await fetch(`${origin}/api/playback`, {
            method: "POST",
        });

        //then
        expect(ready.status).toBe(200);
        expect(await ready.json()).toEqual({ status: "ready" });
        expect(playback.status).toBe(404);
        expect(context.run).not.toHaveBeenCalled();
    });
    it("should_restore_admission_without_restarting_audio_when_gateway_reidentifies_with_shard_ready", async () => {
        //given
        const context = setup();
        const backend = await open(context);

        await backend.commands.start.execute(request);
        context.client.emit(Events.ShardReconnecting, 0);
        await vi.waitFor(() =>
            expect(backend.readSnapshot(request.guildId)?.state).toBe("failed"),
        );
        //when
        // The SDK manager can remain Ready and omit a second ClientReady after re-identification.
        context.client.emit(Events.ShardReady, 0, new Set());
        //then
        expect(backend.isReady()).toBe(true);
        expect(
            (await fetch(`http://127.0.0.1:${backend.address.port}/api/health`))
                .status,
        ).toBe(200);
        expect(context.run).toHaveBeenCalledOnce();
        expect(
            (
                await backend.commands.start.execute({
                    ...request,
                    requestId: "after-reidentify",
                })
            ).status,
        ).toBe("accepted");
    });
    it("should_keep_admission_closed_when_another_shard_is_still_reconnecting", async () => {
        //given
        const context = setup();
        const backend = await open(context);

        context.client.emit(Events.ShardReconnecting, 0);
        context.client.emit(Events.ShardReconnecting, 1);
        //when
        context.client.emit(Events.ShardResume, 0, 0);
        context.client.emit(Events.ShardReady, 0, new Set());
        //then
        expect(backend.isReady()).toBe(false);
        expect(
            (await fetch(`http://127.0.0.1:${backend.address.port}/api/health`))
                .status,
        ).toBe(503);
        context.client.emit(Events.ShardReady, 1, new Set());
        expect(backend.isReady()).toBe(true);
        expect(context.run).not.toHaveBeenCalled();
    });
    it("should_log_gate_inputs_without_error_details_when_gateway_changes_state", async () => {
        //given
        const context = setup();
        const records: Record<string, unknown>[] = [];
        const backend = await startMusicBackend(config, {
            ...context.dependencies,
            diagnostics: new DiagnosticLog((line) =>
                records.push(JSON.parse(line)),
            ),
        });

        opened.push(backend);
        //when
        context.client.emit(
            Events.ShardError,
            Object.assign(new Error("private-token"), { code: "ECONNRESET" }),
            0,
        );
        expect(backend.isReady()).toBe(false);
        context.client.emit(Events.ShardReady, 0, new Set());
        expect(backend.isReady()).toBe(true);
        context.client.emit(
            Events.Error,
            Object.assign(new Error("private-token"), { code: 50035 }),
        );
        context.client.emit(Events.ShardReady, 0, new Set());
        context.client.emit(
            Events.Error,
            Object.defineProperty(new Error("private-token"), "code", {
                get() {
                    throw new Error("private-value");
                },
            }),
        );
        context.client.emit(Events.ShardReady, 0, new Set());
        expect(backend.isReady()).toBe(true);
        await backend.close();
        //then
        expect(records).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    event: "gateway.state",
                    gatewayEvent: "shard_error",
                    shardId: 0,
                    errorCode: "ECONNRESET",
                    gatewayReady: false,
                }),
                expect.objectContaining({
                    event: "gateway.state",
                    gatewayEvent: "shard_ready",
                    shardId: 0,
                    gatewayReady: true,
                }),
                expect.objectContaining({
                    event: "backend.readiness",
                    ready: false,
                    sdkReady: true,
                    pendingShardCount: 1,
                }),
            ]),
        );
        expect(
            records
                .filter((record) => record.gatewayEvent === "client_error")
                .every((record) => !("closeCode" in record)),
        ).toBe(true);
        expect(JSON.stringify(records)).not.toMatch(
            /private-token|test-binary/,
        );
        expect(context.client.listenerCount(Events.ShardReady)).toBe(0);
    });
    it("should_cancel_sessions_and_restore_only_explicit_starts_when_gateway_recovers", async () => {
        //given
        const context = setup();
        const backend = await open(context);

        await backend.commands.start.execute(request);
        await backend.commands.start.execute({
            ...request,
            guildId: "second-guild",
        });
        //when
        context.client.emit(
            Events.ShardDisconnect,
            { code: 1006, wasClean: false, reason: "test disconnect" },
            0,
        );
        const unavailable = await fetch(
            `http://127.0.0.1:${backend.address.port}/api/health`,
        );
        const denied = await backend.commands.start.execute({
            ...request,
            requestId: "during-disconnect",
        });

        await vi.waitFor(() =>
            expect(backend.readSnapshot(request.guildId)?.state).toBe("failed"),
        );
        context.client.emit(Events.ShardResume, 0, 1);
        //then
        expect(unavailable.status).toBe(503);
        expect(denied).toMatchObject({ code: "DISCORD_UNAVAILABLE" });
        expect(context.runs.every((run) => run.signal.aborted)).toBe(true);
        expect(context.run).toHaveBeenCalledTimes(2);
        expect(backend.isReady()).toBe(true);
        expect(
            (
                await backend.commands.start.execute({
                    ...request,
                    requestId: "after-recovery",
                })
            ).status,
        ).toBe("accepted");
        expect(context.client.destroy).not.toHaveBeenCalled();
    });
    it("should_cancel_only_affected_guild_when_guild_becomes_unavailable", async () => {
        //given
        const context = setup();
        const backend = await open(context);

        await backend.commands.start.execute(request);
        await backend.commands.start.execute({
            ...request,
            guildId: "second-guild",
        });
        //when
        context.client.emit(Events.GuildUnavailable, {
            id: request.guildId,
        } as Guild);
        //then
        expect(context.runs[0]!.signal.aborted).toBe(true);
        expect(context.runs[1]!.signal.aborted).toBe(false);
        expect(backend.isReady()).toBe(true);
    });
    it("should_require_restart_when_session_was_invalidated", async () => {
        //given
        const context = setup();
        const backend = await open(context);

        //when
        context.client.emit(Events.Invalidated);
        context.client.emit(Events.ShardResume, 0, 0);
        //then
        expect(backend.isReady()).toBe(false);
        expect(await backend.commands.start.execute(request)).toMatchObject({
            code: "DISCORD_UNAVAILABLE",
        });
    });
    it("should_destroy_client_once_and_remove_runtime_listeners_when_shutdown_repeats", async () => {
        //given
        const context = setup();
        const backend = await open(context);

        await backend.commands.start.execute(request);
        //when
        const first = backend.close();
        const second = backend.close();

        //then
        expect(second).toBe(first);
        expect(await first).toBe(true);
        expect(backend.readSnapshot(request.guildId)).toMatchObject({
            state: "stopped",
            cleanupComplete: true,
        });
        expect(backend.isReady()).toBe(false);
        expect(context.client.destroy).toHaveBeenCalledOnce();
        expect(context.client.listenerCount(Events.ShardResume)).toBe(0);
        expect(context.client.listenerCount(Events.GuildUnavailable)).toBe(0);
    });
    it("should_close_shared_analysis_pool_once_when_backend_shutdown_repeats", async () => {
        //given
        const context = setup();
        const analysis = {
            open: vi.fn(),
            close: vi.fn().mockResolvedValue(true),
        };
        const backend = await startMusicBackend(config, {
            ...context.dependencies,
            analysis,
        });

        opened.push(backend);
        await backend.commands.start.execute(request);
        //when
        const first = backend.close();
        const second = backend.close();

        //then
        expect(second).toBe(first);
        expect(await first).toBe(true);
        expect(analysis.close).toHaveBeenCalledOnce();
        expect(backend.readSnapshot(request.guildId)?.cleanupComplete).toBe(
            true,
        );
    });
    it("should_preserve_audio_cleanup_result_when_optional_analysis_shutdown_is_unconfirmed", async () => {
        //given
        const context = setup();
        const analysis = {
            open: vi.fn(),
            close: vi.fn().mockResolvedValue(false),
        };
        const backend = await startMusicBackend(config, {
            ...context.dependencies,
            analysis,
        });

        opened.push(backend);
        await backend.commands.start.execute(request);
        context.runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.waitFor(() =>
            expect(backend.readSnapshot(request.guildId)?.state).toBe(
                "completed",
            ),
        );
        expect(analysis.close).not.toHaveBeenCalled();
        //when
        const clean = await backend.close();

        //then
        expect(clean).toBe(false);
        expect(backend.readSnapshot(request.guildId)).toMatchObject({
            state: "completed",
            cleanupComplete: true,
        });
        expect(analysis.close).toHaveBeenCalledOnce();
        expect(context.client.destroy).toHaveBeenCalledOnce();
    });
    it("should_avoid_client_when_ffmpeg_verification_fails", async () => {
        //given
        const context = setup();

        context.verify.mockRejectedValue(new Error("binary is missing"));
        //when & then
        await expect(
            startMusicBackend(config, context.dependencies),
        ).rejects.toMatchObject({
            message: "Music backend failed during FFmpeg verification.",
            cause: { message: "binary is missing" },
        });
        expect(context.createClient).not.toHaveBeenCalled();
    });
    it("should_clean_client_and_preserve_private_cause_when_login_fails", async () => {
        //given
        const context = setup();
        const cause = new Error(config.token);

        vi.mocked(context.client.login).mockRejectedValue(cause);
        //when & then
        await expect(
            startMusicBackend(config, context.dependencies),
        ).rejects.toMatchObject({
            message: "Music backend failed during Discord connection.",
            cause,
        });
        expect(context.client.destroy).toHaveBeenCalledOnce();
    });
    it("should_clean_client_when_shutdown_arrives_during_login", async () => {
        //given
        const context = setup();
        const cancellation = new AbortController();
        const login = deferred<string>();

        vi.mocked(context.client.login).mockReturnValue(login.promise);
        const starting = startMusicBackend(config, {
            ...context.dependencies,
            signal: cancellation.signal,
        });
        const rejected = expect(starting).rejects.toThrow("Discord connection");

        await vi.waitFor(() =>
            expect(context.client.login).toHaveBeenCalledOnce(),
        );
        //when
        cancellation.abort();
        login.resolve(config.token);
        //then
        await rejected;
        expect(context.client.destroy).toHaveBeenCalledOnce();
    });
    it("should_bound_login_when_ready_event_never_arrives", async () => {
        //given
        vi.useFakeTimers();
        const context = setup();

        vi.mocked(context.client.login).mockResolvedValue(config.token);
        const result = startMusicBackend(config, context.dependencies);
        const rejected = expect(result).rejects.toThrow("Discord connection");

        //when
        await vi.advanceTimersByTimeAsync(20_000);
        //then
        await rejected;
        expect(context.client.destroy).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });
    it("should_report_unclean_shutdown_when_session_cleanup_is_incomplete", async () => {
        //given
        const context = setup();
        const backend = await open(context);

        await backend.commands.start.execute(request);
        context.runs[0]!.result.resolve({
            outcome: "failed",
            cleanupComplete: false,
        });
        await vi.waitFor(() =>
            expect(backend.readSnapshot(request.guildId)?.state).toBe("failed"),
        );
        //when
        const clean = await backend.close();

        //then
        expect(clean).toBe(false);
        expect(context.client.destroy).toHaveBeenCalledOnce();
    });
    it("should_report_unclean_shutdown_when_discord_client_cannot_be_closed", async () => {
        //given
        const context = setup();
        const backend = await open(context);

        vi.mocked(context.client.destroy).mockRejectedValue(
            new Error("private transport error"),
        );
        //when
        const clean = await backend.close();

        //then
        expect(clean).toBe(false);
        expect(backend.isReady()).toBe(false);
        expect(context.client.listenerCount(Events.ShardResume)).toBe(0);
    });
    it("should_keep_backend_events_anonymous_and_ordered_during_outages_and_source_failure", async () => {
        //given
        const context = setup();
        const lines: string[] = [];
        const log = new BackendLog({
            prune: async () => {},
            append: async (_timestamp, line) => {
                lines.push(line);
            },
        });

        onTestFinished(() => log.close());
        const backend = await startMusicBackend(config, {
            ...context.dependencies,
            log,
        });

        opened.push(backend);

        //when
        context.client.emit(
            Events.ShardError,
            new Error("Bearer private-token"),
            0,
        );
        context.client.emit(Events.ShardReconnecting, 1);
        context.client.emit(Events.ShardResume, 0, 0);
        expect(backend.isReady()).toBe(false);
        expect(log.metrics.snapshot()).toMatchObject({
            backend: "running",
            discord: "disconnected",
            disconnects: 1,
        });
        context.client.emit(Events.ShardReady, 1, new Set());
        expect(backend.isReady()).toBe(true);
        await backend.commands.start.execute(request);
        await backend.commands.start.execute(request);
        expect(log.metrics.snapshot().activeSessions).toBe(1);
        context.runs[0]!.result.resolve({
            outcome: "failed",
            cleanupComplete: true,
            error: {
                code: "SOURCE_UNAVAILABLE",
                message: "https://example.invalid/?token=private-token",
            },
            cause: new Error("Cookie: test-cookie"),
        });
        await vi.waitFor(() =>
            expect(backend.readSnapshot(request.guildId)?.state).toBe("failed"),
        );
        expect(backend.isReady()).toBe(true);
        expect(log.metrics.snapshot()).toMatchObject({
            backend: "running",
            activeSessions: 0,
            discord: "connected",
            failures: { skipped: 0, source: 1, playback: 0, last60s: 1 },
        });
        await backend.close();
        await backend.close();
        await log.close();

        //then
        expect(lines.map((line) => JSON.parse(line).event)).toEqual([
            "backend.ready",
            "discord.disconnected",
            "discord.recovered",
            "source.failed",
            "session.cleaned",
            "backend.stopping",
            "backend.stopped",
        ]);

        for (const hidden of [
            config.token,
            request.guildId,
            request.actorId,
            request.voiceChannelId,
            request.trackReference,
            "test-cookie",
            "example.invalid",
        ]) {
            expect(lines.join("")).not.toContain(hidden);
            expect(JSON.stringify(log.metrics.snapshot())).not.toContain(
                hidden,
            );
        }
    });

    it("should_count_concurrent_sessions_and_release_each_once_when_one_guild_stops", async () => {
        //given
        const context = setup();
        const log = new BackendLog({
            prune: async () => {},
            append: async () => {},
        });

        onTestFinished(() => log.close());
        const backend = await startMusicBackend(config, {
            ...context.dependencies,
            log,
        });

        opened.push(backend);
        await backend.commands.start.execute(request);
        await backend.commands.start.execute({
            ...request,
            guildId: "second-guild",
        });

        //when
        expect(log.metrics.snapshot().activeSessions).toBe(2);
        context.runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.waitFor(() =>
            expect(log.metrics.snapshot().activeSessions).toBe(1),
        );
        await backend.close();

        //then
        expect(log.metrics.snapshot()).toMatchObject({
            backend: "stopped",
            activeSessions: 0,
            failures: { last60s: 0 },
        });
    });

    it("should_report_incomplete_cleanup_and_invalidation_even_when_logs_cannot_be_written", async () => {
        //given
        const context = setup();
        const events: string[] = [];
        const warn = vi.fn();
        const log = new BackendLog(
            {
                prune: async () => {},
                append: async (_timestamp, line) => {
                    events.push(JSON.parse(line).event);

                    throw new Error("private-path");
                },
            },
            warn,
        );

        onTestFinished(() => log.close());
        const backend = await startMusicBackend(config, {
            ...context.dependencies,
            log,
        });

        opened.push(backend);

        //when
        await backend.commands.start.execute(request);
        context.runs[0]!.result.resolve({
            outcome: "failed",
            cleanupComplete: false,
            error: { code: "CLEANUP_INCOMPLETE", message: "test" },
        });
        await vi.waitFor(() =>
            expect(backend.readSnapshot(request.guildId)?.cleanupComplete).toBe(
                false,
            ),
        );
        context.client.emit(Events.Invalidated);
        context.client.emit(Events.ShardResume, 0, 0);
        expect(log.metrics.snapshot()).toMatchObject({
            discord: "invalidated",
            sessionCleanupFailures: 1,
            activeSessions: 0,
            failures: { last60s: 0 },
        });
        const clean = await backend.close();

        await log.close();

        //then
        expect(clean).toBe(false);
        expect(log.metrics.snapshot().backend).toBe("cleanup_failed");
        expect(warn).toHaveBeenCalledOnce();
        expect(events).toEqual([
            "backend.ready",
            "session.cleanup_failed",
            "discord.invalidated",
            "backend.stopping",
            "backend.cleanup_failed",
        ]);
    });
});
