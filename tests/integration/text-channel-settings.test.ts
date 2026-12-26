import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ChannelType, Client, Events } from "discord.js";
import type { Guild, TextChannel } from "discord.js";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { DiscordWebDirectory } from "@discordmusic/adapters/discord/web-directory.js";
import { WebSessions } from "@discordmusic/adapters/auth/web-sessions.js";
import { startMusicBackend } from "@discordmusic/app/start-music-backend.js";
import { readPersistentConfig } from "@discordmusic/app/persistent-config.js";

import { queueRuntimeFromRunner } from "../support/queue-runtime.js";
import { sessionRequest } from "../support/session-fixture.js";

const id = "345678901234567890";
const other = "345678901234567891";
const music = "456789012345678901";
const backup = "456789012345678902";
const actorId = "567890123456789012";
const publicOrigin = "http://127.0.0.1:3000";

async function setup() {
    const client = new Client({
        intents: [],
        rest: { hashSweepInterval: 0, handlerSweepInterval: 0 },
    });

    vi.spyOn(client, "isReady").mockReturnValue(true);
    vi.spyOn(client, "destroy").mockResolvedValue();
    vi.spyOn(client, "login").mockImplementation(async () => {
        client.emit(Events.ClientReady, client as Client<true>);

        return "test-token";
    });
    const state = { manage: true, send: true, view: true };
    const bot = { id: "123" };
    const actor = { id: actorId, permissions: { has: () => state.manage } };
    const make = (
        channelId: string,
        name: string,
        guildId = id,
        type = ChannelType.GuildText,
    ) => ({
        id: channelId,
        guild: { id: guildId },
        guildId,
        name,
        type,
        parent: { name: "Shared", permissionsFor: () => ({ has: () => true }) },
        permissionsFor: (member: unknown) => ({
            has: () =>
                member === bot
                    ? state.send && name !== "read-only"
                    : state.view && name !== "hidden",
        }),
    });
    const channels = new Map(
        [
            make(music, "music"),
            make(backup, "backup"),
            make("101", "hidden"),
            make("102", "read-only"),
            make("103", "foreign", other),
            make("104", "stage", id, ChannelType.GuildVoice),
        ].map((entry) => [entry.id, entry]),
    );
    const fetchChannels = vi.fn(async () => channels);
    const guild = {
        id,
        name: "Test",
        available: true,
        members: {
            fetch: vi.fn().mockResolvedValue(actor),
            fetchMe: vi.fn().mockResolvedValue(bot),
            me: bot,
        },
        channels: { cache: channels, fetch: fetchChannels },
        voiceStates: { cache: new Map() },
    };

    client.guilds.cache.set(id, guild as unknown as Guild);
    const directory = mkdtempSync(join(tmpdir(), "music-settings-"));
    const file = join(directory, "settings.sqlite");
    const env = {
        DISCORD_TOKEN: "test-token",
        DISCORD_GUILD_DISCOVERY: "1",
        SERVER_PORT: "0",
    };
    const read = () => readPersistentConfig(env, file);
    const { config, settings } = read();
    const store = new WebSessions();
    const login = store.begin();

    store.claim(login.attempt.state, login.browser);
    const session = store.finish(login.attempt, {
        user: { id: actorId, displayName: "Listener" },
        accessToken: "private-token",
        expiresAt: Date.now() + 60000,
    });
    const backend = await startMusicBackend(
        {
            ...config,
            auth: {
                publicOrigin,
                clientId: "678901234567890123",
                clientSecret: "private-secret",
                secureCookies: false,
            },
        },
        {
            settings,
            createClient: () => client,
            createAccess: () => ({
                check: async () => ({
                    status: "available" as const,
                    actorVoiceChannelId: sessionRequest.voiceChannelId,
                    canView: true,
                    canConnect: true,
                    botCanPlay: true,
                }),
            }),
            createRunner: () => (queue, signal, changed) =>
                queueRuntimeFromRunner(
                    queue,
                    signal,
                    changed,
                    async (_input, child) => {
                        await new Promise<void>((resolve) => {
                            if (child.aborted) {
                                resolve();
                            } else {
                                child.addEventListener(
                                    "abort",
                                    () => resolve(),
                                    { once: true },
                                );
                            }
                        });

                        return { outcome: "stopped", cleanupComplete: true };
                    },
                ),
            verify: vi.fn().mockResolvedValue(undefined),
            webAuth: {
                store,
                provider: {
                    authorizationUrl: () => "",
                    exchange: async () => {
                        throw new Error();
                    },
                    guildIds: vi.fn(),
                    memberships: vi.fn().mockResolvedValue([{ id }]),
                },
                directory: (signal) =>
                    new DiscordWebDirectory(client, () => true, signal),
            },
        },
    );

    onTestFinished(async () => {
        await backend.close();
        rmSync(directory, { recursive: true, force: true });
    });
    client.emit(
        Events.Raw,
        { t: "READY", d: { guilds: [{ id }, { id: other }] } },
        0,
    );
    const base = "http://127.0.0.1:" + backend.address.port + "/api/";
    const headers = { Cookie: "dm_session=" + session.token };
    const get = (path: string) => fetch(base + path, { headers });
    const path = "guilds/" + id + "/text-channel";
    const info = async () =>
        (await (await get("session")).json()) as {
            voiceRevision: string;
            csrfToken: string;
        };
    const csrf = (await info()).csrfToken;
    const post = (body: object, extra: Record<string, string> = {}) =>
        fetch(base + path, {
            method: "POST",
            headers: {
                ...headers,
                Origin: publicOrigin,
                "X-CSRF-Token": csrf,
                "Content-Type": "application/json",
                ...extra,
            },
            body: JSON.stringify(body),
        });
    const list = async () =>
        (await (await get(path)).json()) as {
            version: string;
            selected: string | null;
        };
    const servers = async () => await (await get("guilds")).json();

    return {
        state,
        channels,
        fetchChannels,
        get,
        post,
        list,
        servers,
        info,
        path,
        base,
        backend,
        read,
        client,
    };
}

