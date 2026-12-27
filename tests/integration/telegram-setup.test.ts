import {
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { setupTelegram } from "@discordmusic/telegram-setup.js";

const secret = "123456789:offline_only_bot_token_987654321";
const id = 1234567890123;

function fixture() {
    const cwd = mkdtempSync(join(tmpdir(), "music-pairing-"));

    onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
    const file = join(cwd, ".env.monitor");
    const post = vi.fn<typeof fetch>();

    vi.stubGlobal("fetch", post);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let challenge = "";
    const prompt = vi.fn(async (message: string) => {
        if (message.includes("BotFather")) {
            return secret;
        }

        challenge = message.split("\n").at(-1)!;

        return "";
    });
    const message = (
        chatId: number,
        type = "private",
        text = challenge,
        bot = false,
    ) => ({
        message: {
            chat: { type, id: chatId },
            from: { id: chatId, is_bot: bot },
            text,
        },
    });
    const output = () =>
        JSON.stringify([info.mock.calls, error.mock.calls, prompt.mock.calls]);

    return { file, cwd, post, prompt, message, output };
}

describe("Private monitor chat setup", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("should_pair_only_the_private_sender_of_the_fresh_challenge_without_echoing_credentials", async () => {
        //given
        const { file, post, prompt, message, output } = fixture();

        post.mockImplementation(async () =>
            Response.json({
                ok: true,
                result: [
                    message(777, "private", "old"),
                    message(888, "group"),
                    message(999, "private", undefined, true),
                    message(id),
                    message(id),
                ],
            }),
        );

        //when
        const status = await setupTelegram(file, prompt);

        //then
        expect(status).toBe(0);
        expect(prompt.mock.calls[1]?.[0]).toMatch(
            /discordmusic-[a-f0-9-]{36}$/,
        );
        expect(post).toHaveBeenCalledExactlyOnceWith(
            "https://api.telegram.org/bot" + secret + "/getUpdates",
            expect.objectContaining({
                method: "POST",
                redirect: "error",
                body: JSON.stringify({ limit: 100, timeout: 0 }),
                signal: expect.any(AbortSignal),
            }),
        );
        expect(readFileSync(file, "utf8")).toBe(
            "MONITOR_TELEGRAM_BOT_TOKEN=" +
                secret +
                "\nMONITOR_TELEGRAM_CHAT_ID=" +
                id +
                "\n",
        );
        expect(output()).not.toContain(secret);
        expect(output()).not.toContain(String(id));
    });

    it.each(["unmatched", "ambiguous", "forbidden", "transport"])(
        "should_leave_no_config_or_sensitive_output_when_pairing_is_%s",
        async (reason) => {
            //given
            const { file, cwd, post, prompt, message, output } = fixture();

            post.mockImplementation(async () => {
                if (reason === "transport") {
                    throw new Error(secret);
                }

                if (reason === "forbidden") {
                    return new Response(secret, { status: 403 });
                }

                return Response.json({
                    ok: true,
                    result:
                        reason === "ambiguous"
                            ? [message(id), message(999)]
                            : [message(id, "private", "old")],
                });
            });

            //when
            expect(await setupTelegram(file, prompt)).toBe(1);

            //then
            expect(readdirSync(cwd)).toEqual([]);
            expect(output()).not.toContain(secret);
            expect(output()).not.toContain(String(id));
        },
    );

    it("should_not_overwrite_monitor_settings_or_request_a_token_if_already_configured", async () => {
        //given
        const { file, post, prompt } = fixture();

        writeFileSync(file, "saved");

        //when
        expect(await setupTelegram(file, prompt)).toBe(2);

        //then
        expect(prompt).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
        expect(readFileSync(file, "utf8")).toBe("saved");
    });
});
