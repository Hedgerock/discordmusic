import { Client, MessageFlags } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import {
    attributionContent,
    publishAttribution,
} from "@discordmusic/adapters/discord/music-attribution.js";

function setup() {
    const client = new Client({
        intents: [],
        rest: { hashSweepInterval: 0, handlerSweepInterval: 0 },
    });
    const post = vi
        .spyOn(client.rest, "post")
        .mockResolvedValue({ id: "456789012345678901" });
    const remove = vi.spyOn(client.rest, "delete").mockResolvedValue(undefined);

    return { client, post, remove };
}

describe("session attribution", () => {
    it("should_publish_credit_and_terms_without_mentions_or_embeds", async () => {
        //given
        const context = setup();
        //when
        const message = await publishAttribution(
            context.client,
            "345678901234567890",
            new AbortController().signal,
        );

        //then
        expect(context.post).toHaveBeenCalledWith(
            "/channels/345678901234567890/messages",
            expect.objectContaining({
                body: {
                    content: attributionContent(),
                    allowed_mentions: { parse: [] },
                    flags: MessageFlags.SuppressEmbeds,
                },
                signal: expect.any(AbortSignal),
            }),
        );
        expect(attributionContent()).toContain("Music by Purrple Cat");
        expect(attributionContent()).toContain(
            "creativecommons.org/licenses/by/4.0/",
        );
        expect(attributionContent()).toContain("ApiTerms.pdf");
        expect(attributionContent()).toContain("privacy-policy");
        expect(attributionContent().length).toBeLessThan(2_000);
        await message.close();
        await message.close();
        expect(context.remove).toHaveBeenCalledOnce();
        await context.client.destroy();
    });

    it("should_treat_missing_message_as_released_when_already_deleted", async () => {
        //given
        const context = setup();

        context.remove.mockRejectedValueOnce({ code: 10008 });
        const message = await publishAttribution(
            context.client,
            "345678901234567890",
            new AbortController().signal,
        );

        //when & then
        await expect(message.close()).resolves.toBeUndefined();
        await context.client.destroy();
    });

    it("should_propagate_delete_failure_when_remote_cleanup_fails", async () => {
        //given
        const context = setup();
        const cause = new Error("delete failed");

        context.remove.mockRejectedValueOnce(cause);
        const message = await publishAttribution(
            context.client,
            "345678901234567890",
            new AbortController().signal,
        );

        //when & then
        await expect(message.close()).rejects.toBe(cause);
        await context.client.destroy();
    });
});