describe("Guild text channel settings", () => {
    it("should_activate_the_text_channel_without_restart_and_restore_it_from_sqlite", async () => {
        //given
        const { info, servers, list, post, backend, get, read } = await setup();
        const before = await info();

        expect(await servers()).toEqual({
            guilds: [
                {
                    id,
                    name: "Test",
                    setupRequired: true,
                    canSetTextChannel: true,
                },
            ],
        });
        const choices = await list();

        expect(choices).toEqual({
            channels: [
                { id: music, name: "music", category: "Shared" },
                { id: backup, name: "backup", category: "Shared" },
            ],
            selected: null,
            unavailable: false,
            fixed: false,
            version: expect.any(String),
        });

        //when
        const saved = await post({
            version: choices.version,
            channelId: music,
        });

        //then
        expect(await saved.json()).toEqual({ saved: true });
        expect((await info()).voiceRevision).not.toBe(before.voiceRevision);
        expect(await servers()).toEqual({
            guilds: [{ id, name: "Test", canSetTextChannel: true }],
        });
        expect((await get("guilds/" + id + "/voice-channels")).status).toBe(
            200,
        );
        expect(backend.readSnapshot(id)?.state).toBe("idle");
        expect((await list()).selected).toBe(music);
        expect(
            (await post({ version: choices.version, channelId: backup }))
                .status,
        ).toBe(409);
        expect(read().config.guilds).toEqual([
            { guildId: id, textChannelId: music },
        ]);
    });

    it("should_recheck_text_channel_membership_visibility_csrf_and_discord_permissions_before_saving", async () => {
        //given
        const { list, post, state, path, base, get, read } = await setup();
        const { version } = await list();
        const body = { version, channelId: music };

        //when & then
        expect((await fetch(base + path)).status).toBe(401);
        expect((await get("guilds/" + other + "/text-channel")).status).toBe(
            403,
        );
        expect(
            (await post(body, { Origin: "http://localhost:3001" })).status,
        ).toBe(403);
        expect((await post(body, { "X-CSRF-Token": "invalid" })).status).toBe(
            403,
        );
        expect((await post({ ...body, guildId: other })).status).toBe(400);

        for (const channelId of ["101", "102", "103", "104", "105"]) {
            expect((await post({ version, channelId })).status).toBe(409);
        }

        state.view = false;
        expect((await post(body)).status).toBe(409);
        state.view = true;
        state.send = false;
        expect((await post(body)).status).toBe(409);
        state.send = true;
        state.manage = false;
        expect((await get(path)).status).toBe(403);
        expect((await post(body)).status).toBe(403);
        expect(read().config.guilds).toEqual([]);
    });

    it("should_report_text_channel_loss_and_wait_for_a_new_explicit_choice", async () => {
        //given
        const { client, info, servers, channels, list, post, read, state } =
            await setup();

        expect(
            (await post({ channelId: music, version: (await list()).version }))
                .status,
        ).toBe(200);
        const before = await info();

        //when
        state.send = false;
        expect(await servers()).toMatchObject({
            guilds: [{ textChannelIssue: "permissions" }],
        });
        state.send = true;
        const removed = channels.get(music);

        channels.delete(music);
        client.emit(Events.ChannelDelete, removed as unknown as TextChannel);

        //then
        expect((await info()).voiceRevision).not.toBe(before.voiceRevision);
        expect(await servers()).toMatchObject({
            guilds: [{ textChannelIssue: "missing" }],
        });
        const current = await list();

        expect(current).toMatchObject({ selected: null, unavailable: true });
        expect(read().config.guilds[0]?.textChannelId).toBe(music);
        expect(
            (await post({ version: current.version, channelId: backup }))
                .status,
        ).toBe(200);
        expect(read().config.guilds[0]?.textChannelId).toBe(backup);
    });

    it("should_block_text_channel_changes_while_the_room_is_active", async () => {
        //given
        const { list, post, backend, read } = await setup();

        expect(
            (await post({ channelId: music, version: (await list()).version }))
                .status,
        ).toBe(200);
        const start = await backend.commands.start.execute({
            ...sessionRequest,
            guildId: id,
            actorId,
        });

        expect(start.status).toBe("accepted");

        //when
        const response = await post({
            channelId: backup,
            version: (await list()).version,
        });

        //then
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { code: "SETTINGS_BUSY" },
        });
        expect(read().config.guilds[0]?.textChannelId).toBe(music);
    });

    it("should_recheck_manage_server_after_an_inflight_text_channel_read", async () => {
        //given
        const { list, post, fetchChannels, state, channels, read } =
            await setup();
        const { version } = await list();

        fetchChannels.mockImplementationOnce(async () => {
            state.manage = false;

            return channels;
        });

        //when
        const response = await post({ channelId: music, version });

        //then
        expect(response.status).toBe(403);
        expect(read().config.guilds).toEqual([]);
    });
});
