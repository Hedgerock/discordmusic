import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
    monitorOptions,
    telegramAlerts,
    telegramSender,
    trackHealth,
} from "@discordmusic/monitor.js";

const token = "123456789:fake_secret_for_offline_test_only";
const chat = "456789012";
const settings = {
    MONITOR_TELEGRAM_BOT_TOKEN: token,
    MONITOR_TELEGRAM_CHAT_ID: chat,
};

function observations() {
    const backend = trackHealth("backend");
    const web = trackHealth("web");

    type Health = Parameters<typeof backend>[0]["status"];
    let time = 0;

    return (server: Health, proxy: Health = "ready") => {
        time += 5000;

        return [
            {
                target: "backend" as const,
                status: server,
                event: backend({ status: server, durationMs: 1 }, time)?.event,
            },
            {
                target: "web" as const,
                status: proxy,
                event: web({ status: proxy, durationMs: 2 }, time)?.event,
            },
        ];
    };
}

describe("Telegram monitor", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("should_keep_short_failures_and_their_recovery_local", async () => {
        //given
        const check = observations();
        const send = vi.fn(async () => true);
        const update = telegramAlerts(send);

        //when
        await update(check("offline"));
        await update(check("timeout"));
        await update(check("ready", "invalid"));
        await update(check("ready"));

        //then
        expect(send).not.toHaveBeenCalled();
    });

    it("should_send_one_alert_until_both_targets_recover_then_allow_a_new_incident", async () => {
        //given
        const check = observations();
        const send = vi.fn(async () => true);
        const update = telegramAlerts(send);

        //when
        await update(check("ready"));
        await update(check("offline", "unavailable"));
        await update(check("timeout", "unavailable"));
        expect(send).not.toHaveBeenCalled();
        await update(check("offline", "unavailable"));
        expect(send).toHaveBeenCalledExactlyOnceWith(
            "HedgeRiff · Сбой после трёх проверок подряд.\n" +
                "Backend — нет соединения\nВеб-прокси — сервис не готов",
        );

        for (let i = 0; i < 16; i++) {
            await update(check("invalid", "timeout"));
        }

        await update(check("ready", "unavailable"));
        expect(send).toHaveBeenCalledTimes(1);
        await update(check("ready"));
        await update(check("ready"));
        expect(send).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenLastCalledWith(
            "HedgeRiff · Связь восстановлена. Все проверки пройдены.",
        );

        //then
        for (let i = 0; i < 3; i++) {
            await update(check("ready", "timeout"));
        }

        expect(send).toHaveBeenCalledTimes(3);
        expect(send).toHaveBeenLastCalledWith(
            expect.stringContaining("Веб-прокси — истекло время ответа"),
        );
    });

    it("should_avoid_duplicate_alerts_and_unmatched_recovery_after_an_uncertain_delivery", async () => {
        //given
        const check = observations();
        const send = vi
            .fn<() => Promise<boolean>>()
            .mockResolvedValueOnce(false)
            .mockResolvedValueOnce(true)
            .mockResolvedValueOnce(false);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const update = telegramAlerts(send);

        //when
        for (let i = 0; i < 5; i++) {
            await update(check("offline", i > 0 ? "timeout" : "ready"));
        }

        await update(check("ready"));
        expect(send).toHaveBeenCalledOnce();

        for (let i = 0; i < 3; i++) {
            await update(check("unavailable"));
        }

        await update(check("ready"));

        //then
        expect(send).toHaveBeenCalledTimes(3);
        expect(warn.mock.calls).toEqual([
            ["Telegram alert delivery unconfirmed."],
            ["Telegram recovery delivery unconfirmed."],
        ]);
    });

    it("should_use_only_the_fixed_https_destination_and_plain_text_with_a_deadline", async () => {
        //given
        const post = vi
            .fn<typeof fetch>()
            .mockResolvedValue(new Response('{"ok":true}'));

        vi.stubGlobal("fetch", post);

        //when
        const success = await telegramSender(settings)("test");

        //then
        expect(success).toBe(true);
        expect(post).toHaveBeenCalledExactlyOnceWith(
            "https://api.telegram.org/bot" + token + "/sendMessage",
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                redirect: "error",
                signal: expect.any(AbortSignal),
                body: JSON.stringify({ chat_id: Number(chat), text: "test" }),
            },
        );
    });

    it("should_fail_closed_without_leaking_api_or_transport_errors", async () => {
        //given
        const post = vi
            .fn<typeof fetch>()
            .mockResolvedValueOnce(
                new Response('{"ok":true}', {
                    status: 302,
                    headers: { Location: "https://example.invalid/" },
                }),
            )
            .mockResolvedValueOnce(new Response('{"ok":true}', { status: 429 }))
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ ok: false, description: token })),
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({ ok: true, payload: "x".repeat(17000) }),
                ),
            )
            .mockResolvedValueOnce(new Response("invalid"))
            .mockRejectedValueOnce(new Error(token));
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

        vi.stubGlobal("fetch", post);
        const send = telegramSender(settings);

        //when
        for (let i = 0; i < 6; i++) {
            expect(await send("test")).toBe(false);
        }

        //then
        expect(post).toHaveBeenCalledTimes(6);
        expect(error).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
    });

    it("should_reject_mixed_modes_and_unsafe_settings_before_any_request", () => {
        //given
        const post = vi.fn();

        vi.stubGlobal("fetch", post);

        //when & then
        expect(monitorOptions([]).telegram).toBe(false);
        expect(() => monitorOptions(["--once", "--telegram"])).toThrow();
        expect(() =>
            monitorOptions(["--telegram", "--telegram-test"]),
        ).toThrow();
        expect(() => monitorOptions(["--telegram-test", "--once"])).toThrow();

        for (const invalid of [
            {},
            { ...settings, MONITOR_TELEGRAM_BOT_TOKEN: token + "/getUpdates" },
            { ...settings, MONITOR_TELEGRAM_CHAT_ID: "@public" },
            { ...settings, MONITOR_TELEGRAM_CHAT_ID: "-1001" },
            { ...settings, MONITOR_TELEGRAM_CHAT_ID: "9999999999999999" },
        ]) {
            expect(() => telegramSender(invalid)).toThrow(
                "Invalid Telegram monitor settings.",
            );
        }

        expect(post).not.toHaveBeenCalled();
    });

    it("should_test_delivery_on_demand_without_touching_health_checks_or_logs", () => {
        //given
        const cwd = mkdtempSync(join(tmpdir(), "music-alert-"));

        onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
        const hook = join(cwd, "offline.mjs");

        writeFileSync(
            hook,
            `
            globalThis.fetch = async (url, options) => {
                if (JSON.parse(options.body).text !== "HedgeRiff · Проверка оповещений монитора.") {
                    throw new Error(url);
                }
                return new Response('{"ok":true}');
            };
        `,
        );
        const run = () =>
            spawnSync(
                process.execPath,
                [
                    "--import",
                    pathToFileURL(hook).href,
                    resolve("src/monitor.ts"),
                    "--telegram-test",
                ],
                {
                    cwd,
                    windowsHide: true,
                    encoding: "utf8",
                    timeout: 8000,
                },
            );

        writeFileSync(
            join(cwd, ".env"),
            "MONITOR_TELEGRAM_BOT_TOKEN=" +
                token +
                "\nMONITOR_TELEGRAM_CHAT_ID=" +
                chat +
                "\n",
        );

        //when
        const missing = run();

        writeFileSync(
            join(cwd, ".env.monitor"),
            "MONITOR_TELEGRAM_BOT_TOKEN=" +
                token +
                "\nMONITOR_TELEGRAM_CHAT_ID=" +
                chat +
                "\n",
        );
        const success = run();

        //then
        expect(missing.status).toBe(2);
        expect(missing.stderr).toBe(
            "Check Telegram settings in .env.monitor.\n",
        );
        expect(success.status).toBe(0);
        expect(success.stdout).toBe("Telegram test confirmed.\n");
        expect(success.stderr).toBe("");
        expect(readdirSync(cwd)).not.toContain("logs");
    });
});
