import { ChannelType, Client, Collection } from "discord.js";
import type {
    Guild,
    GuildBasedChannel,
    GuildMember,
    VoiceState,
} from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { DiscordWebDirectory } from "@discordmusic/adapters/discord/web-directory.js";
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
        channels: { fetch: vi.fn() },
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

    guild.channels.fetch.mockResolvedValue(
        new Collection<string, GuildBasedChannel | null>([
            [voice.id, voice as unknown as GuildBasedChannel],
            [stage.id, stage as unknown as GuildBasedChannel],
        ]),
    );
    guild.voiceStates.cache.set(request.actorId, {
        channelId: voice.id,
    } as VoiceState);
    client.guilds.cache.set(guild.id, guild as unknown as Guild);
    const ready = vi.fn(() => true);
    const cancellation = new AbortController();
    const directory = new DiscordWebDirectory(
        client,
        ready,
        cancellation.signal,
    );

    return { client, guild, permissions, ready, cancellation, directory };
}
describe("fresh Discord web directory", () => {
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
            guilds: [{ id: request.guildId, name: "Configured guild" }],
        });
        expect(context.guild.members.fetch).toHaveBeenCalledExactlyOnceWith({
            user: request.actorId,
            force: true,
        });
    });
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
                guilds: [{ id: request.guildId, name: "Configured guild" }],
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
