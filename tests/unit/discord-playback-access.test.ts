import { ChannelType, Client, Collection } from "discord.js";
import type {
    Guild,
    GuildMember,
    TextChannel,
    VoiceChannel,
    VoiceState,
} from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DiscordPlaybackAccess } from "@discordmusic/adapters/discord/playback-access.js";
import {
    deferred,
    sessionRequest as request,
} from "../support/session-fixture.js";

function setup(installed?: (id: string) => boolean) {
    const client = new Client({
        intents: [],
        rest: { hashSweepInterval: 0, handlerSweepInterval: 0 },
    });
    const member = { id: request.actorId } as GuildMember;
    const guild = {
        id: request.guildId,
        available: true,
        members: {
            fetch: vi.fn().mockResolvedValue(member),
            fetchMe: vi.fn().mockResolvedValue({ id: "bot" }),
        },
        voiceStates: { cache: new Collection<string, VoiceState>() },
    };

    guild.voiceStates.cache.set(request.actorId, {
        channelId: request.voiceChannelId,
    } as VoiceState);
    client.guilds.cache.set(request.guildId, guild as unknown as Guild);
    const actorPermissions = { has: vi.fn(() => true) };
    const botPermissions = { has: vi.fn(() => true) };
    const voice = {
        id: request.voiceChannelId,
        type: ChannelType.GuildVoice,
        guild,
        permissionsFor: (value: GuildMember) =>
            value === member ? actorPermissions : botPermissions,
    };
    const text = {
        id: "345678901234567890",
        type: ChannelType.GuildText,
        guild,
        permissionsFor: () => botPermissions,
    };

    vi.spyOn(client.channels, "fetch").mockImplementation(async (id) =>
        id === request.voiceChannelId
            ? (voice as unknown as VoiceChannel)
            : (text as unknown as TextChannel),
    );
    const ready = vi.fn(() => true);
    const cancellation = new AbortController();
    const access = new DiscordPlaybackAccess(
        client,
        new Map([
            [
                request.guildId,
                {
                    guildId: request.guildId,
                    textChannelId: "345678901234567890",
                },
            ],
        ]),
        ready,
        cancellation.signal,
        installed,
    );

    return {
        client,
        guild,
        voice,
        text,
        member,
        ready,
        cancellation,
        actorPermissions,
        botPermissions,
        access,
        check: (action: "start" | "stop" | "read" = "start") =>
            access.check(
                request.guildId,
                request.actorId,
                request.voiceChannelId,
                action,
            ),
    };
}
describe("fresh Discord playback access", () => {
    afterEach(() => vi.useRealTimers());
    it("should_deny_stale_cached_guilds_and_revoke_an_inflight_check_on_removal", async () => {
        //given
        let installed = false;
        const context = setup(() => installed);

        //when & then
        expect(await context.check("read")).toEqual({
            status: "rejected",
            code: "GUILD_UNAVAILABLE",
        });
        installed = true;
        const pending = context.check();

        installed = false;
        expect(await pending).toEqual({
            status: "rejected",
            code: "GUILD_UNAVAILABLE",
        });
        installed = true;
        expect(await context.check("read")).toMatchObject({
            status: "available",
        });
    });
    it("should_reuse_the_voice_read_only_within_one_start_check", async () => {
        //given
        const context = setup();
        const fetch = vi.mocked(context.client.channels.fetch);

        //when
        const first = await context.check();

        context.botPermissions.has.mockReturnValue(false);
        const second = await context.check();

        //then
        expect(first).toMatchObject({ status: "available", botCanPlay: true });
        expect(second).toMatchObject({
            status: "available",
            botCanPlay: false,
        });
        expect(fetch.mock.calls.map(([id]) => id)).toEqual([
            request.voiceChannelId,
            "345678901234567890",
            request.voiceChannelId,
            "345678901234567890",
        ]);
        expect(context.guild.members.fetchMe).toHaveBeenCalledTimes(2);
        await context.client.destroy();
    });
    it("should_return_verified_server_nickname_when_member_is_fetched_for_control", async () => {
        //given
        const context = setup();

        Object.defineProperty(context.member, "displayName", {
            value: "Server nickname",
        });

        //when
        const result = await context.check();

        //then
        expect(result).toMatchObject({
            status: "available",
            actorDisplayName: "Server nickname",
        });
        expect(context.guild.members.fetch).toHaveBeenCalledWith({
            user: request.actorId,
            force: true,
        });
        await context.client.destroy();
    });
    it("should_fetch_member_and_channel_for_each_action_when_user_is_eligible", async () => {
        //given
        const context = setup();

        //when
        await context.check();
        const second = await context.check("stop");

        //then
        expect(context.guild.members.fetch).toHaveBeenCalledTimes(2);
        expect(context.guild.members.fetch).toHaveBeenLastCalledWith({
            user: request.actorId,
            force: true,
        });
        expect(context.client.channels.fetch).toHaveBeenCalledWith(
            request.voiceChannelId,
            {
                force: true,
            },
        );
        expect(second).toMatchObject({
            status: "available",
            actorVoiceChannelId: request.voiceChannelId,
            canView: true,
            canConnect: true,
        });
    });
    it("should_require_bot_permissions_for_start_only_when_text_permission_is_revoked", async () => {
        //given
        const context = setup();

        context.botPermissions.has.mockReturnValue(false);
        //when
        const start = await context.check();
        const stop = await context.check("stop");

        //then
        expect(start).toMatchObject({ status: "available", botCanPlay: false });
        expect(stop).toMatchObject({
            status: "available",
            canView: true,
            canConnect: true,
        });
        expect(context.guild.members.fetchMe).toHaveBeenCalledOnce();
    });
    it("should_use_current_gateway_voice_when_actor_leaves_during_fetch", async () => {
        //given
        const context = setup();
        const fetched = deferred<GuildMember>();

        context.guild.members.fetch.mockReturnValue(fetched.promise);
        const result = context.check("stop");

        //when
        context.guild.voiceStates.cache.delete(request.actorId);
        fetched.resolve(context.member);
        //then
        expect(await result).toMatchObject({
            status: "available",
            actorVoiceChannelId: null,
        });
    });
    it.each(["type", "guild"])(
        "should_reject_channel_when_%s_does_not_match",
        async (condition) => {
            //given
            const context = setup();

            if (condition === "type") {
                context.voice.type = ChannelType.GuildStageVoice;
            } else {
                context.voice.guild = { ...context.guild, id: "other-guild" };
            }

            //when
            const result = await context.check();

            //then
            expect(result).toEqual({
                status: "rejected",
                code: "INVALID_CHANNEL",
            });
            expect(context.guild.members.fetchMe).not.toHaveBeenCalled();
        },
    );
    it("should_fail_closed_when_membership_is_lost_or_discord_is_unreachable", async () => {
        //given
        const context = setup();

        context.guild.members.fetch
            .mockRejectedValueOnce({ code: 10007, token: "private" })
            .mockRejectedValueOnce(new Error("private network details"));
        //when
        const removed = await context.check();
        const unavailable = await context.check();

        //then
        expect(removed).toEqual({ status: "rejected", code: "FORBIDDEN" });
        expect(unavailable).toEqual({
            status: "rejected",
            code: "DISCORD_UNAVAILABLE",
        });
    });
    it("should_check_membership_without_voice_requirement_when_idle_snapshot_is_read", async () => {
        //given
        const context = setup();
        //when
        const result = await context.access.check(
            request.guildId,
            request.actorId,
            null,
            "read",
        );

        //then
        expect(result).toMatchObject({ status: "available", canView: true });
        expect(context.guild.members.fetch).toHaveBeenCalledOnce();
        expect(context.client.channels.fetch).not.toHaveBeenCalled();
    });
    it("should_bound_access_check_when_discord_never_answers", async () => {
        //given
        vi.useFakeTimers();
        const context = setup();

        context.guild.members.fetch.mockReturnValue(new Promise(() => {}));
        //when
        const result = context.check();

        await vi.advanceTimersByTimeAsync(20_000);
        //then
        expect(await result).toEqual({
            status: "rejected",
            code: "DISCORD_UNAVAILABLE",
        });
        expect(vi.getTimerCount()).toBe(0);
    });
});
