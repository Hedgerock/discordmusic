import { ChannelType, Client, Collection } from "discord.js";
import type {
    Guild,
    GuildBasedChannel,
    GuildMember,
    VoiceState,
} from "discord.js";
import { describe, expect, it, vi } from "vitest";

import {
    DiscordWebDirectory,
    GuildChannelReads,
} from "@discordmusic/adapters/discord/web-directory.js";
import {
    deferred,
    sessionRequest as request,
} from "../support/session-fixture.js";

function setup() {
    const client = new Client({
        intents: [],
        rest: { hashSweepInterval: 0, handlerSweepInterval: 0 },
    });
    const permissions = { has: vi.fn(() => true) };
    const guild = {
        id: request.guildId,
        name: "Configured guild",
        available: true,
        icon: null as string | null,
        members: { fetch: vi.fn().mockResolvedValue({ id: request.actorId }) },
        channels: {
            fetch: vi.fn(),
            cache: new Collection<string, GuildBasedChannel>(),
        },
        voiceStates: { cache: new Collection<string, VoiceState>() },
    };
    const voice = {
        id: request.voiceChannelId,
        name: "Voice",
        type: ChannelType.GuildVoice,
        guild,
        permissionsFor: () => permissions,
    };
    const stage = {
        ...voice,
        id: "345678901234567890",
        type: ChannelType.GuildStageVoice,
    };

    guild.channels.cache.set(voice.id, voice as unknown as GuildBasedChannel);
    guild.channels.cache.set(stage.id, stage as unknown as GuildBasedChannel);
    guild.channels.fetch.mockResolvedValue(guild.channels.cache);
    guild.voiceStates.cache.set(request.actorId, {
        channelId: voice.id,
    } as VoiceState);
    client.guilds.cache.set(guild.id, guild as unknown as Guild);
    const ready = vi.fn(() => true);
    const cancellation = new AbortController();
    const reads = new GuildChannelReads();
    const directory = new DiscordWebDirectory(
        client,
        ready,
        cancellation.signal,
        reads,
    );

    return {
        client,
        guild,
        permissions,
        ready,
        cancellation,
        directory,
        reads,
    };
}
describe("fresh Discord web directory", () => {
    it("should_show_only_the_first_three_human_peers_in_the_confirmed_room", () => {
        //given
        const { guild, directory, permissions, ready } = setup();
        const room = { guildId: guild.id, channelId: request.voiceChannelId };
        const add = (
            id: string,
            displayName: string,
            avatar: string | null = null,
            bot = false,
            channelId = room.channelId,
        ) =>
            guild.voiceStates.cache.set(id, {
                id,
                channelId,
                member: { displayName, user: { bot, avatar } },
            } as unknown as VoiceState);

        add(request.actorId, "А");
        add("30", "Alice 10");
        add("29", "Alice 2");
        add("28", "Zoë");
        add("27", "Яна", "../private");
        add("26", "Борис", "a".repeat(32));
        add("25", "Алиса", null, true);
        add("24", "Алекс", null, false, "999");
        guild.voiceStates.cache.set("23", {
            channelId: room.channelId,
        } as VoiceState);

        //when
        const result = directory.voicePeers(request.actorId, room);

        //then
        expect(result).toEqual({
            total: 5,
            preview: [
                {
                    displayName: "Борис",
                    avatarUrl: `https://cdn.discordapp.com/avatars/26/${"a".repeat(32)}.png?size=64`,
                },
                { displayName: "Яна" },
                { displayName: "Alice 2" },
            ],
        });
        expect(directory.voicePeers("24", room)).toBeUndefined();
        permissions.has.mockReturnValue(false);
        expect(directory.voicePeers(request.actorId, room)).toBeUndefined();
        permissions.has.mockReturnValue(true);
        ready.mockReturnValue(false);
        expect(directory.voicePeers(request.actorId, room)).toBeUndefined();
        expect(guild.members.fetch).not.toHaveBeenCalled();
        expect(guild.channels.fetch).not.toHaveBeenCalled();
    });

    it("should_share_only_the_pending_channel_list_while_filtering_each_listener_separately", async () => {
        //given
        const { client, ready, guild, reads, directory } = setup();
        const second = new DiscordWebDirectory(
            client,
            ready,
            new AbortController().signal,
            reads,
        );
        const other = "567890123456789012";
        const pending = deferred<typeof guild.channels.cache>();

        guild.channels.fetch.mockReturnValueOnce(pending.promise);
        guild.members.fetch.mockImplementation(async ({ user }) => ({
            id: user,
        }));
        const voice = guild.channels.cache.get(request.voiceChannelId)!;

        Object.defineProperty(voice, "permissionsFor", {
            value: (member: GuildMember) => ({
                has: () => member.id === request.actorId,
            }),
        });

        //when
        const a = directory.listVoiceChannels(request.actorId, guild.id);
        const b = second.listVoiceChannels(other, guild.id);

        await vi.waitFor(() =>
            expect(guild.channels.fetch).toHaveBeenCalledOnce(),
        );
        pending.resolve(guild.channels.cache);

        //then
        expect(await a).toMatchObject({
            status: "available",
            channels: [{ isCurrent: true }],
        });
        expect(await b).toEqual({ status: "available", channels: [] });
        expect(guild.members.fetch).toHaveBeenCalledTimes(2);
        expect(guild.channels.fetch).toHaveBeenCalledOnce();
        await second.listVoiceChannels(other, guild.id);
        expect(guild.channels.fetch).toHaveBeenCalledTimes(2);
        await client.destroy();
    });
    it("should_retry_immediately_after_a_channel_read_error", async () => {
        //given
        const { client, guild, directory } = setup();

        guild.channels.fetch.mockRejectedValueOnce(new Error("unavailable"));

        //when
        const failed = await directory.listVoiceChannels(
            request.actorId,
            guild.id,
        );
        const next = await directory.listVoiceChannels(
            request.actorId,
            guild.id,
        );

        //then
        expect(failed.status).toBe("rejected");
        expect(next.status).toBe("available");
        expect(guild.channels.fetch).toHaveBeenCalledTimes(2);
        await client.destroy();
    });
    it.each(["abort", "disconnect"])(
        "should_keep_the_replacement_read_when_a_late_response_arrives_after_%s",
        async (reason) => {
            //given
            const { client, guild, reads, cancellation } = setup();
            const key = guild as unknown as Guild;
            const old = deferred<typeof guild.channels.cache>();
            const pending = deferred<typeof guild.channels.cache>();
            const signal = new AbortController().signal;

            guild.channels.fetch
                .mockReturnValueOnce(old.promise)
                .mockReturnValueOnce(pending.promise);
            const previous = reads.read(key, cancellation.signal);

            //when
            if (reason === "abort") {
                cancellation.abort();
            } else {
                reads.clear();
            }

            const fresh = reads.read(key, signal);

            old.resolve(guild.channels.cache);

            if (reason === "disconnect") {
                await expect(previous).rejects.toThrow(
                    "Discord connection changed",
                );
            } else {
                await previous;
            }

            //then
            expect(reads.read(key, signal)).toBe(fresh);
            expect(guild.channels.fetch).toHaveBeenCalledTimes(2);
            pending.resolve(guild.channels.cache);
            await fresh;
            await client.destroy();
        },
    );
    it("should_return_only_present_guilds_with_fresh_membership_when_list_is_requested", async () => {
        //given
        const context = setup();
        //when
        const result = await context.directory.listGuilds(request.actorId, [
            request.guildId,
            "987654321098765432",
        ]);

        //then
        expect(result).toEqual({
            status: "available",
            guilds: [
                {
                    id: request.guildId,
                    name: "Configured guild",
                    hasCurrentVoice: true,
                },
            ],
        });
        expect(context.guild.channels.fetch).not.toHaveBeenCalled();
        expect(context.guild.members.fetch).toHaveBeenCalledExactlyOnceWith({
            user: request.actorId,
            force: true,
        });
    });
    it.each(["absent", "stage", "uncached", "forbidden"] as const)(
        "should_omit_voice_hint_when_current_channel_is_%s",
        async (reason) => {
            //given
            const { guild, permissions, directory } = setup();

            if (reason === "absent") {
                guild.voiceStates.cache.delete(request.actorId);
            } else if (reason === "stage") {
                guild.voiceStates.cache.set(request.actorId, {
                    channelId: "345678901234567890",
                } as VoiceState);
            } else if (reason === "uncached") {
                guild.channels.cache.clear();
            } else {
                permissions.has.mockReturnValue(false);
            }

            //when
            const result = await directory.listGuilds(request.actorId, [
                guild.id,
            ]);

            //then
            expect(result).toEqual({
                status: "available",
                guilds: [{ id: guild.id, name: guild.name }],
            });
            expect(guild.channels.fetch).not.toHaveBeenCalled();
        },
    );
    it.each(["a".repeat(32), `a_${"b".repeat(32)}`])(
        "should_include_fixed_guild_icon_when_discord_hash_is_valid: %s",
        async (hash) => {
            //given
            const context = setup();

            context.guild.icon = hash;
            //when
            const result = await context.directory.listGuilds(request.actorId, [
                request.guildId,
            ]);

            //then
            expect(result).toEqual({
                status: "available",
                guilds: [
                    {
                        id: request.guildId,
                        name: "Configured guild",
                        hasCurrentVoice: true,
                        iconUrl: `https://cdn.discordapp.com/icons/${request.guildId}/${hash}.png?size=64`,
                    },
                ],
            });
            expect(context.guild.members.fetch).toHaveBeenCalledOnce();
        },
    );
    it.each([
        null,
        "",
        "not-a-hash",
        "a".repeat(31),
        "a".repeat(33),
        "https://other.test/icon.png",
        "../private",
    ])(
        "should_keep_guild_without_icon_when_discord_hash_is_absent_or_invalid: %s",
        async (hash) => {
            //given
            const context = setup();

            context.guild.icon = hash;
            //when
            const result = await context.directory.listGuilds(request.actorId, [
                request.guildId,
            ]);

            //then
            expect(result).toEqual({
                status: "available",
                guilds: [
                    {
                        id: request.guildId,
                        name: "Configured guild",
                        hasCurrentVoice: true,
                    },
                ],
            });
        },
    );
    it("should_hide_guild_when_user_is_no_longer_a_member", async () => {
        //given
        const context = setup();

        context.guild.members.fetch.mockRejectedValue({ code: 10007 });
        //when
        const result = await context.directory.listGuilds(request.actorId, [
            request.guildId,
        ]);

        //then
        expect(result).toEqual({ status: "available", guilds: [] });
    });
    it("should_return_only_ordinary_accessible_channels_and_current_voice_when_channels_are_requested", async () => {
        //given
        const context = setup();
        //when
        const result = await context.directory.listVoiceChannels(
            request.actorId,
            request.guildId,
        );

        //then
        expect(result).toEqual({
            status: "available",
            channels: [
                { id: request.voiceChannelId, name: "Voice", isCurrent: true },
            ],
        });
        expect(context.guild.members.fetch).toHaveBeenCalledWith({
            user: request.actorId,
            force: true,
        });
        expect(context.guild.channels.fetch).toHaveBeenCalledOnce();
    });
    it("should_recheck_permissions_on_next_read_when_role_access_is_revoked", async () => {
        //given
        const context = setup();

        await context.directory.listVoiceChannels(
            request.actorId,
            request.guildId,
        );
        context.permissions.has.mockReturnValue(false);
        //when
        const result = await context.directory.listVoiceChannels(
            request.actorId,
            request.guildId,
        );

        //then
        expect(result).toEqual({ status: "available", channels: [] });
        expect(context.guild.members.fetch).toHaveBeenCalledTimes(2);
    });
    it("should_discard_pending_result_when_runtime_loses_readiness", async () => {
        //given
        const context = setup();
        const member = deferred<GuildMember>();

        context.guild.members.fetch.mockReturnValue(member.promise);
        const result = context.directory.listVoiceChannels(
            request.actorId,
            request.guildId,
        );

        //when
        context.ready.mockReturnValue(false);
        member.resolve({ id: request.actorId } as GuildMember);
        //then
        expect(await result).toEqual({
            status: "rejected",
            code: "DISCORD_UNAVAILABLE",
        });
        expect(context.guild.channels.fetch).not.toHaveBeenCalled();
    });
    it("should_fail_closed_without_private_details_when_discord_fetch_fails", async () => {
        //given
        const context = setup();

        context.guild.members.fetch.mockRejectedValue(
            new Error("private-token"),
        );
        //when
        const result = await context.directory.listVoiceChannels(
            request.actorId,
            request.guildId,
        );

        //then
        expect(result).toEqual({
            status: "rejected",
            code: "DISCORD_UNAVAILABLE",
        });
    });
});
