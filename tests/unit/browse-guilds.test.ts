import { describe, expect, it, vi } from "vitest";

import {
    BrowseGuilds,
    BrowseVoiceChannels,
} from "@discordmusic/core/use-case/browse-guilds.js";

const configured = ["123456789012345678"];

function setup() {
    const directory = {
        listGuilds: vi
            .fn()
            .mockResolvedValue({ status: "available", guilds: [] }),
        listVoiceChannels: vi
            .fn()
            .mockResolvedValue({ status: "available", channels: [] }),
    };

    return {
        directory,
        guilds: new BrowseGuilds(configured, directory),
        channels: new BrowseVoiceChannels(configured, directory),
    };
}
describe("configured OAuth directory intersection", () => {
    it("should_check_only_configured_memberships_when_oauth_contains_more_servers", async () => {
        //given
        const context = setup();

        //when
        await context.guilds.execute("actor", [...configured, "other"]);
        //then
        expect(context.directory.listGuilds).toHaveBeenCalledExactlyOnceWith(
            "actor",
            configured,
        );
    });
    it("should_return_empty_without_discord_call_when_no_configured_oauth_membership_exists", async () => {
        //given
        const context = setup();
        //when
        const result = await context.guilds.execute("actor", ["other"]);

        //then
        expect(result).toEqual({ status: "available", guilds: [] });
        expect(context.directory.listGuilds).not.toHaveBeenCalled();
    });
    it.each([
        ["other", ["other"]],
        [configured[0]!, []],
    ])(
        "should_deny_channel_listing_when_guild_is_not_in_both_scopes",
        async (guildId, ids) => {
            //given
            const context = setup();
            //when
            const result = await context.channels.execute(
                "actor",
                guildId,
                ids,
            );

            //then
            expect(result).toEqual({
                status: "rejected",
                code: "GUILD_UNAVAILABLE",
            });
            expect(context.directory.listVoiceChannels).not.toHaveBeenCalled();
        },
    );
    it("should_fail_closed_when_fresh_directory_lookup_throws", async () => {
        //given
        const context = setup();

        context.directory.listVoiceChannels.mockRejectedValue(
            new Error("private SDK details"),
        );
        //when
        const result = await context.channels.execute(
            "actor",
            configured[0]!,
            configured,
        );

        //then
        expect(result).toEqual({
            status: "rejected",
            code: "DISCORD_UNAVAILABLE",
        });
    });
});
