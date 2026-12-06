import { EventEmitter } from "node:events";

import { Events, PermissionFlagsBits, PermissionsBitField } from "discord.js";
import type {
    Client,
    GuildMember,
    Role,
    VoiceChannel,
    VoiceState,
} from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { watchMusicVoiceAccess } from "@discordmusic/adapters/discord/music-voice-access.js";

function setup() {
    const client = new EventEmitter() as Client;
    const guild = { id: "123456789012345678" };
    const member = { id: "234567890123456789", guild } as GuildMember;
    const permissions = new PermissionsBitField([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.Speak,
    ]);
    const channel = {
        id: "345678901234567890",
        type: 2,
        guild,
        permissionsFor: vi.fn(() => permissions),
    } as unknown as VoiceChannel;
    const denied = vi.fn();
    const stop = watchMusicVoiceAccess(client, channel, member, denied);

    return { client, guild, member, permissions, channel, denied, stop };
}

describe("music voice access observation", () => {
    it.each([
        ["ViewChannel", PermissionFlagsBits.ViewChannel],
        ["Connect", PermissionFlagsBits.Connect],
        ["Speak", PermissionFlagsBits.Speak],
    ])(
        "should_deny_when_%s_is_revoked_in_channel_update",
        (_name, permission) => {
            //given
            const context = setup();

            context.permissions.remove(permission);
            //when
            context.client.emit(
                Events.ChannelUpdate,
                context.channel,
                context.channel,
            );
            //then
            expect(context.denied).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({
                    phase: "voice channel permissions revoked",
                }),
            );
        },
    );

    it.each(["update", "delete"])(
        "should_recheck_when_guild_role_%s_changes_effective_access",
        (event) => {
            //given
            const context = setup();
            const role = { guild: context.guild } as Role;

            context.permissions.remove(PermissionFlagsBits.Speak);

            //when
            if (event === "update") {
                context.client.emit(Events.GuildRoleUpdate, role, role);
            } else {
                context.client.emit(Events.GuildRoleDelete, role);
            }

            //then
            expect(context.denied).toHaveBeenCalledOnce();
        },
    );

    it("should_use_new_member_when_bot_roles_change", () => {
        //given
        const context = setup();
        const nextMember = { ...context.member } as GuildMember;

        vi.mocked(context.channel.permissionsFor).mockImplementation(
            (member) =>
                member === nextMember
                    ? new PermissionsBitField()
                    : context.permissions,
        );
        //when
        context.client.emit(
            Events.GuildMemberUpdate,
            context.member,
            nextMember,
        );
        //then
        expect(context.denied).toHaveBeenCalledOnce();
    });

    it("should_use_updated_channel_when_cache_object_is_replaced", () => {
        //given
        const context = setup();
        const next = {
            ...context.channel,
            permissionsFor: () => new PermissionsBitField(),
        } as unknown as VoiceChannel;

        //when
        context.client.emit(Events.ChannelUpdate, context.channel, next);
        //then
        expect(context.denied).toHaveBeenCalledOnce();
    });

    it("should_ignore_when_changes_belong_to_other_members_channels_or_guilds", () => {
        //given
        const context = setup();
        const otherGuild = { id: "999999999999999999" };
        const otherMember = {
            ...context.member,
            id: "888888888888888888",
        } as GuildMember;
        const otherRole = { guild: otherGuild } as Role;

        context.permissions.remove(PermissionFlagsBits.Speak);
        //when
        context.client.emit(Events.ChannelUpdate, context.channel, {
            ...context.channel,
            id: "777777777777777777",
        } as VoiceChannel);
        context.client.emit(Events.GuildRoleUpdate, otherRole, otherRole);
        context.client.emit(Events.GuildRoleDelete, otherRole);
        context.client.emit(Events.GuildMemberUpdate, otherMember, otherMember);
        context.client.emit(Events.GuildMemberUpdate, context.member, {
            ...context.member,
            guild: otherGuild,
        } as GuildMember);
        context.client.emit(
            Events.VoiceStateUpdate,
            {} as VoiceState,
            {
                id: otherMember.id,
                guild: context.guild,
                serverMute: true,
                channelId: context.channel.id,
            } as VoiceState,
        );
        //then
        expect(context.denied).not.toHaveBeenCalled();
        expect(context.channel.permissionsFor).toHaveBeenCalledOnce();
    });

    it("should_deny_immediately_when_access_is_lost_before_subscription", () => {
        //given
        const context = setup();

        context.stop();
        context.permissions.remove(PermissionFlagsBits.Speak);
        //when
        const stop = watchMusicVoiceAccess(
            context.client,
            context.channel,
            context.member,
            context.denied,
        );

        //then
        expect(context.denied).toHaveBeenCalledOnce();
        stop();
    });

    it("should_preserve_first_denial_when_access_is_restored_or_events_repeat", () => {
        //given
        const context = setup();

        context.permissions.remove(PermissionFlagsBits.Speak);
        //when
        context.client.emit(
            Events.ChannelUpdate,
            context.channel,
            context.channel,
        );
        context.permissions.add(PermissionFlagsBits.Speak);
        context.client.emit(
            Events.ChannelUpdate,
            context.channel,
            context.channel,
        );
        context.permissions.remove(PermissionFlagsBits.Speak);
        context.client.emit(
            Events.ChannelUpdate,
            context.channel,
            context.channel,
        );
        //then
        expect(context.denied).toHaveBeenCalledOnce();
    });

    it("should_deny_when_bot_is_server_muted_in_active_channel", () => {
        //given
        const context = setup();

        //when
        context.client.emit(
            Events.VoiceStateUpdate,
            {} as VoiceState,
            {
                id: context.member.id,
                guild: context.guild,
                channelId: context.channel.id,
                serverMute: true,
            } as VoiceState,
        );
        //then
        expect(context.denied).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ phase: "voice playback muted" }),
        );
    });

    it("should_keep_session_when_bot_is_only_self_deafened", () => {
        //given
        const context = setup();

        //when
        context.client.emit(
            Events.VoiceStateUpdate,
            {} as VoiceState,
            {
                id: context.member.id,
                guild: context.guild,
                channelId: context.channel.id,
                serverMute: false,
                selfDeaf: true,
            } as VoiceState,
        );
        //then
        expect(context.denied).not.toHaveBeenCalled();
    });

    it("should_report_safe_failure_when_permission_calculation_throws", () => {
        //given
        const context = setup();
        const cause = new Error("private SDK details");

        vi.mocked(context.channel.permissionsFor).mockImplementation(() => {
            throw cause;
        });
        //when
        context.client.emit(
            Events.ChannelUpdate,
            context.channel,
            context.channel,
        );
        //then
        expect(context.denied).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                phase: "voice channel permissions check",
                cause,
            }),
        );
        expect(context.denied.mock.calls[0]![0].message).not.toContain(
            "private SDK details",
        );
    });

    it("should_remove_only_own_listeners_when_observation_stops", () => {
        //given
        const context = setup();
        const unrelated = vi.fn();

        context.client.on(Events.ChannelUpdate, unrelated);
        context.permissions.remove(PermissionFlagsBits.Speak);
        //when
        context.stop();
        context.stop();
        context.client.emit(
            Events.ChannelUpdate,
            context.channel,
            context.channel,
        );
        //then
        expect(context.denied).not.toHaveBeenCalled();
        expect(unrelated).toHaveBeenCalledOnce();
        expect(context.client.listenerCount(Events.ChannelUpdate)).toBe(1);

        for (const event of [
            Events.GuildRoleUpdate,
            Events.GuildRoleDelete,
            Events.GuildMemberUpdate,
            Events.VoiceStateUpdate,
        ]) {
            expect(context.client.listenerCount(event)).toBe(0);
        }
    });
});
