import type { ChildProcess } from "node:child_process";
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createConnection } from "node:net";
import { join } from "node:path";

import type { Browser, BrowserContext, ConsoleMessage } from "playwright";
import {
    afterAll,
    beforeAll,
    describe,
    expect,
    it,
    onTestFinished,
    vi,
} from "vitest";

import { YoutubeLibrary } from "@discordmusic/adapters/youtube/preview-library.js";
import type {
    YoutubeMode,
    YoutubePlan,
} from "@discordmusic/adapters/youtube/source-metadata.js";
import { sourceUrl, youtubePlan } from "../support/youtube-plan.js";
import {
    expandRoomFixture,
    longRoomName,
    selectChannel,
    selectedChannelVisible,
    selectGuild,
} from "../support/room-navigation.js";
import { DiagnosticLog } from "@discordmusic/adapters/diagnostics/diagnostic-log.js";
import {
    installVisualMetrics,
    releasePlayback,
    visualDrawCount,
    visualPending,
    waitForDraws,
} from "../support/visualization-browser.js";
import { measureWorkspaceText } from "../support/workspace-text.js";
import { browserRendererProbe } from "../support/renderer-probe.js";
import { createHttpServer } from "@discordmusic/app/create-http-server.js";
import { createBrowserOAuth } from "../support/browser-oauth.js";
import { checkQuotaProfile } from "../support/quota-profile.js";
import { checkProxyOutage } from "../support/web-proxy-outage.js";
import { sessionRequest, sessionTrack } from "../support/session-fixture.js";
import { startFixtureTrack } from "../support/start-fixture-track.js";
import { deferred } from "../support/session-fixture.js";
import {
    playlistPlan,
    playlistUrl,
    playlistWindowPlan,
} from "../support/playlist-plan.js";
import type { PlaylistPreview } from "@discordmusic/adapters/catalog/playlist-preview.js";
import {
    browserDirectory,
    browserJavaScript,
    buildWebFixture,
    createWebFixture,
    isolatedEnvironment,
    privateMarkers,
    removeWebFixture,
    screenshotDirectory,
    startWebFixture,
    stopNode,
} from "../support/web-fixture.js";

declare global {
    interface Window {
        queueMotionCalls: string[];
    }
}

describe("production web page through the actual HTTP adapter", () => {
    let backend: Server;
    let diagnosticCapture: Record<string, unknown>[] | undefined;
    let browser: Browser;
    let context: BrowserContext;
    let frontend: ChildProcess | undefined;
    let fixture: string | undefined;
    let origin = "";
    let ready = true;
    let calls = 0;
    let backendPort = 0;
    let auth: Awaited<ReturnType<typeof createBrowserOAuth>> | undefined;
    let frontendOutput = () => "";
    const externalRequests: string[] = [];

    beforeAll(async () => {
        backend = createHttpServer(
            {
                isReady: () => {
                    calls++;

                    return ready;
                },
            },
            {
                handle: (request, response) =>
                    auth?.handle(request, response) ?? false,
            },
            new DiagnosticLog((line) =>
                diagnosticCapture?.push(JSON.parse(line)),
            ),
        );
        await new Promise<void>((resolve) =>
            backend.listen(0, "127.0.0.1", resolve),
        );
        backendPort = (backend.address() as AddressInfo).port;
        const environment = isolatedEnvironment(
            `http://127.0.0.1:${backendPort}`,
        );

        fixture = await createWebFixture();
        await buildWebFixture(fixture, environment);
        const web = await startWebFixture(fixture, environment);

        frontend = web.child;
        origin = web.origin;
        frontendOutput = web.output;
        auth = await createBrowserOAuth(origin);
        process.env.PLAYWRIGHT_BROWSERS_PATH = browserDirectory;
        const { chromium } = await import("playwright");
        const channel = process.env.WEB_TEST_BROWSER;

        if (channel && !["chrome", "msedge"].includes(channel)) {
            throw new Error("Unsupported WEB_TEST_BROWSER.");
        }

        browser = await chromium.launch({
            headless: true,
            ...(channel ? { channel } : {}),
        });
        context = await browser.newContext({
            locale: "ru-RU",
            viewport: { width: 1440, height: 1000 },
        });
        context.setDefaultTimeout(10000);
        await context.route("**/*", async (route) => {
            if (new URL(route.request().url()).hostname === "127.0.0.1") {
                await route.continue();
            } else {
                externalRequests.push(route.request().url());
                await route.abort();
            }
        });
    }, 120_000);

    afterAll(async () => {
        await context?.close();
        await browser?.close();
        await auth?.close();
        await stopNode(frontend);

        if (backend?.listening) {
            backend.closeAllConnections();
            await new Promise<void>((resolve, reject) =>
                backend.close((error) => (error ? reject(error) : resolve())),
            );
        }

        if (fixture) {
            await removeWebFixture(fixture);
        }
    }, 20_000);

    describe("interface language", () => {
        async function openEnglishPage(blocked = false) {
            const isolated = await browser.newContext({
                locale: "en-GB",
                viewport: { width: 320, height: 800 },
            });

            onTestFinished(() => isolated.close());
            await isolated.route("**/*", (route) =>
                new URL(route.request().url()).hostname === "127.0.0.1"
                    ? route.continue()
                    : route.abort(),
            );
            const page = await isolated.newPage();
            const errors: string[] = [];

            page.setDefaultTimeout(10000);
            page.on("pageerror", (error) => errors.push(error.message));
            page.on("console", (message) => {
                if (/hydration|hydrated/i.test(message.text())) {
                    errors.push(message.text());
                }
            });
            onTestFinished(() => {
                expect(errors).toEqual([]);
            });

            if (blocked) {
                await page.addInitScript(() => {
                    Object.defineProperty(window, "localStorage", {
                        get() {
                            throw new DOMException("Disabled", "SecurityError");
                        },
                    });
                });
            }

            await page.goto(origin + "/?auth=denied");
            await page
                .getByRole("link", { name: "Sign in with Discord" })
                .waitFor();
            await page
                .getByText("Sign-in cancelled. You can try again.")
                .waitFor();

            return page;
        }

        it("should_serve_public_metadata_and_the_brand_icon_without_javascript", async () => {
            //given
            const page = await browser.newPage({ javaScriptEnabled: false });

            onTestFinished(() => page.close());

            //when
            await page.goto(origin + "/?auth=denied");
            const head = page.locator("head");
            const icon = await head
                .locator('link[rel="icon"]')
                .getAttribute("href");
            const url = new URL(icon ?? "/", origin);

            expect(url.origin).toBe(origin);
            expect(url.pathname).toBe("/icon.svg");
            const image = await page.request.get(url.href);

            //then
            expect(image.status()).toBe(200);
            expect(image.headers()["content-type"]).toContain("image/svg+xml");
            expect(
                await page
                    .getByRole("link", { name: "HedgeRiff — главная" })
                    .textContent(),
            ).toBe("HedgeRiff");
            expect(
                await head
                    .locator('meta[property="og:site_name"]')
                    .getAttribute("content"),
            ).toBe("HedgeRiff");
            expect(await page.title()).toBe(
                "HedgeRiff — музыкальный бот для Discord с общей очередью",
            );
            expect(
                await head
                    .locator('meta[name="twitter:title"]')
                    .getAttribute("content"),
            ).toBe(await page.title());
            expect(
                await page
                    .locator(".brand-mark")
                    .evaluate((mark) => getComputedStyle(mark).backgroundImage),
            ).toContain(url.pathname);
            expect(
                await head
                    .locator('link[rel="canonical"]')
                    .getAttribute("href"),
            ).toBe("/");
            expect(
                await head
                    .locator('meta[property="og:locale"]')
                    .getAttribute("content"),
            ).toBe("ru_RU");
            expect(
                await head
                    .locator('meta[name="description"]')
                    .getAttribute("content"),
            ).toContain("YouTube");
        });

        it("should_prefer_explicit_locale_over_browser_language_after_reload", async () => {
            //given
            const page = await openEnglishPage();
            const russian = page.getByRole("button", { name: "Русский" });
            const socialTitle = page.locator('head meta[property="og:title"]');

            expect(await page.locator("html").getAttribute("lang")).toBe("en");
            expect(await page.title()).toBe(
                "HedgeRiff — Music bot for Discord with a shared queue",
            );
            expect(
                await page
                    .getByRole("link", { name: "HedgeRiff — Home" })
                    .textContent(),
            ).toBe("HedgeRiff");
            expect(
                await page.getByRole("heading", { level: 1 }).textContent(),
            ).toBe("HedgeRiff — Music for your room");
            expect(await socialTitle.getAttribute("content")).toBe(
                await page.title(),
            );
            expect(
                await page
                    .locator('head meta[property="og:locale"]')
                    .getAttribute("content"),
            ).toBe("en_US");
            expect(
                await page
                    .getByRole("button", { name: "English" })
                    .getAttribute("aria-pressed"),
            ).toBe("true");
            expect(
                await page.evaluate(() =>
                    localStorage.getItem("discord-music:locale:v1"),
                ),
            ).toBeNull();

            //when
            await russian.press("Enter");
            await page
                .getByText("Вход отменён. Его можно начать снова.")
                .waitFor();
            expect(await socialTitle.getAttribute("content")).toBe(
                "HedgeRiff — музыкальный бот для Discord с общей очередью",
            );
            await page.reload();

            //then
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .waitFor();
            expect(await page.locator("html").getAttribute("lang")).toBe("ru");
            expect(await page.title()).toBe(
                "HedgeRiff — музыкальный бот для Discord с общей очередью",
            );
            expect(await russian.getAttribute("aria-pressed")).toBe("true");
            expect(
                await page
                    .locator(".topbar")
                    .evaluate((bar) => bar.scrollWidth <= bar.clientWidth),
            ).toBe(true);
        });

        it("should_show_channel_setup_and_safe_errors_in_the_selected_language", async () => {
            //given
            const page = await openEnglishPage();

            await page.route("**/api/session", (route) =>
                route.fulfill({
                    json: {
                        user: { id: "101", displayName: "Тест" },
                        csrfToken: "x".repeat(43),
                        expiresAt: Date.now() + 60000,
                    },
                }),
            );
            await page.route("**/api/guilds", (route) =>
                route.fulfill({
                    json: {
                        guilds: [
                            {
                                id: "123",
                                name: "Мой сервер",
                                setupRequired: true,
                                canSetTextChannel: true,
                            },
                        ],
                    },
                }),
            );
            await page.route("**/api/guilds/123/text-channel", (route) =>
                route.fulfill({
                    status: 403,
                    json: {
                        error: {
                            code: "AUTH_FORBIDDEN",
                            message: "private-details",
                        },
                    },
                }),
            );

            //when
            await page.reload();
            const channelButton = page.getByRole("button", {
                name: "Message channel — Мой сервер",
            });

            expect(await channelButton.innerText()).toContain(
                "Message channel",
            );
            const name = page.locator(".account-name");

            for (const control of [name, channelButton]) {
                await control.hover();
                expect(
                    await control.getAttribute("aria-describedby"),
                ).toBeNull();
            }

            await page.addStyleTag({
                content:
                    ".account-name, .channel-action-label { max-width: 16px !important; overflow: hidden; white-space: nowrap; }",
            });
            await name.hover();
            await page
                .getByRole("tooltip")
                .filter({ hasText: "Тест" })
                .waitFor();
            await channelButton.hover();
            await page
                .getByRole("tooltip", { name: "Message channel", exact: true })
                .waitFor();
            await channelButton.click();
            const dialog = page.getByRole("dialog", {
                name: "Message channel",
            });

            //then
            await dialog
                .getByText(
                    "Check the Manage Server permission and refresh access.",
                )
                .waitFor();
            expect(await dialog.innerText()).toContain("Мой сервер");
            expect(await dialog.innerText()).not.toContain("private-details");
            expect(
                await dialog
                    .getByRole("button", { name: "Save", exact: true })
                    .isDisabled(),
            ).toBe(true);
            await dialog
                .getByRole("button", { name: "Close channel settings" })
                .click();
            await page.getByRole("button", { name: "Русский" }).click();
            const translated = page.getByRole("button", {
                name: "Канал сообщений — Мой сервер",
            });

            expect(await translated.innerText()).toContain("Канал сообщений");
        });

        it("should_translate_paused_controls_without_resetting_the_room_or_canvas_when_language_changes", async () => {
            //given
            const page = await openVisual();
            const button = (name: string) =>
                page.getByRole("button", { name, exact: true });

            await button("Пауза").click();
            await page
                .getByText("Пауза подтверждена.", { exact: true })
                .waitFor();
            await page.locator('[data-visual-status="paused"]').waitFor();
            await button("Цвет визуализации").click();
            const canvas = await page
                .locator(".visualization-canvas")
                .elementHandle();
            const track = await page.locator(".track-title").innerText();
            const color = await page
                .locator('input[type="color"]')
                .inputValue();
            const guildReads = auth!.controls.guildReads;
            const settledColor = (name: string) =>
                button(name).evaluate(async (node) => {
                    await Promise.all(
                        node
                            .getAnimations()
                            .map((animation) => animation.finished),
                    );

                    return getComputedStyle(node).backgroundColor;
                });
            const accent = await settledColor("Продолжить");

            try {
                //when
                await button("English").click();
                await page
                    .getByText("Playback paused.", { exact: true })
                    .waitFor();

                //then
                await page
                    .getByRole("group", { name: "Voice channel", exact: true })
                    .waitFor();
                expect(
                    await page
                        .locator("[data-selected-channel]")
                        .getAttribute("data-selected-channel"),
                ).toBe(sessionRequest.voiceChannelId);
                expect(await page.locator(".track-title").innerText()).toBe(
                    track,
                );
                expect(
                    await button("Visualizer color").getAttribute(
                        "aria-expanded",
                    ),
                ).toBe("false");
                await button("Visualizer color").click();
                expect(await page.getByLabel("Base color").inputValue()).toBe(
                    color,
                );
                expect(
                    await page
                        .getByRole("progressbar", { name: "Playback position" })
                        .getAttribute("aria-valuetext"),
                ).toContain(" of ");
                expect(await canvas.evaluate((node) => node.isConnected)).toBe(
                    true,
                );
                expect(await settledColor("Resume")).toBe(accent);
                expect(auth!.controls.guildReads).toBe(guildReads);

                await button("Visualizer color").click();
                await button("Resume").click();
                await page
                    .getByText("Playback resumed.", { exact: true })
                    .waitFor();
                await button("Русский").click();
                await page
                    .getByText("Продолжение подтверждено.", { exact: true })
                    .waitFor();
                expect(auth!.playback.controls.starts).toBe(1);
            } finally {
                await page.evaluate(() =>
                    localStorage.removeItem("discord-music:locale:v1"),
                );
            }
        });

        it("should_allow_language_changes_when_storage_is_blocked", async () => {
            //given
            const page = await openEnglishPage(true);

            //when
            await page.getByRole("button", { name: "Русский" }).click();

            //then
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .waitFor();
            expect(await page.locator("html").getAttribute("lang")).toBe("ru");
            await page.reload();
            await page
                .getByRole("link", { name: "Sign in with Discord" })
                .waitFor();
        });
    });

    async function openInitialPlaylist(
        reader: NonNullable<
            import("@discordmusic/adapters/http/web-playback-handler.js").WebPlaybackOptions["playlistPreview"]
        > = async () => playlistPlan,
    ) {
        auth!.reset(sessionTrack, { playlistPreview: reader });
        auth!.playback.controls.autoPlaying = true;
        const page = await context.newPage();

        onTestFinished(() => page.close());
        await page.goto(origin);
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await selectGuild(page, sessionRequest.guildId);
        await selectChannel(page, sessionRequest.voiceChannelId);
        await page
            .getByLabel("Ссылка на плейлист YouTube", { exact: true })
            .fill(playlistUrl);
        await page
            .getByRole("checkbox", { name: "Добавлять сразу", exact: true })
            .uncheck();
        await page
            .getByRole("button", { name: "Показать треки", exact: true })
            .click();
        await page
            .locator(".playlist-preview-items:visible, .playlist-no-items")
            .waitFor();

        return page;
    }
    async function checkBothLanguages(
        page: import("playwright").Page,
        check: () => Promise<void>,
    ) {
        try {
            for (const language of ["Русский", "English"]) {
                await page
                    .getByRole("button", { name: language, exact: true })
                    .click();
                await check();
            }
        } finally {
            await page.evaluate(() =>
                localStorage.removeItem("discord-music:locale:v1"),
            );
        }
    }
    async function expectNoticeFits(notice: import("playwright").Locator) {
        expect(
            await notice.evaluate((element) => {
                const area = element.getBoundingClientRect();

                return (
                    element.scrollHeight <= element.clientHeight &&
                    element.scrollWidth <= element.clientWidth &&
                    Array.from(element.children).every((child) => {
                        const box = child.getBoundingClientRect();

                        return (
                            box.top >= area.top - 1 &&
                            box.bottom <= area.bottom + 1
                        );
                    })
                );
            }),
        ).toBe(true);
    }
    async function openExcluded(
        page: import("playwright").Page,
        count: number,
    ) {
        await page
            .getByRole("button", {
                name: "История и отчёт добавления",
                exact: true,
            })
            .click();
        await page
            .getByRole("button", {
                name: `Не добавлено (${count})`,
                exact: true,
            })
            .click();
    }
    describe("automatic queue import and contributor presentation", () => {
        async function search(
            page: import("playwright").Page,
            mode: "Трек" | "Радио" | "Плейлист",
            action = {
                Трек: "Добавить трек в очередь",
                Радио: "Добавить радиомикс в очередь",
                Плейлист: "Добавить плейлист в очередь",
            }[mode],
        ) {
            await page
                .getByRole("group", { name: "Источник музыки" })
                .getByRole("button", { name: mode, exact: true })
                .click();

            if (mode === "Радио") {
                await page
                    .getByRole("checkbox", {
                        name: "Добавлять сразу",
                        exact: true,
                    })
                    .check();
            }

            await page
                .locator(".playlist-preview input[type=url]")
                .fill(mode === "Плейлист" ? playlistUrl : sourceUrl);
            await page
                .getByRole("button", { name: action, exact: true })
                .click();
        }
        async function seed(count: number) {
            const snapshot = auth!.playback.sessions.read(
                sessionRequest.guildId,
            )!;

            expect(
                auth!.playback.sessions.mutateQueue({
                    ...sessionRequest,
                    requestId: "seed-auto-capacity",
                    action: "addMany",
                    sessionId: snapshot.sessionId!,
                    expectedQueueVersion: snapshot.queueVersion,
                    trackReferences: Array.from(
                        { length: count },
                        () => sessionTrack.trackReference,
                    ),
                    batchKey: "a".repeat(64),
                }).status,
            ).toBe("applied");
        }
        it("should_show_private_youtube_quota_on_demand_and_clear_it_on_logout", async () => {
            // The simulated quota timers must not advance the other sessions' clocks.
            const page = await browser.newPage({ locale: "ru-RU" });

            onTestFinished(() => page.close());
            page.setDefaultTimeout(10_000);
            await page.route("**/*", (route) =>
                new URL(route.request().url()).hostname === "127.0.0.1"
                    ? route.continue()
                    : route.abort(),
            );
            await checkQuotaProfile(page, origin, auth!);
        }, 40_000);
        it("should_clear_platform_status_on_logout_and_show_only_the_current_session", async () => {
            //given
            auth!.reset();
            const page = await context.newPage();
            const statuses = page.locator(".platforms");
            const login = page.getByRole("link", {
                name: "Войти через Discord",
            });

            await page.goto(origin);
            await login.waitFor();
            expect(await statuses.count()).toBe(0);

            //when
            await login.click();
            await statuses.getByText("Вы вошли").waitFor();
            await statuses.getByText("Отключён").waitFor();
            expect(
                await statuses.locator("button, a, [tabindex]").count(),
            ).toBe(0);
            await page
                .getByRole("button", { name: "Выйти", exact: true })
                .click();
            await login.waitFor();

            //then
            expect(await statuses.count()).toBe(0);
            auth!.reset(sessionTrack, { playlistPreview: vi.fn() });
            await login.click();
            await statuses.getByText("Превью").waitFor();
            expect(await statuses.getByText("Отключён").count()).toBe(0);
            await page.close();
        }, 25_000);
        it("should_preview_a_shared_radio_from_the_playlist_tab_before_adding_in_source_order", async () => {
            //given
            const shared =
                "https://youtube.com/playlist?list=RDabcdefghijk&playnext=1&si=share";
            const plan = youtubePlan("radio");
            const read = vi.fn(async () => plan);
            const page = await openVisual({
                youtube: new YoutubeLibrary(read),
            });
            const checkbox = page.getByRole("checkbox", {
                name: "Добавлять сразу",
                exact: true,
            });
            const snapshot = () =>
                auth!.playback.sessions.read(sessionRequest.guildId)!;

            expect(await checkbox.isChecked()).toBe(true);
            await page
                .getByLabel("Ссылка на плейлист YouTube", { exact: true })
                .fill(shared);

            //when
            expect(await checkbox.isChecked()).toBe(false);
            const hint = page.locator(".radio-notice");
            const input = page.locator(".music-link input");

            await page.locator(".platforms").getByText("Без входа").waitFor();
            expect(await hint.isVisible()).toBe(true);
            expect(await input.getAttribute("aria-describedby")).toContain(
                await hint.getAttribute("id"),
            );
            await checkbox.check();
            await page
                .getByRole("button", { name: "English", exact: true })
                .click();
            await page.locator(".platforms").getByText("Signed in").waitFor();
            expect(
                await page
                    .locator(".platforms")
                    .getByText("No sign-in")
                    .isVisible(),
            ).toBe(true);
            expect(await hint.innerText()).toContain("use a regular playlist");
            expect(
                await page.locator(".playlist-auto-add input").isChecked(),
            ).toBe(true);
            expect(await input.inputValue()).toBe(shared);
            expect(read).not.toHaveBeenCalled();
            await page
                .getByRole("button", { name: "Русский", exact: true })
                .click();
            await checkbox.uncheck();
            await page
                .getByRole("button", {
                    name: "Показать радиомикс",
                    exact: true,
                })
                .click();
            await page.locator(".playlist-preview-items li").nth(1).waitFor();

            //then
            expect(await checkbox.isChecked()).toBe(false);
            expect(
                await page
                    .getByRole("button", { name: "Радио", exact: true })
                    .getAttribute("aria-pressed"),
            ).toBe("true");
            expect(read).toHaveBeenCalledWith(
                shared,
                "radio",
                expect.anything(),
                25,
            );
            expect(snapshot().upcoming).toEqual([]);
            expect(
                await page
                    .getByText(
                        "Публичное радио может отличаться от вашего микса. Для точного порядка выберите обычный плейлист.",
                        { exact: true },
                    )
                    .count(),
            ).toBe(1);

            await page
                .getByRole("button", { name: "Добавить выбранные в очередь" })
                .click();
            await vi.waitFor(() =>
                expect(
                    snapshot().upcoming.map((item) => item.trackReference),
                ).toEqual(plan.tracks.map((track) => track.trackReference)),
            );
        }, 25000);
        it.each(["Трек", "Радио"] as const)(
            "should_append_%s_on_first_search_and_animate_confirmed_removal_when_automatic_option_is_enabled",
            async (mode) => {
                //given
                const library = new YoutubeLibrary(async (_url, kind) =>
                    youtubePlan(
                        kind,
                        kind === "track"
                            ? ["abcdefghijk"]
                            : ["abcdefghijk", "lmnopqrstuv"],
                    ),
                );
                const page = await openVisual({ youtube: library });
                const nickname =
                    "<script>listener</script> " + "Long nickname ".repeat(9);

                auth!.playback.check.mockImplementation(
                    async (_guild, _actor, channel) => ({
                        status: "available",
                        canView: true,
                        canConnect: true,
                        botCanPlay: true,
                        actorVoiceChannelId: channel,
                        actorDisplayName: nickname,
                    }),
                );
                expect(
                    await page
                        .getByRole("checkbox", {
                            name: "Добавлять сразу",
                            exact: true,
                        })
                        .isChecked(),
                ).toBe(true);
                await page.evaluate(() => {
                    const original = Element.prototype.animate;
                    const capture = window as Window & {
                        queueMotionCalls: string[];
                    };

                    capture.queueMotionCalls = [];
                    Element.prototype.animate = function (
                        this: Element,
                        ...args: Parameters<Element["animate"]>
                    ) {
                        if (
                            this.classList.contains("queue-row") ||
                            this.classList.contains("queue-motion-layer")
                        ) {
                            capture.queueMotionCalls.push(this.className);
                        }

                        return original.apply(this, args);
                    };
                });
                //when
                await search(page, mode);
                const count = mode === "Трек" ? 1 : 2;

                await page
                    .getByText(`Добавлено: ${count}. Не добавлено: 0.`, {
                        exact: true,
                    })
                    .waitFor();
                //then
                expect(
                    auth!.playback.sessions.read(sessionRequest.guildId)!
                        .upcoming,
                ).toHaveLength(count);
                expect(
                    await page.locator(".music-link-caption").textContent(),
                ).toBe(
                    mode === "Трек"
                        ? "YouTube · Трек · YouTube track 1"
                        : "YouTube · Радио",
                );
                const row = page
                    .locator('[aria-label="Следующие треки"] > li')
                    .first();

                expect(
                    await row
                        .locator(".queue-contributor")
                        .getAttribute("data-contributor-id"),
                ).toBe(sessionRequest.actorId);
                expect(
                    await row
                        .locator(".participant-name")
                        .getAttribute("aria-label"),
                ).toBe(
                    auth!.playback.sessions.read(sessionRequest.guildId)!
                        .upcoming[0]!.addedBy!.displayName,
                );
                expect(
                    await row
                        .locator(".participant-name")
                        .getAttribute("aria-label"),
                ).not.toContain(sessionRequest.actorId);
                expect(
                    await row.locator(".queue-contributor").textContent(),
                ).toContain("<script>listener</script>");
                expect(await row.locator("script").count()).toBe(0);
                expect(
                    await row.locator(".queue-contributor").evaluate((node) => {
                        const trigger =
                            node.querySelector(".participant-name")!;

                        return trigger.scrollWidth > trigger.clientWidth;
                    }),
                ).toBe(true);
                await page
                    .getByRole("button", { name: /^Удалить трек 1:/ })
                    .click();
                await vi.waitFor(async () =>
                    expect(
                        await page
                            .locator('[aria-label="Следующие треки"] > li')
                            .count(),
                    ).toBe(count - 1),
                );
                await vi.waitFor(async () =>
                    expect(
                        await page.locator(".queue-motion-layer").count(),
                    ).toBe(0),
                );
                const animations = await page.evaluate(
                    () =>
                        (window as Window & { queueMotionCalls: string[] })
                            .queueMotionCalls,
                );

                expect(
                    animations.some((name) => name.includes("queue-row")),
                ).toBe(true);
                expect(
                    animations.some((name) =>
                        name.includes("queue-motion-layer"),
                    ),
                ).toBe(true);
                expect(auth!.playback.controls.starts).toBe(1);
            },
            25_000,
        );
        it("should_merge_fitting_playlist_prefix_and_report_capacity_exclusions_while_retaining_pause", async () => {
            //given
            const page = await openVisual({
                playlistPreview: async (_url, _signal, limit = 50) => ({
                    ...playlistPlan,
                    limit,
                }),
            });

            await seed(149);
            await page
                .getByLabel("Треков в очереди", { exact: true })
                .filter({ hasText: "149/150" })
                .waitFor();
            await page
                .getByRole("button", { name: "Пауза", exact: true })
                .click();
            await page
                .getByText("Воспроизведение на паузе", { exact: true })
                .waitFor();
            //when
            await search(page, "Плейлист");
            await page
                .getByText("Добавлено в очередь: 1.", { exact: true })
                .waitFor();
            //then
            const snapshot = auth!.playback.sessions.read(
                sessionRequest.guildId,
            )!;

            expect(snapshot.upcoming).toHaveLength(150);
            expect(snapshot.state).toBe("paused");
            await openExcluded(page, 2);
            const entries = page
                .getByRole("list", { name: "Не добавленные треки" })
                .getByRole("listitem");

            expect(await entries.allTextContents()).toEqual([
                "2. Unavailable songПроверенная запись в аудиокаталоге пока не найдена",
                "3. Secret of the ForestНе добавлено: очередь заполнена",
            ]);
        }, 25_000);
        it("should_send_no_import_when_queue_is_full_and_skip_motion_when_reduced_motion_is_requested", async () => {
            //given
            const page = await openVisual({
                reduced: true,
                youtube: new YoutubeLibrary(async (_url, kind) =>
                    youtubePlan(kind, ["abcdefghijk"]),
                ),
            });

            await seed(150);
            await page
                .getByLabel("Треков в очереди", { exact: true })
                .filter({ hasText: "150/150" })
                .waitFor();
            let commands = 0;

            page.on("request", (request) => {
                if (
                    request.method() === "POST" &&
                    /queue\/source$/.test(request.url())
                ) {
                    commands++;
                }
            });
            //when
            await search(page, "Трек");
            await page
                .getByText("Добавлено: 0. Не добавлено: 1.", {
                    exact: true,
                })
                .waitFor();
            //then
            expect(commands).toBe(0);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming,
            ).toHaveLength(150);
            await page
                .getByRole("button", { name: /^Удалить трек 1:/ })
                .click();
            await page
                .getByLabel("Треков в очереди", { exact: true })
                .filter({ hasText: "149/150" })
                .waitFor();
            expect(await page.locator(".queue-motion-layer").count()).toBe(0);
            expect(
                await page
                    .locator(".queue-row")
                    .evaluateAll(
                        (nodes) =>
                            nodes.flatMap((node) => node.getAnimations())
                                .length,
                    ),
            ).toBe(0);
        }, 25_000);
        it("should_show_names_without_technical_identifiers_when_contributor_moves_between_current_queue_and_history", async () => {
            //given
            const library = new YoutubeLibrary(async (_url, mode) =>
                youtubePlan(mode, ["abcdefghijk"]),
            );
            const page = await openVisual({ youtube: library });
            const current = page.locator(".track-summary .queue-contributor");

            //then
            expect(await current.textContent()).toContain("Участник Discord");
            expect(
                await current
                    .locator(".participant-name")
                    .getAttribute("aria-label"),
            ).toBe("Участник Discord");
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!
                    .currentAddedBy!.userId,
            ).toBe(sessionRequest.actorId);
            const avatarUrl = `https://cdn.discordapp.com/avatars/${sessionRequest.actorId}/${"a".repeat(32)}.png?size=64`;

            await page.route(avatarUrl, (route) =>
                route.fulfill({
                    contentType: "image/svg+xml",
                    body: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="24"/></svg>',
                }),
            );
            auth!.playback.check.mockImplementation(
                async (_guild, _actor, channel) => ({
                    status: "available",
                    canView: true,
                    canConnect: true,
                    botCanPlay: true,
                    actorVoiceChannelId: channel,
                    actorDisplayName: "Alex",
                    actorAvatarUrl: avatarUrl,
                }),
            );
            //when
            await search(page, "Трек");
            await page
                .getByText("Добавлено: 1. Не добавлено: 0.", { exact: true })
                .waitFor();
            const queued = page.locator(
                '[aria-label="Следующие треки"] .queue-contributor',
            );

            await queued.hover();
            //then
            await queued.locator(".participant-name").hover();
            expect(await page.getByRole("tooltip").textContent()).toContain(
                "Alex",
            );
            const avatar = page.getByRole("tooltip").locator("img");

            await vi.waitFor(async () =>
                expect(
                    await avatar.evaluate(
                        (node) => (node as HTMLImageElement).naturalWidth,
                    ),
                ).toBe(48),
            );
            expect(await avatar.getAttribute("src")).toBe(avatarUrl);
            const source = page.locator(".queue-row-actions .video-link");

            await source.focus();
            expect(await source.getAttribute("aria-label")).not.toContain(
                sessionRequest.actorId,
            );
            await source.press("Escape");
            expect(
                await page.locator(".queue-panel").innerText(),
            ).not.toContain(sessionRequest.actorId);
            //when
            await page
                .getByRole("button", { name: "Следующий трек", exact: true })
                .click();
            await vi.waitFor(async () =>
                expect(await current.textContent()).toContain("Alex"),
            );
            await page.locator(".track-summary .video-link").waitFor();
            const history = page.locator(
                '[aria-label="Предыдущие треки"] .queue-contributor',
            );

            //then
            expect(
                await current
                    .locator(".participant-name")
                    .getAttribute("aria-label"),
            ).toBe("Alex");
            await page
                .getByRole("button", {
                    name: "История и отчёт добавления",
                    exact: true,
                })
                .click();
            expect(
                await history
                    .locator(".participant-name")
                    .getAttribute("aria-label"),
            ).toBe("Участник Discord");
            expect(await page.getByText(/ID участника/).count()).toBe(0);
            expect(
                await page.locator(".track-summary").innerText(),
            ).not.toContain(sessionRequest.actorId);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!
                    .history[0]!.addedBy!.userId,
            ).toBe(sessionRequest.actorId);
        }, 25_000);
        it("should_replace_last_result_with_one_cancellable_progress_message_during_manual_preview", async () => {
            //given
            const gate = deferred<undefined>();
            const library = new YoutubeLibrary(
                async (_url, kind) =>
                    youtubePlan(
                        kind,
                        kind === "track" ? ["abcdefghijk"] : undefined,
                    ),
                Date.now,
                async (track) => {
                    if (track.title === "YouTube track 2") {
                        await gate.promise;
                    }

                    return undefined;
                },
            );

            onTestFinished(() => gate.resolve(undefined));
            const page = await openVisual({ youtube: library });
            const feedback = page.locator(".playlist-feedback");
            const previous = "Добавлено: 1. Не добавлено: 0.";

            await search(page, "Трек");
            await feedback.getByText(previous, { exact: true }).waitFor();
            await openExcluded(page, 0);
            await page.locator('.history-empty [data-mood="happy"]').waitFor();
            await page.getByRole("button", { name: "Закрыть историю" }).click();
            const before = await feedback.boundingBox();

            //when
            await page
                .getByRole("button", { name: "Радио", exact: true })
                .click();
            expect(await feedback.locator(".radio-notice").isVisible()).toBe(
                true,
            );
            expect(await feedback.boundingBox()).toEqual(before);
            expect(await feedback.innerText()).not.toContain(previous);
            await page
                .getByRole("button", {
                    name: "Показать радиомикс",
                    exact: true,
                })
                .click();
            await feedback.getByText(/^Проверяем доступность/).waitFor();

            //then
            expect(await feedback.boundingBox()).toEqual(before);
            expect(await feedback.locator("p").count()).toBe(1);
            expect(await feedback.innerText()).not.toContain(previous);
            expect(await feedback.getAttribute("data-busy")).toBe("true");
            await page.emulateMedia({ reducedMotion: "reduce" });
            expect(
                await feedback.evaluate(
                    (node) => getComputedStyle(node, "::before").animationName,
                ),
            ).toBe("none");

            for (const width of [1920, 1440, 360]) {
                await page.setViewportSize({ width, height: 945 });
                await expectNoticeFits(feedback);
            }

            await feedback
                .getByRole("button", { name: "Отменить проверку" })
                .click();
            await feedback.getByText("Проверка отменена.").waitFor();
            expect(await feedback.getAttribute("data-busy")).toBe("false");
        }, 25_000);

        it("should_keep_player_queue_and_pending_import_when_language_changes", async () => {
            //given
            const gate = deferred<undefined>();
            const plan = youtubePlan("playlist");
            const library = new YoutubeLibrary(
                async () => plan,
                Date.now,
                () => gate.promise,
            );

            onTestFinished(() => gate.resolve(undefined));
            const page = await openVisual({ youtube: library });

            await addItems(page, 1);
            await search(page, "Плейлист");
            await page
                .locator('.playlist-feedback[data-busy="true"]')
                .waitFor();
            const canvas = await page
                .locator(".visualization-canvas")
                .elementHandle();
            const item = await page
                .locator(".queue-row")
                .first()
                .elementHandle();
            const before = auth!.playback.sessions.read(
                sessionRequest.guildId,
            )!;
            const healthChecks = calls;

            try {
                //when
                await page
                    .getByRole("button", { name: "English", exact: true })
                    .click();
                await page
                    .getByRole("heading", { name: "Your room", exact: true })
                    .waitFor();

                //then
                expect(
                    await canvas.evaluate((element) => element.isConnected),
                ).toBe(true);
                expect(
                    await item.evaluate((element) => element.isConnected),
                ).toBe(true);
                expect(
                    await page
                        .locator(".playlist-feedback")
                        .getAttribute("data-busy"),
                ).toBe("true");
                expect(calls).toBe(healthChecks);
                gate.resolve(undefined);
                await vi.waitFor(
                    () =>
                        expect(
                            auth!.playback.sessions.read(
                                sessionRequest.guildId,
                            )!.upcoming,
                        ).toHaveLength(3),
                    { timeout: 5000 },
                );
                expect(
                    auth!.playback.sessions.read(sessionRequest.guildId),
                ).toMatchObject({
                    sessionId: before.sessionId,
                    currentItemId: before.currentItemId,
                });
                expect(auth!.playback.controls.starts).toBe(1);
            } finally {
                await page.evaluate(() =>
                    localStorage.removeItem("discord-music:locale:v1"),
                );
            }
        });

        it("should_preserve_manual_selection_and_link_when_translating_the_preview", async () => {
            //given
            const read = vi.fn(async () => playlistPlan);
            const page = await openInitialPlaylist(read);
            const choices = page.locator(".playlist-preview-choice input");
            const button = (name: string) =>
                page.getByRole("button", { name, exact: true });

            await choices.first().uncheck();

            try {
                //when
                await button("English").click();
                await page
                    .getByText("1 track selected. 151 slots left.", {
                        exact: true,
                    })
                    .waitFor();

                //then
                expect(
                    await page
                        .getByLabel("YouTube playlist link", { exact: true })
                        .inputValue(),
                ).toBe(playlistUrl);
                expect(
                    await page.locator(".music-link-caption").innerText(),
                ).toBe("YouTube · Playlist");
                expect(
                    await page
                        .getByRole("checkbox", { name: "Add automatically" })
                        .isChecked(),
                ).toBe(false);
                expect(await choices.first().isChecked()).toBe(false);
                expect(await choices.nth(1).isDisabled()).toBe(true);
                expect(
                    await page
                        .getByRole("checkbox", {
                            name: "Select item 3: Secret of the Forest",
                        })
                        .isChecked(),
                ).toBe(true);
                await page
                    .getByText("No verified match in the audio catalog yet", {
                        exact: true,
                    })
                    .waitFor();
                expect(await button("Play selected tracks").isEnabled()).toBe(
                    true,
                );

                //when
                await button("Русский").click();
                await page
                    .getByText("Выбран 1 трек. Свободных мест: 151.", {
                        exact: true,
                    })
                    .waitFor();

                //then
                expect(await choices.first().isChecked()).toBe(false);
                expect(await choices.last().isChecked()).toBe(true);
                expect(read).toHaveBeenCalledTimes(1);
            } finally {
                await page.evaluate(() =>
                    localStorage.removeItem("discord-music:locale:v1"),
                );
            }
        }, 25_000);

        it("should_keep_one_background_import_and_translate_its_progress_queue_and_history", async () => {
            //given
            const gate = deferred<undefined>();
            const plan = youtubePlan("playlist");
            const library = new YoutubeLibrary(
                async (_url, _mode, _signal, limit) => ({
                    ...plan,
                    preview: { ...plan.preview, limit },
                }),
                Date.now,
                async (track) => {
                    await gate.promise;

                    return track === plan.tracks[1]
                        ? "YOUTUBE_VIDEO_UNAVAILABLE"
                        : undefined;
                },
            );

            onTestFinished(() => gate.resolve(undefined));
            const page = await openVisual({ youtube: library });
            const before = auth!.playback.sessions.read(
                sessionRequest.guildId,
            )!;
            const button = (name: string) =>
                page.getByRole("button", { name, exact: true });
            let imports = 0;

            page.on("request", (request) => {
                if (
                    request.method() === "POST" &&
                    request.url().endsWith("/playback/imports")
                ) {
                    imports++;
                }
            });

            try {
                await search(page, "Плейлист");
                await page
                    .locator(".playlist-feedback")
                    .getByText("Проверено: 0/2. Добавлено: 0.", { exact: true })
                    .waitFor();

                //when
                await button("English").click();
                await page
                    .locator(".playlist-feedback")
                    .getByText("Checked: 0/2. Added: 0.", { exact: true })
                    .waitFor();

                //then
                await expectNoticeFits(
                    page.locator('.playlist-feedback[data-busy="true"]'),
                );
                expect(await button("Stop import").isEnabled()).toBe(true);
                expect(
                    await page
                        .getByLabel("Queue and history", { exact: true })
                        .getAttribute("lang"),
                ).toBe("en");
                expect(
                    await page
                        .getByLabel("YouTube playlist link", { exact: true })
                        .inputValue(),
                ).toBe(playlistUrl);
                const empty = page.locator(".queue-empty p");

                expect(await empty.textContent()).toBe(
                    "No tracks in the queue yet.",
                );
                expect(await empty.isVisible()).toBe(false);

                //when
                gate.resolve(undefined);
                await page
                    .locator(".playlist-feedback")
                    .getByText("Added: 1. Not added: 1.", { exact: true })
                    .waitFor();
                await page
                    .getByRole("button", { name: /^Play track 1:/ })
                    .waitFor();
                await button("History and import report").click();
                await button("Not added (1)").click();

                //then
                const dialog = page.getByRole("dialog");

                await dialog
                    .getByText("Video unavailable on YouTube", { exact: true })
                    .waitFor();
                await button("Close history").click();
                await button("Русский").click();
                await page
                    .locator(".playlist-feedback")
                    .getByText("Добавлено: 1. Не добавлено: 1.", {
                        exact: true,
                    })
                    .waitFor();
                await openExcluded(page, 1);
                await dialog
                    .getByText("Видео недоступно в YouTube", { exact: true })
                    .waitFor();
                expect(imports).toBe(1);
                const after = auth!.playback.sessions.read(
                    sessionRequest.guildId,
                )!;

                expect(after.currentItemId).toBe(before.currentItemId);
                expect(after.upcoming).toHaveLength(1);
                expect(auth!.playback.controls.starts).toBe(1);
            } finally {
                await page.evaluate(() =>
                    localStorage.removeItem("discord-music:locale:v1"),
                );
            }
        }, 25_000);
        it("should_keep_current_playback_and_show_rejected_reason_while_import_verification_runs", async () => {
            //given
            const gate = deferred<undefined>();
            const plan = youtubePlan("playlist");
            const library = new YoutubeLibrary(
                async (_url, _mode, _signal, limit) => ({
                    ...plan,
                    preview: { ...plan.preview, limit },
                }),
                Date.now,
                async (track) => {
                    await gate.promise;

                    return track === plan.tracks[1]
                        ? "YOUTUBE_VIDEO_UNAVAILABLE"
                        : undefined;
                },
            );

            onTestFinished(() => gate.resolve(undefined));
            const timestamp = Date.now();
            const page = await openVisual({
                youtube: library,
                playbackNow: () => timestamp,
            });
            const before = auth!.playback.sessions.read(
                sessionRequest.guildId,
            )!;
            const receipt = page.waitForResponse(
                (response) =>
                    response.url().endsWith("/playback/imports") &&
                    response.request().method() === "POST" &&
                    response.status() === 202,
            );

            //when
            await search(page, "Плейлист");
            const admitted = await (await receipt).json();

            expect(admitted.operation).toMatchObject({
                state: "checking",
                total: 0,
                updatedAt: timestamp,
            });
            await page
                .getByText("Проверено: 0/2. Добавлено: 0.", { exact: true })
                .waitFor();
            //then
            await expectNoticeFits(
                page.locator('.playlist-feedback[data-busy="true"]'),
            );
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming,
            ).toHaveLength(0);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!
                    .currentItemId,
            ).toBe(before.currentItemId);
            expect(auth!.playback.controls.starts).toBe(1);
            //when
            gate.resolve(undefined);
            await page
                .getByText("Добавлено: 1. Не добавлено: 1.", { exact: true })
                .waitFor();
            expect(
                await page
                    .locator(".playlist-feedback")
                    .getAttribute("data-busy"),
            ).toBe("false");
            await openExcluded(page, 1);
            expect(await page.locator(".history-empty").count()).toBe(0);
            await page
                .getByText("Видео недоступно в YouTube", { exact: true })
                .waitFor();
            await page
                .getByLabel("Треков в очереди", { exact: true })
                .filter({ hasText: "1/150" })
                .waitFor();
            //then
            expect(auth!.playback.controls.starts).toBe(1);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!
                    .currentItemId,
            ).toBe(before.currentItemId);
        }, 25_000);
        it("should_keep_stopped_session_when_automatic_preview_finishes_after_stop", async () => {
            //given
            const gate = deferred<PlaylistPreview>();
            const page = await openVisual({
                playlistPreview: async () => gate.promise,
            });

            onTestFinished(() => gate.resolve({ ...playlistPlan, limit: 150 }));
            //when
            await search(page, "Плейлист");
            await page
                .getByRole("button", { name: "Остановить", exact: true })
                .click();
            await page
                .getByText("Воспроизведение остановлено", { exact: true })
                .waitFor();
            gate.resolve({ ...playlistPlan, limit: 150 });
            await page
                .getByText(
                    "Сеанс или канал изменился во время поиска. Проверьте список и добавьте треки вручную.",
                    { exact: true },
                )
                .waitFor();
            //then
            expect(auth!.playback.controls.starts).toBe(1);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!.state,
            ).toBe("stopped");
        }, 25_000);
        it("should_start_selected_playlist_on_first_search_when_queue_is_idle", async () => {
            //given
            auth!.reset(sessionTrack, {
                playlistPreview: async (_url, _signal, limit = 50) => ({
                    ...playlistPlan,
                    limit,
                }),
            });
            auth!.playback.controls.autoPlaying = true;
            const page = await context.newPage();

            onTestFinished(() => page.close());
            await page.goto(origin);
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .click();
            await selectGuild(page, sessionRequest.guildId);
            await selectChannel(page, sessionRequest.voiceChannelId);
            //when
            await search(page, "Плейлист", "Включить плейлист");
            await page
                .getByText("Запуск принят. Треков: 2.", { exact: true })
                .waitFor();
            //then
            expect(auth!.playback.controls.starts).toBe(1);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming,
            ).toHaveLength(1);
        }, 25_000);
    });
    it("should_focus_the_music_link_without_loading_a_pilot_track_on_first_entry", async () => {
        //given
        await context.clearCookies();
        auth!.reset(sessionTrack, {
            playlistPreview: async (_url, _signal, limit = 50) => ({
                ...playlistPlan,
                limit,
            }),
        });
        auth!.playback.controls.autoPlaying = true;
        const page = await context.newPage();
        const catalog: string[] = [];

        onTestFinished(() => page.close());
        page.on("request", (request) => {
            if (new URL(request.url()).pathname === "/api/catalog") {
                catalog.push(request.method());
            }
        });
        await page.goto(origin);
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await selectGuild(page, sessionRequest.guildId);
        await selectChannel(page, sessionRequest.voiceChannelId);

        //when
        const deck = page.locator(".player-deck");
        const add = deck.getByRole("button", { name: "Добавить музыку" });
        const field = page.getByLabel("Ссылка на плейлист YouTube", {
            exact: true,
        });

        await add.click();

        //then
        expect(
            await field.evaluate((input) => document.activeElement === input),
        ).toBe(true);
        expect(await deck.locator(".music-mascot").count()).toBe(1);
        expect(await page.locator(".music-mascot:visible").count()).toBe(1);
        expect(
            await deck
                .locator(
                    ".track-title, progress, .playback-actions, .queue-contributor",
                )
                .count(),
        ).toBe(0);
        expect(await deck.innerText()).not.toContain(sessionTrack.title);
        expect(catalog).toEqual([]);
        expect(auth!.playback.controls.starts).toBe(0);

        //when
        await field.fill(playlistUrl);
        await add.focus();
        await add.press("Enter");

        //then
        expect(await field.inputValue()).toBe(playlistUrl);
        expect(
            await field.evaluate((input) => document.activeElement === input),
        ).toBe(true);
        expect(auth!.playback.controls.starts).toBe(0);

        //when
        await page
            .getByRole("button", { name: "Включить плейлист", exact: true })
            .click();
        await page.locator('[data-playback-state="playing"]').waitFor();

        //then
        expect(await deck.locator(".empty-player").count()).toBe(0);
        expect(await deck.locator("progress").count()).toBe(1);
        expect(auth!.playback.controls.starts).toBe(1);
        expect(catalog).toEqual([]);
    }, 25_000);

    it("should_open_an_empty_playlist_without_showing_a_second_queue_prompt", async () => {
        //given
        await context.clearCookies();

        //when
        const page = await openInitialPlaylist(async () =>
            playlistWindowPlan(0),
        );

        //then
        await page.locator('.playlist-no-items [data-mood="quiet"]').waitFor();
        expect(await page.locator(".music-mascot:visible").count()).toBe(1);
        expect(auth!.playback.controls.starts).toBe(0);
    });
    it("should_start_selected_playlist_without_prior_track_and_transition_with_one_session", async () => {
        //given
        const page = await openInitialPlaylist();

        expect(auth!.playback.runs).toHaveLength(0);
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.state,
        ).toBe("idle");

        //when
        await page
            .getByRole("button", {
                name: "Воспроизвести выбранные",
                exact: true,
            })
            .click();
        await page
            .getByText("Запуск принят. Треков: 2.", { exact: true })
            .waitFor();
        await page.getByText("Трек воспроизводится", { exact: true }).waitFor();
        const initial = auth!.playback.sessions.read(sessionRequest.guildId)!;

        //then
        expect(initial.upcoming).toHaveLength(1);
        expect(initial.queueVersion).toBe(1);
        expect(auth!.playback.runs).toHaveLength(1);

        //when
        auth!.playback.runs[0]!.result.resolve({
            outcome: "completed",
            cleanupComplete: true,
        });
        await vi.waitFor(() => expect(auth!.playback.runs).toHaveLength(2));
        await page
            .getByLabel("Треков в очереди", { exact: true })
            .filter({ hasText: "0/150" })
            .waitFor();

        //then
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!,
        ).toMatchObject({
            sessionId: initial.sessionId,
            currentItemId: initial.upcoming[0]!.itemId,
            state: "playing",
        });
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
    }, 25_000);
    it("should_allow_new_playlist_after_clean_stop_without_restarting_backend", async () => {
        //given
        const page = await openInitialPlaylist();

        await page
            .getByRole("button", {
                name: "Воспроизвести выбранные",
                exact: true,
            })
            .click();
        await page
            .getByText("Запуск принят. Треков: 2.", { exact: true })
            .waitFor();
        const first = auth!.playback.sessions.read(sessionRequest.guildId)!;

        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();

        //when
        await page
            .getByRole("button", { name: "Показать треки", exact: true })
            .click();
        await page
            .getByRole("button", {
                name: "Воспроизвести выбранные",
                exact: true,
            })
            .click();
        await page
            .getByText("Запуск принят. Треков: 2.", { exact: true })
            .waitFor();

        //then
        const second = auth!.playback.sessions.read(sessionRequest.guildId)!;

        expect(second.sessionId).not.toBe(first.sessionId);
        expect(second.currentItemId).not.toBe(first.currentItemId);
        expect(second.upcoming).toHaveLength(1);
        expect(second.history).toEqual([]);
        await page.setViewportSize({ width: 360, height: 900 });
        expect(
            await page.evaluate(
                () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
        ).toBe(true);
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
    }, 25_000);
    it("should_not_restart_stopped_queue_when_initial_playlist_source_finishes_late", async () => {
        //given
        const gate = deferred<PlaylistPreview>();
        let reads = 0;
        const page = await openInitialPlaylist(async () =>
            ++reads === 1 ? playlistPlan : gate.promise,
        );

        onTestFinished(() => gate.resolve(playlistPlan));
        await page
            .getByRole("button", {
                name: "Воспроизвести выбранные",
                exact: true,
            })
            .click();
        await vi.waitFor(() => expect(reads).toBe(2));

        //when
        await startFixtureTrack(page);
        await page.getByText("Трек воспроизводится", { exact: true }).waitFor();
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        const before = auth!.playback.sessions.read(sessionRequest.guildId)!;

        gate.resolve(playlistPlan);
        await page
            .getByRole("button", {
                name: "Воспроизвести выбранные",
                exact: true,
            })
            .waitFor({ state: "visible" });
        await vi.waitFor(async () =>
            expect(
                await page
                    .getByRole("button", {
                        name: "Воспроизвести выбранные",
                        exact: true,
                    })
                    .isEnabled(),
            ).toBe(true),
        );

        //then
        expect(auth!.playback.sessions.read(sessionRequest.guildId)).toEqual(
            before,
        );
        expect(auth!.playback.runs).toHaveLength(1);
    }, 25_000);
    it("should_recover_initial_playlist_without_replay_when_accepted_response_is_lost", async () => {
        //given
        const page = await openInitialPlaylist();
        let commands = 0;

        page.on("request", (request) => {
            if (
                new URL(request.url()).pathname.endsWith("/playback/playlist")
            ) {
                commands++;
            }
        });
        await page.evaluate(() => {
            const original = window.fetch;

            window.fetch = async (input, options) => {
                const response = await original(input, options);

                if (
                    typeof input === "string" &&
                    input.endsWith("/playback/playlist")
                ) {
                    await response.arrayBuffer();

                    throw new TypeError("simulated initial response loss");
                }

                return response;
            };
        });

        //when
        await page
            .getByRole("button", {
                name: "Воспроизвести выбранные",
                exact: true,
            })
            .click();
        await page
            .getByText(
                "Состояние очереди обновлено. Проверьте список: повторная команда не отправлялась.",
                { exact: true },
            )
            .waitFor();

        //then
        expect(commands).toBe(1);
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(1);
        expect(auth!.playback.runs).toHaveLength(1);
        expect(
            await page
                .getByRole("button", {
                    name: "Добавить выбранные в очередь",
                    exact: true,
                })
                .isDisabled(),
        ).toBe(true);
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
    }, 25_000);
    it("should_load_three_windows_and_start_150_items_when_more_is_explicitly_requested", async () => {
        //given
        const limits: number[] = [];
        const page = await openInitialPlaylist(
            async (_url, _signal, limit = 50) => {
                limits.push(limit);

                return playlistWindowPlan(limit, limit, true);
            },
        );

        onTestFinished(() => page.close());
        await page
            .getByRole("checkbox", { name: /^Выбрать позицию 1:/ })
            .uncheck();

        //when
        await page
            .getByRole("button", { name: "Загрузить ещё", exact: true })
            .click();
        await page
            .getByText("Позиций: 100. Доступно: 100.", {
                exact: true,
            })
            .waitFor();

        //then
        expect(
            await page
                .getByRole("checkbox", { name: /^Выбрать позицию 1:/ })
                .isChecked(),
        ).toBe(false);
        expect(
            await page
                .getByRole("checkbox", { name: /^Выбрать позицию 51:/ })
                .isChecked(),
        ).toBe(true);

        //when
        await page
            .getByRole("button", { name: "Загрузить ещё", exact: true })
            .click();
        await page
            .getByText("Позиций: 150. Доступно: 150.", {
                exact: true,
            })
            .waitFor();

        //then
        expect(
            await page
                .getByRole("button", { name: "Загрузить ещё", exact: true })
                .count(),
        ).toBe(0);
        expect(
            await page
                .getByText(
                    "Достигнут предел чтения: 150 позиций или три страницы. Оставшиеся записи не загружены.",
                    { exact: true },
                )
                .count(),
        ).toBe(1);
        expect(limits).toEqual([50, 100, 150]);
        expect(
            await page
                .locator(".playlist-result-area")
                .evaluate((node) => node.scrollHeight > node.clientHeight),
        ).toBe(true);
        await mkdir(screenshotDirectory, { recursive: true });
        await page.locator(".playlist-preview").screenshot({
            path: join(screenshotDirectory, "playlist-pagination-desktop.png"),
        });
        await page.setViewportSize({ width: 360, height: 900 });
        expect(
            await page.evaluate(
                () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
        ).toBe(true);
        await page.locator(".playlist-preview").screenshot({
            path: join(screenshotDirectory, "playlist-pagination-mobile.png"),
        });

        //when
        await page
            .getByRole("checkbox", { name: /^Выбрать позицию 1:/ })
            .check();
        await page
            .getByRole("button", {
                name: "Воспроизвести выбранные",
                exact: true,
            })
            .click();
        await page
            .getByText("Запуск принят. Треков: 150.", { exact: true })
            .waitFor();

        //then
        expect(limits).toEqual([50, 100, 150, 150]);
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(149);
        expect(auth!.playback.runs).toHaveLength(1);
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
    }, 25_000);
    it("should_keep_visuals_and_previous_selection_when_pagination_is_cancelled", async () => {
        //given
        const gate = deferred<PlaylistPreview>();
        const page = await openVisual({
            playlistPreview: async (_url, _signal, limit = 50) =>
                limit === 50 ? playlistWindowPlan(50, 50, true) : gate.promise,
        });

        onTestFinished(() => gate.resolve(playlistWindowPlan(100, 100, true)));
        await page
            .getByLabel("Ссылка на плейлист YouTube", { exact: true })
            .fill(playlistUrl);
        await page
            .getByRole("checkbox", { name: "Добавлять сразу", exact: true })
            .uncheck();
        await page
            .getByRole("button", { name: "Показать треки", exact: true })
            .click();
        await page
            .getByText("Позиций: 50. Доступно: 50.", {
                exact: true,
            })
            .waitFor();
        await page
            .getByRole("checkbox", { name: /^Выбрать позицию 1:/ })
            .uncheck();

        //when
        await page
            .getByRole("button", { name: "Загрузить ещё", exact: true })
            .click();
        await page
            .getByText("Получаем список треков…", { exact: true })
            .waitFor();
        const draws = await visualDrawCount(page);

        await waitForDraws(page, draws + 6);
        expect(
            await page
                .getByRole("button", { name: "Остановить", exact: true })
                .isEnabled(),
        ).toBe(true);
        expect(
            await page
                .getByRole("button", {
                    name: "Добавить выбранные в очередь",
                    exact: true,
                })
                .isDisabled(),
        ).toBe(true);
        await page
            .getByRole("button", { name: "Отменить проверку", exact: true })
            .click();
        gate.resolve(playlistWindowPlan(100, 100, true));

        //then
        expect(
            await page
                .getByText("Позиций: 50. Доступно: 50.", {
                    exact: true,
                })
                .count(),
        ).toBe(1);
        expect(
            await page
                .getByRole("checkbox", { name: /^Выбрать позицию 1:/ })
                .isChecked(),
        ).toBe(false);
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.state,
        ).toBe("playing");
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(0);
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
    }, 25_000);
    it("should_clear_entire_selection_when_previously_loaded_prefix_changes_on_more", async () => {
        //given
        const page = await openInitialPlaylist(
            async (_url, _signal, limit = 50) => {
                const plan = playlistWindowPlan(limit, limit, true);

                return limit === 50
                    ? plan
                    : {
                          ...plan,
                          items: plan.items.map((item) =>
                              item.position === 0
                                  ? {
                                        ...item,
                                        title: "Changed recording title",
                                    }
                                  : item,
                          ),
                      };
            },
        );

        await page
            .getByRole("checkbox", { name: /^Выбрать позицию 1:/ })
            .uncheck();

        //when
        await page
            .getByRole("button", { name: "Загрузить ещё", exact: true })
            .click();
        await page
            .getByText(
                "Плейлист изменился. Выбор сброшен. Проверьте обновлённый список.",
                { exact: true },
            )
            .waitFor();

        //then
        expect(
            await page.getByRole("checkbox", { checked: true }).count(),
        ).toBe(0);
        expect(
            await page
                .getByRole("button", {
                    name: "Воспроизвести выбранные",
                    exact: true,
                })
                .isDisabled(),
        ).toBe(true);
        expect(
            await page
                .getByText("Позиций: 100. Доступно: 100.", {
                    exact: true,
                })
                .count(),
        ).toBe(1);
        expect(auth!.playback.runs).toHaveLength(0);
    }, 25_000);
    it("should_keep_prefix_on_page_failure_and_show_completion_when_explicit_retry_succeeds", async () => {
        //given
        let attempts = 0;
        const page = await openInitialPlaylist(
            async (_url, _signal, limit = 50) => {
                attempts++;

                if (attempts === 2) {
                    throw new Error("controlled next-page failure");
                }

                return playlistWindowPlan(
                    limit === 50 ? 50 : 51,
                    limit,
                    limit === 50,
                );
            },
        );

        await page
            .getByRole("checkbox", { name: /^Выбрать позицию 1:/ })
            .uncheck();

        //when
        await page
            .getByRole("button", { name: "Загрузить ещё", exact: true })
            .click();
        await page
            .getByText("Не удалось получить список треков. Повторите запрос.", {
                exact: true,
            })
            .waitFor();

        //then
        expect(
            await page
                .getByText("Позиций: 50. Доступно: 50.", {
                    exact: true,
                })
                .count(),
        ).toBe(1);
        expect(
            await page
                .getByRole("checkbox", { name: /^Выбрать позицию 1:/ })
                .isChecked(),
        ).toBe(false);

        //when
        await page
            .getByRole("button", { name: "Загрузить ещё", exact: true })
            .click();
        await page
            .getByText("Плейлист прочитан полностью.", { exact: true })
            .waitFor();

        //then
        expect(attempts).toBe(3);
        expect(
            await page
                .getByText("Позиций: 51. Доступно: 51.", {
                    exact: true,
                })
                .count(),
        ).toBe(1);
        expect(
            await page
                .getByRole("checkbox", { name: /^Выбрать позицию 1:/ })
                .isChecked(),
        ).toBe(false);
        expect(
            await page
                .getByRole("button", { name: "Загрузить ещё", exact: true })
                .count(),
        ).toBe(0);
        expect(auth!.playback.runs).toHaveLength(0);
    }, 25_000);
    it("should_ignore_late_extended_window_when_playlist_url_changes", async () => {
        //given
        const gate = deferred<PlaylistPreview>();
        const page = await openInitialPlaylist(
            async (_url, _signal, limit = 50) =>
                limit === 50 ? playlistWindowPlan(50, 50, true) : gate.promise,
        );

        onTestFinished(() => gate.resolve(playlistWindowPlan(100, 100, true)));
        await page
            .getByRole("button", { name: "Загрузить ещё", exact: true })
            .click();
        await page
            .getByText("Получаем список треков…", { exact: true })
            .waitFor();

        //when
        await page
            .getByLabel("Ссылка на плейлист YouTube", { exact: true })
            .fill("https://www.youtube.com/playlist?list=PLanother12345");
        gate.resolve(playlistWindowPlan(100, 100, true));

        //then
        expect(await page.locator(".playlist-preview-items").count()).toBe(0);
        expect(
            await page
                .getByRole("button", {
                    name: "Воспроизвести выбранные",
                    exact: true,
                })
                .count(),
        ).toBe(0);
        expect(auth!.playback.runs).toHaveLength(0);
    }, 25_000);
    async function openQueue(track = sessionTrack) {
        auth!.reset(track);
        auth!.playback.controls.autoPlaying = true;
        const page = await context.newPage();

        await page.goto(origin);
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await selectGuild(page, sessionRequest.guildId);
        await selectChannel(page, sessionRequest.voiceChannelId);
        await startFixtureTrack(page);
        await page.getByText("Трек воспроизводится", { exact: true }).waitFor();

        await vi.waitFor(async () =>
            expect(
                await page
                    .getByRole("button", { name: "Пауза", exact: true })
                    .isEnabled(),
            ).toBe(true),
        );

        return page;
    }
    it("should_render_move_and_remove_full_150_entry_queue_when_capacity_is_reached", async () => {
        //given
        const page = await openVisual();
        const state = auth!.playback.sessions.read(sessionRequest.guildId)!;

        for (let index = 0; index < 150; index++) {
            expect(
                auth!.playback.sessions.mutateQueue({
                    ...sessionRequest,
                    sessionId: state.sessionId!,
                    action: "add",
                    trackReference: sessionTrack.trackReference,
                    requestId: `seed-${index}`,
                    expectedQueueVersion: auth!.playback.sessions.read(
                        sessionRequest.guildId,
                    )!.queueVersion,
                }).status,
            ).toBe("applied");
        }

        //when
        await page.reload();
        await selectGuild(page, sessionRequest.guildId);
        await selectChannel(page, sessionRequest.voiceChannelId);
        await page
            .getByLabel("Треков в очереди", { exact: true })
            .filter({ hasText: "150/150" })
            .waitFor();
        await waitForDraws(page, 12);
        const draws = await visualDrawCount(page);
        const rows = page.locator(".queue-scroll .queue-list > li");
        const lastId = await rows.last().getAttribute("data-item-id");
        const handle = rows
            .last()
            .getByRole("button", { name: /^Переместить трек/ });

        await handle.focus();
        await handle.press("Space");
        await handle.press("Home");
        await handle.press("Enter");
        await vi.waitFor(async () =>
            expect(await rows.first().getAttribute("data-item-id")).toBe(
                lastId,
            ),
        );
        await waitForDraws(page, draws + 6);
        expect(
            await page
                .getByLabel("Треков в очереди", { exact: true })
                .textContent(),
        ).toBe("150/150");
        await rows
            .last()
            .getByRole("button", { name: /^Удалить трек/ })
            .click();
        await page
            .getByLabel("Треков в очереди", { exact: true })
            .filter({ hasText: "149/150" })
            .waitFor();

        //then
        await addItems(page, 1);
        await page
            .getByLabel("Треков в очереди", { exact: true })
            .filter({ hasText: "150/150" })
            .waitFor();
        expect(await rows.count()).toBe(150);
        expect(
            await page
                .getByLabel("Треков в очереди", { exact: true })
                .textContent(),
        ).toBe("150/150");
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        expect(await rows.count()).toBe(0);
    }, 25_000);
    it("should_keep_playback_and_login_details_out_of_the_console_when_diagnostics_are_off", async () => {
        //given
        const messages: string[] = [];
        const capture = (message: ConsoleMessage) => {
            messages.push(message.text());
        };

        context.on("console", capture);
        onTestFinished(() => {
            context.off("console", capture);
        });
        //when
        const page = await openQueue();

        onTestFinished(() => page.close());
        const output = messages.join("\n");
        const cookies = await context.cookies(origin);

        //then
        expect(output).not.toMatch(
            /music-diagnostic|dm_session|csrf|oauth-private|Test listener/i,
        );

        for (const marker of [
            ...privateMarkers,
            ...cookies.map((cookie) => cookie.value),
            sessionRequest.actorId,
            sessionRequest.guildId,
            sessionTrack.title,
        ]) {
            expect(output).not.toContain(marker);
        }
    }, 25000);
    it("should_correlate_browser_snapshot_and_sse_through_next_proxy_when_diagnostics_are_enabled", async () => {
        //given
        const records: Record<string, unknown>[] = [];

        diagnosticCapture = [];
        const backendRecords = diagnosticCapture;
        const page = await openQueue();

        onTestFinished(async () => {
            diagnosticCapture = undefined;
            await page.close();
        });
        page.on("console", (message) => {
            if (message.text().startsWith("[music-diagnostic] ")) {
                records.push(
                    JSON.parse(
                        message.text().slice("[music-diagnostic] ".length),
                    ),
                );
            }
        });
        await page.evaluate(() =>
            sessionStorage.setItem("dm.diagnostics", "1"),
        );
        //when
        await page.reload();
        await selectGuild(page, sessionRequest.guildId);
        await page.getByText("Трек воспроизводится", { exact: true }).waitFor();
        await vi.waitFor(() =>
            expect(
                records.some((record) => record.event === "sse.snapshot"),
            ).toBe(true),
        );
        await page.getByRole("button", { name: "Пауза", exact: true }).click();
        await page
            .getByText("Воспроизведение на паузе", { exact: true })
            .waitFor();
        await vi.waitFor(() =>
            expect(
                records.some(
                    (record) =>
                        record.event === "sse.close" &&
                        record.reason === "resync",
                ),
            ).toBe(true),
        );
        //then
        const snapshot = records.find(
            (record) =>
                record.event === "snapshot.end" && record.reason === "ok",
        )!;
        const opened = records.find((record) => record.event === "sse.open")!;

        expect(snapshot.requestId).toBeTypeOf("string");
        expect(opened.requestId).toBeTypeOf("string");

        for (const record of records) {
            expect(Object.keys(record)).not.toContainEqual(
                expect.stringMatching(
                    /^(runtimeId|guildId|sessionId|itemId|currentItemId)$/,
                ),
            );
        }

        expect(backendRecords).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    event: "http.start",
                    requestId: snapshot.requestId,
                    route: "snapshot",
                }),
                expect.objectContaining({
                    event: "http.end",
                    requestId: snapshot.requestId,
                    status: 200,
                    reason: "finish",
                }),
                expect.objectContaining({
                    event: "sse.open",
                    requestId: opened.requestId,
                }),
            ]),
        );
        expect(JSON.stringify([...records, ...backendRecords])).not.toMatch(
            /private|csrf|Cookie|Approved title/,
        );
    }, 25000);
    it("should_render_order_unavailability_and_long_titles_when_playlist_preview_completes", async () => {
        //given
        const title = "VeryLongArtistAndTrackName".repeat(16);
        const plan: PlaylistPreview = {
            schema: 2,
            provider: "youtube",
            playlistId: "PLKoUDBO0HxQM",
            limit: 50,
            hasMore: true,
            items: [
                {
                    position: 0,
                    videoId: "jE0zl_cQnQY",
                    title,
                    status: "admitted",
                    trackReference: "audius:B0aN9",
                },
                {
                    position: 1,
                    videoId: "unknown0001",
                    title: "Another song",
                    status: "unavailable",
                    code: "UNMAPPED_VIDEO",
                },
                {
                    position: 2,
                    videoId: "jE0zl_cQnQY",
                    title: "Repeated song",
                    status: "admitted",
                    trackReference: "audius:B0aN9",
                },
            ],
        };
        const page = await openVisual({ playlistPreview: async () => plan });
        const input = page.getByLabel("Ссылка на плейлист YouTube", {
            exact: true,
        });

        //when
        await input.fill("https://www.youtube.com/playlist?list=PLKoUDBO0HxQM");
        await page
            .getByRole("checkbox", { name: "Добавлять сразу", exact: true })
            .uncheck();
        await page
            .getByRole("button", { name: "Показать треки", exact: true })
            .click();
        await page
            .getByText("Позиций: 3. Доступно: 2.", {
                exact: true,
            })
            .waitFor();

        //then
        expect(
            await page.locator(".playlist-preview-title").allTextContents(),
        ).toEqual([`1. ${title}`, "2. Another song", "3. Repeated song"]);
        expect(
            await page
                .getByText("Прочитано позиций: 3. Список неполный.", {
                    exact: true,
                })
                .count(),
        ).toBe(1);
        expect(
            await page
                .getByText(
                    "Проверенная запись в аудиокаталоге пока не найдена",
                    { exact: true },
                )
                .count(),
        ).toBe(1);
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)?.upcoming,
        ).toHaveLength(0);
        await mkdir(screenshotDirectory, { recursive: true });
        await page.screenshot({
            path: join(screenshotDirectory, "playlist-preview-desktop.png"),
            fullPage: true,
        });
        await page.setViewportSize({ width: 360, height: 850 });
        expect(
            await page.evaluate(
                () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
        ).toBe(true);
        await page.screenshot({
            path: join(screenshotDirectory, "playlist-preview-mobile.png"),
            fullPage: true,
        });
        await input.fill(
            "https://www.youtube.com/playlist?list=PLanother12345",
        );
        expect(await page.locator(".playlist-preview-items").count()).toBe(0);
    }, 25_000);
    it("should_keep_animation_and_stop_available_when_playlist_read_is_pending_and_cancelled", async () => {
        //given
        const gate = deferred<PlaylistPreview>();
        const reader = vi.fn<
            (url: string, signal: AbortSignal) => Promise<PlaylistPreview>
        >(() => gate.promise);
        const page = await openVisual({ playlistPreview: reader });

        onTestFinished(() =>
            gate.resolve({
                schema: 2,
                provider: "youtube",
                playlistId: "PLKoUDBO0HxQM",
                limit: 50,
                hasMore: false,
                items: [],
            }),
        );
        await waitForDraws(page, 12);
        await page
            .getByLabel("Ссылка на плейлист YouTube", { exact: true })
            .fill("https://www.youtube.com/playlist?list=PLKoUDBO0HxQM");

        //when
        await page
            .getByRole("checkbox", { name: "Добавлять сразу", exact: true })
            .uncheck();
        await page
            .getByRole("button", { name: "Показать треки", exact: true })
            .click();
        await vi.waitFor(() => expect(reader).toHaveBeenCalledTimes(1));
        const draws = await visualDrawCount(page);

        await waitForDraws(page, draws + 6);
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await page
            .getByRole("button", { name: "Отменить проверку", exact: true })
            .click();
        gate.resolve({
            schema: 2,
            provider: "youtube",
            playlistId: "PLKoUDBO0HxQM",
            limit: 50,
            hasMore: false,
            items: [],
        });

        //then
        await page.getByText("Проверка отменена.", { exact: true }).waitFor();
        expect(await page.locator(".playlist-preview-items").count()).toBe(0);
        expect(auth!.playback.controls.stops).toBeGreaterThan(0);
        await vi.waitFor(() =>
            expect(reader.mock.calls[0]![1].aborted).toBe(true),
        );
    }, 25_000);
    it("should_append_playlist_batch_without_new_subscription_when_source_read_finishes", async () => {
        //given
        const gate = deferred<PlaylistPreview>();
        let reads = 0;
        const page = await openVisual({
            playlistPreview: async () =>
                ++reads === 1 ? playlistPlan : gate.promise,
        });

        onTestFinished(() => gate.resolve(playlistPlan));
        await page
            .getByLabel("Ссылка на плейлист YouTube", { exact: true })
            .fill(playlistUrl);
        await page
            .getByRole("checkbox", { name: "Добавлять сразу", exact: true })
            .uncheck();
        await page
            .getByRole("button", { name: "Показать треки", exact: true })
            .click();
        await page
            .getByText("Позиций: 3. Доступно: 2.", {
                exact: true,
            })
            .waitFor();
        expect(
            await page
                .getByRole("checkbox", { name: /^Выбрать позицию 2:/ })
                .isDisabled(),
        ).toBe(true);
        let newSubscriptions = 0;

        page.on("request", (request) => {
            if (new URL(request.url()).pathname.endsWith("/events")) {
                newSubscriptions++;
            }
        });

        //when
        await page
            .getByRole("button", {
                name: "Добавить выбранные в очередь",
                exact: true,
            })
            .click();
        await vi.waitFor(() => expect(reads).toBe(2));
        const draws = await visualDrawCount(page);

        await waitForDraws(page, draws + 6);
        gate.resolve(playlistPlan);
        await page
            .getByText("Добавлено в очередь: 2.", { exact: true })
            .waitFor();
        await page
            .getByLabel("Треков в очереди", { exact: true })
            .filter({ hasText: "2/150" })
            .waitFor();

        //then
        expect(newSubscriptions).toBe(0);
        expect(auth!.playback.runs).toHaveLength(1);
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.state,
        ).toBe("playing");
        expect(
            await page
                .getByRole("button", {
                    name: "Добавить выбранные в очередь",
                    exact: true,
                })
                .count(),
        ).toBe(0);
    }, 25_000);
    it("should_add_selected_playlist_batch_subset_and_keep_pause_when_one_slot_remains", async () => {
        //given
        const page = await openVisual({
            playlistPreview: async () => playlistPlan,
        });

        await page.getByRole("button", { name: "Пауза", exact: true }).click();
        await page
            .getByText("Воспроизведение на паузе", { exact: true })
            .waitFor();
        const state = auth!.playback.sessions.read(sessionRequest.guildId)!;

        for (let index = 0; index < 149; index++) {
            auth!.playback.sessions.mutateQueue({
                ...sessionRequest,
                sessionId: state.sessionId!,
                action: "add",
                requestId: `seed-batch-${index}`,
                expectedQueueVersion: auth!.playback.sessions.read(
                    sessionRequest.guildId,
                )!.queueVersion,
                trackReference: sessionTrack.trackReference,
            });
        }

        await page
            .getByLabel("Треков в очереди", { exact: true })
            .filter({ hasText: "149/150" })
            .waitFor();
        await page
            .getByLabel("Ссылка на плейлист YouTube", { exact: true })
            .fill(playlistUrl);
        await page
            .getByRole("checkbox", { name: "Добавлять сразу", exact: true })
            .uncheck();
        await page
            .getByRole("button", { name: "Показать треки", exact: true })
            .click();
        await page
            .getByText("Позиций: 3. Доступно: 2.", {
                exact: true,
            })
            .waitFor();
        const button = page.getByRole("button", {
            name: "Добавить выбранные в очередь",
            exact: true,
        });

        expect(await button.isDisabled()).toBe(true);

        //when
        await page
            .getByRole("checkbox", { name: /^Выбрать позицию 1:/ })
            .uncheck();
        await button.click();
        await page
            .getByText("Добавлено в очередь: 1.", { exact: true })
            .waitFor();
        await page
            .getByLabel("Треков в очереди", { exact: true })
            .filter({ hasText: "150/150" })
            .waitFor();

        //then
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.state,
        ).toBe("paused");
        expect(auth!.playback.controls.resumes).toBe(0);
        expect(auth!.playback.runs).toHaveLength(1);
    }, 25_000);
    it("should_leave_queue_stopped_when_stop_arrives_during_playlist_batch_read", async () => {
        //given
        const gate = deferred<PlaylistPreview>();
        let reads = 0;
        const page = await openVisual({
            playlistPreview: async () =>
                ++reads === 1 ? playlistPlan : gate.promise,
        });

        onTestFinished(() => gate.resolve(playlistPlan));
        await page
            .getByLabel("Ссылка на плейлист YouTube", { exact: true })
            .fill(playlistUrl);
        await page
            .getByRole("checkbox", { name: "Добавлять сразу", exact: true })
            .uncheck();
        await page
            .getByRole("button", { name: "Показать треки", exact: true })
            .click();
        await page
            .getByText("Позиций: 3. Доступно: 2.", {
                exact: true,
            })
            .waitFor();
        await page
            .getByRole("button", {
                name: "Добавить выбранные в очередь",
                exact: true,
            })
            .click();
        await vi.waitFor(() => expect(reads).toBe(2));

        //when
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        gate.resolve(playlistPlan);
        await vi.waitFor(async () =>
            expect(
                await page
                    .getByLabel("Ссылка на плейлист YouTube", { exact: true })
                    .isEnabled(),
            ).toBe(true),
        );

        //then
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(0);
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.state,
        ).toBe("stopped");
        expect(auth!.playback.runs).toHaveLength(1);
    }, 25_000);
    it("should_recover_without_replay_when_applied_playlist_batch_response_is_lost", async () => {
        //given
        const page = await openVisual({
            playlistPreview: async () => playlistPlan,
        });

        await page
            .getByLabel("Ссылка на плейлист YouTube", { exact: true })
            .fill(playlistUrl);
        await page
            .getByRole("checkbox", { name: "Добавлять сразу", exact: true })
            .uncheck();
        await page
            .getByRole("button", { name: "Показать треки", exact: true })
            .click();
        await page
            .getByText("Позиций: 3. Доступно: 2.", {
                exact: true,
            })
            .waitFor();
        let commands = 0;

        page.on("request", (request) => {
            if (new URL(request.url()).pathname.endsWith("/queue/playlist")) {
                commands++;
            }
        });
        await page.evaluate(() => {
            const original = window.fetch;

            window.fetch = async (input, options) => {
                const response = await original(input, options);

                if (
                    typeof input === "string" &&
                    input.endsWith("/queue/playlist")
                ) {
                    await response.arrayBuffer();

                    throw new TypeError("simulated batch response loss");
                }

                return response;
            };
        });

        //when
        await page
            .getByRole("button", {
                name: "Добавить выбранные в очередь",
                exact: true,
            })
            .click();
        await page
            .getByText(
                "Состояние очереди обновлено. Проверьте список: повторная команда не отправлялась.",
                { exact: true },
            )
            .waitFor();
        await page
            .getByLabel("Треков в очереди", { exact: true })
            .filter({ hasText: "2/150" })
            .waitFor();

        //then
        expect(commands).toBe(1);
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(2);
        expect(
            await page
                .getByRole("button", {
                    name: "Добавить выбранные в очередь",
                    exact: true,
                })
                .isDisabled(),
        ).toBe(true);
    }, 25_000);
    async function openVisual(
        options: Parameters<typeof installVisualMetrics>[1] & {
            reduced?: boolean;
            youtube?: YoutubeLibrary;
            playbackNow?: () => number;
            playlistPreview?: (
                url: string,
                signal: AbortSignal,
                limit?: number,
            ) => Promise<PlaylistPreview>;
        } = {},
        track = sessionTrack,
        address = origin,
    ) {
        auth!.reset(track, {
            visualization: true,
            ...(options.playbackNow
                ? { playbackNow: options.playbackNow }
                : {}),
            ...(options.youtube ? { youtube: options.youtube } : {}),
            ...(options.playlistPreview
                ? { playlistPreview: options.playlistPreview }
                : {}),
        });
        auth!.playback.controls.autoPlaying = true;
        const page = await context.newPage();

        if (options.youtube) {
            page.setDefaultTimeout(5000);
        }

        onTestFinished(async () => {
            await page.close();
        });
        const errors: string[] = [];

        page.on("pageerror", (error) => errors.push(error.message));
        page.on("console", (message) => {
            if (/hydration|hydrated/i.test(message.text())) {
                errors.push(message.text());
            }
        });
        onTestFinished(() => {
            expect(errors).toEqual([]);
        });
        await installVisualMetrics(page, options);

        if (options.reduced) {
            await page.emulateMedia({ reducedMotion: "reduce" });
        }

        await page.goto(address, { timeout: 30_000 });
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await selectGuild(page, sessionRequest.guildId);
        await selectChannel(page, sessionRequest.voiceChannelId);
        await startFixtureTrack(page);
        await page.getByText("Трек воспроизводится", { exact: true }).waitFor();
        await page
            .locator(
                options.noCanvas
                    ? '[data-visual-view="static"]'
                    : '[data-visual-status="ready"], [data-visual-status="reduced"]',
            )
            .waitFor();

        return page;
    }
    describe("YouTube source modes in production player", () => {
        const planFor = (mode: YoutubeMode) =>
            youtubePlan(
                mode,
                mode === "track"
                    ? ["abcdefghijk"]
                    : ["abcdefghijk", "lmnopqrstuv"],
            );
        const modeButton = (page: import("playwright").Page, name: string) =>
            page
                .getByRole("group", { name: "Источник музыки" })
                .getByRole("button", { name, exact: true });

        async function showSource(
            page: import("playwright").Page,
            mode: "Трек" | "Радио",
        ) {
            await modeButton(page, mode).click();
            await page
                .getByLabel(
                    mode === "Трек"
                        ? "Ссылка на трек YouTube"
                        : "Ссылка на радиомикс YouTube",
                    { exact: true },
                )
                .fill(sourceUrl);
            await page
                .getByRole("checkbox", { name: "Добавлять сразу", exact: true })
                .uncheck();
            await page
                .getByRole("button", {
                    name:
                        mode === "Трек"
                            ? "Показать трек"
                            : "Показать радиомикс",
                    exact: true,
                })
                .click();
            await page.locator(".playlist-preview-items li").first().waitFor();
        }

        it("should_describe_the_actual_link_action_on_hover_and_focus_before_submitting", async () => {
            //given
            const read = vi.fn(async () => planFor("track"));
            const page = await openVisual({
                youtube: new YoutubeLibrary(read),
            });
            const input = page.locator(".playlist-preview input[type=url]");
            const checkbox = page.getByRole("checkbox", {
                name: "Добавлять сразу",
            });
            const action = (name: string) =>
                page.getByRole("button", { name, exact: true });
            const tip = (name: string) =>
                page.getByRole("tooltip", { name, exact: true });
            const add = action("Добавить трек в очередь");
            const preview = action("Показать трек");

            //when
            await modeButton(page, "Трек").click();
            await input.fill(sourceUrl);
            await add.hover();
            await tip("Добавить трек в очередь").waitFor();
            const before = await add.boundingBox();

            await checkbox.uncheck();
            await preview.focus();

            //then
            await tip("Показать трек").waitFor();
            await input.dispatchEvent("scroll");
            await page.evaluate(() => new Promise(requestAnimationFrame));
            expect(await tip("Показать трек").isVisible()).toBe(true);
            expect(await preview.boundingBox()).toEqual(before);
            await modeButton(page, "Плейлист").click();
            await action("Показать радиомикс").waitFor();
            await checkbox.check();
            await action("Добавить радиомикс в очередь").waitFor();
            await input.fill(playlistUrl);
            expect(await checkbox.isChecked()).toBe(false);
            await action("Показать треки").waitFor();
            await input.fill(sourceUrl);
            expect(await checkbox.isChecked()).toBe(true);

            try {
                await action("English").click();
                await action("Add mix to queue").focus();
                await tip("Add mix to queue").waitFor();
                expect(read).not.toHaveBeenCalled();
            } finally {
                await page.evaluate(() =>
                    localStorage.removeItem("discord-music:locale:v1"),
                );
            }
        }, 25_000);

        it("should_compact_links_after_blur_and_keep_the_full_address_until_explicit_search", async () => {
            //given
            const read = vi.fn(async (_url: string, mode: YoutubeMode) =>
                planFor(mode),
            );
            const page = await openVisual({
                youtube: new YoutubeLibrary(read),
            });
            const input = page.locator(".playlist-preview input[type=url]");
            const caption = page.locator(".music-link-caption");
            const search = page.getByRole("button", {
                name: "Добавить трек в очередь",
                exact: true,
            });
            const url = (sourceUrl + "&index=7&si=test%2Fshare&extra=").padEnd(
                2048,
                "a",
            );

            await page.setViewportSize({ width: 320, height: 800 });
            await modeButton(page, "Трек").click();
            const before = await search.boundingBox();

            //when
            await input.fill(url);
            expect(await caption.isVisible()).toBe(false);
            await input.press("Tab");

            //then
            await caption.waitFor();
            expect(await caption.textContent()).toBe("YouTube · Трек");
            expect(await search.boundingBox()).toEqual(before);
            expect(await input.inputValue()).toBe(url);
            await input.click();
            await input.press("Control+a");
            expect(await caption.isVisible()).toBe(false);
            expect(
                await input.evaluate((node: HTMLInputElement) =>
                    node.value.slice(node.selectionStart!, node.selectionEnd!),
                ),
            ).toBe(url);
            await modeButton(page, "Плейлист").click();
            expect(await caption.textContent()).toBe("YouTube · Радио");
            await input.fill(
                "https://www.youtube.com/playlist?list=PL1234567890&si=share",
            );
            await input.blur();
            expect(await caption.textContent()).toBe("YouTube · Плейлист");
            await input.fill(
                "https://other.example/playlist?list=PL1234567890",
            );
            await input.blur();
            expect(await caption.count()).toBe(0);
            expect(read).not.toHaveBeenCalled();
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming,
            ).toEqual([]);
        }, 25_000);

        it("should_keep_a_background_track_title_out_of_an_edited_link_for_the_same_video", async () => {
            //given
            const pending = deferred<YoutubePlan>();
            const read = vi.fn(() => pending.promise);
            const page = await openVisual({
                youtube: new YoutubeLibrary(read),
            });
            const input = page.locator(".music-link input");
            const original = (sourceUrl + "&index=7&si=share%2Fid&x=").padEnd(
                2048,
                "b",
            );
            const edited = sourceUrl + "&index=8";
            const plan = planFor("track");

            onTestFinished(() => pending.resolve(plan));
            await modeButton(page, "Трек").click();
            await input.fill(original);
            await page
                .getByRole("button", {
                    name: "Добавить трек в очередь",
                    exact: true,
                })
                .click();
            await vi.waitFor(() => expect(read).toHaveBeenCalledOnce(), {
                timeout: 5000,
            });

            //when
            await input.fill(edited);
            await input.blur();
            pending.resolve(plan);
            await page
                .getByText("Добавлено: 1. Не добавлено: 0.", { exact: true })
                .waitFor({ timeout: 8000 });

            //then
            expect(read).toHaveBeenCalledWith(
                original,
                "track",
                expect.anything(),
                1,
            );
            expect(await input.inputValue()).toBe(edited);
            expect(
                await page.locator(".music-link-caption").textContent(),
            ).toBe("YouTube · Трек");
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming,
            ).toHaveLength(1);
        }, 25_000);

        it("should_append_track_and_radio_without_restarting_music_then_play_selected_youtube_card", async () => {
            //given
            const read = vi.fn(async (_url: string, mode: YoutubeMode) =>
                planFor(mode),
            );
            const page = await openVisual({
                youtube: new YoutubeLibrary(read),
            });
            const starts = auth!.playback.controls.starts;
            const canvas = await page
                .locator(".visualization-canvas")
                .elementHandle();

            //when
            await showSource(page, "Трек");
            expect(
                await page.locator(".playlist-preview-items li").count(),
            ).toBe(1);
            await page
                .getByRole("button", {
                    name: "Добавить выбранные в очередь",
                    exact: true,
                })
                .click();
            await vi.waitFor(async () =>
                expect(await page.locator(".queue-row").count()).toBe(1),
            );
            await showSource(page, "Радио");
            expect(
                await page.locator(".playlist-preview-items li").count(),
            ).toBe(2);
            await page
                .getByRole("button", {
                    name: "Добавить выбранные в очередь",
                    exact: true,
                })
                .click();
            await vi.waitFor(async () =>
                expect(await page.locator(".queue-row").count()).toBe(3),
            );

            //then
            expect(auth!.playback.controls.starts).toBe(starts);
            expect(
                await canvas!.evaluate((element) => element.isConnected),
            ).toBe(true);
            const draws = await visualDrawCount(page);

            await waitForDraws(page, draws + 4);
            expect(read.mock.calls.map((call) => call[1])).toEqual([
                "track",
                "radio",
            ]);
            await page
                .getByRole("button", { name: "Следующий трек", exact: true })
                .click();
            await page
                .locator(".track-title")
                .filter({ hasText: "YouTube track 1" })
                .waitFor();
            expect(auth!.playback.runs.at(-1)!.request.trackReference).toBe(
                planFor("track").tracks[0]!.trackReference,
            );
        }, 30000);

        it("should_start_from_source_preview_and_restart_the_same_card_after_stop", async () => {
            //given
            const read = vi.fn(async (_url: string, mode: YoutubeMode) =>
                planFor(mode),
            );
            const page = await openVisual({
                youtube: new YoutubeLibrary(read),
            });

            await page
                .getByRole("button", { name: "Остановить", exact: true })
                .click();
            await vi.waitFor(() =>
                expect(
                    auth!.playback.sessions.read(sessionRequest.guildId)!
                        .cleanupComplete,
                ).toBe(true),
            );
            //when
            await showSource(page, "Трек");
            await page
                .getByRole("button", {
                    name: "Воспроизвести выбранные",
                    exact: true,
                })
                .click();
            await page
                .locator(".track-title")
                .filter({ hasText: "YouTube track 1" })
                .waitFor();
            const firstSession = auth!.playback.sessions.read(
                sessionRequest.guildId,
            )!.sessionId;

            await page
                .getByRole("button", { name: "Остановить", exact: true })
                .click();
            await vi.waitFor(async () =>
                expect(
                    await page
                        .getByRole("button", {
                            name: "Включить трек",
                            exact: true,
                        })
                        .isEnabled(),
                ).toBe(true),
            );
            await page
                .getByRole("button", { name: "Включить трек", exact: true })
                .click();
            await vi.waitFor(() => {
                const snapshot = auth!.playback.sessions.read(
                    sessionRequest.guildId,
                )!;

                expect(snapshot.sessionId).not.toBe(firstSession);
                expect(snapshot.state).toBe("playing");
            });

            //then
            expect(read).toHaveBeenCalledOnce();
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!.track!
                    .trackReference,
            ).toBe(planFor("track").tracks[0]!.trackReference);
            await addItems(page, 1);
            await page
                .locator(".queue-row .queue-title")
                .filter({ hasText: "YouTube track 1" })
                .waitFor();
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!
                    .upcoming[0]!.trackReference,
            ).toBe(planFor("track").tracks[0]!.trackReference);
        }, 30000);

        it("should_clear_previous_source_selection_and_keep_url_and_canvas_when_mode_changes", async () => {
            //given
            const read = vi.fn(async (_url: string, mode: YoutubeMode) =>
                planFor(mode),
            );
            const page = await openVisual({
                youtube: new YoutubeLibrary(read),
            });

            await showSource(page, "Трек");
            const caption = page.locator(".music-link-caption");

            expect(await caption.textContent()).toBe(
                "YouTube · Трек · YouTube track 1",
            );
            const canvas = await page
                .locator(".visualization-canvas")
                .elementHandle();
            const starts = auth!.playback.controls.starts;

            //when
            await modeButton(page, "Радио").focus();
            await modeButton(page, "Радио").press("Space");

            //then
            expect(await caption.textContent()).toBe("YouTube · Радио");
            expect(
                await page.locator(".playlist-preview-items li").count(),
            ).toBe(0);
            expect(
                await page
                    .getByLabel("Ссылка на радиомикс YouTube", { exact: true })
                    .inputValue(),
            ).toBe(sourceUrl);
            expect(
                await page
                    .getByRole("button", {
                        name: "Добавить выбранные в очередь",
                        exact: true,
                    })
                    .count(),
            ).toBe(0);
            expect(
                await canvas!.evaluate((element) => element.isConnected),
            ).toBe(true);
            expect(auth!.playback.controls.starts).toBe(starts);
            expect(read).toHaveBeenCalledOnce();
        }, 25000);

        it("should_keep_source_panel_geometry_during_radio_loading_and_skip_unavailable_selection", async () => {
            //given
            const pending = deferred<YoutubePlan>();
            const read = vi.fn(() => pending.promise);
            const page = await openVisual({
                youtube: new YoutubeLibrary(read),
            });
            const boxes = () =>
                page.evaluate(() =>
                    [
                        ".topbar",
                        ".app-footer",
                        ".player-deck",
                        ".player-queue",
                        ".playlist-input-row",
                    ].map((selector) => {
                        const box = document
                            .querySelector(selector)!
                            .getBoundingClientRect();

                        return {
                            x: box.x,
                            y: box.y,
                            width: box.width,
                            height: box.height,
                        };
                    }),
                );
            const before = await boxes();

            //when
            await modeButton(page, "Радио").click();
            await page
                .getByLabel("Ссылка на радиомикс YouTube", { exact: true })
                .fill(sourceUrl);
            await page
                .getByRole("checkbox", { name: "Добавлять сразу", exact: true })
                .uncheck();
            await page
                .getByRole("button", {
                    name: "Показать радиомикс",
                    exact: true,
                })
                .click();
            await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
            expect(await boxes()).toEqual(before);
            const plan = planFor("radio");

            pending.resolve({
                ...plan,
                preview: {
                    ...plan.preview,
                    items: [
                        plan.preview.items[0]!,
                        {
                            position: 1,
                            videoId: "lmnopqrstuv",
                            title: "Unavailable test video",
                            status: "unavailable",
                            code: "YOUTUBE_VIDEO_UNAVAILABLE",
                        },
                    ],
                },
                tracks: [plan.tracks[0]!],
            });
            await page.locator(".playlist-preview-items li").nth(1).waitFor();

            //then
            expect(await boxes()).toEqual(before);
            expect(
                await page
                    .locator(".playlist-preview-items input")
                    .nth(1)
                    .isDisabled(),
            ).toBe(true);
            await mkdir(screenshotDirectory, { recursive: true });
            await page.screenshot({
                path: join(
                    screenshotDirectory,
                    "youtube-source-modes-desktop.png",
                ),
            });
            await page
                .getByRole("button", {
                    name: "Добавить выбранные в очередь",
                    exact: true,
                })
                .click();
            await vi.waitFor(async () =>
                expect(await page.locator(".queue-row").count()).toBe(1),
            );
            await page.setViewportSize({ width: 390, height: 844 });
            await page.locator(".playlist-preview").scrollIntoViewIfNeeded();
            await page.screenshot({
                path: join(
                    screenshotDirectory,
                    "youtube-source-modes-mobile.png",
                ),
            });
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth),
            ).toBe(390);
        }, 30000);
    });
    describe("room workspace presentation", () => {
        it("should_keep_room_and_player_independent_when_service_status_is_refreshed", async () => {
            //given
            const page = await openVisual();

            await page.setViewportSize({ width: 1440, height: 1000 });
            const subscriptions: string[] = [];

            page.on("request", (request) => {
                if (new URL(request.url()).pathname.endsWith("/events")) {
                    subscriptions.push(request.url());
                }
            });
            const room = await page.locator(".room-panel").boundingBox();
            const player = await page.locator(".playback-card").boundingBox();
            const source = await page
                .locator(".playlist-preview")
                .boundingBox();
            const deck = await page.locator(".playback-layout").boundingBox();

            expect(room!.x + room!.width).toBeLessThan(player!.x);
            const queue = await page.locator(".player-queue").boundingBox();

            expect(source!.y).toBeGreaterThan(queue!.y);
            expect(source!.y + source!.height).toBeLessThan(
                queue!.y + queue!.height,
            );
            expect(source!.x).toBeGreaterThan(deck!.x);
            await waitForDraws(page, 12);
            const draws = await visualDrawCount(page);
            const starts = auth!.playback.controls.starts;

            //when
            await page.getByRole("button", { name: "Проверить снова" }).click();
            await page
                .getByRole("status")
                .getByText("Сервис готов", { exact: true })
                .waitFor();
            await waitForDraws(page, draws + 6);

            //then
            expect(auth!.playback.controls.starts).toBe(starts);
            expect(subscriptions).toEqual([]);
            expect(
                await page
                    .getByRole("button", { name: "Пауза", exact: true })
                    .isEnabled(),
            ).toBe(true);
            await mkdir(screenshotDirectory, { recursive: true });
            await page.screenshot({
                path: join(screenshotDirectory, "workspace-player-desktop.png"),
                fullPage: true,
            });
            await page.setViewportSize({ width: 360, height: 900 });
            const geometry = await page.evaluate(() => ({
                width: document.documentElement.scrollWidth,
                offenders: [...document.querySelectorAll("body *")]
                    .map((element) => ({
                        tag: element.tagName,
                        className: element.className,
                        right: element.getBoundingClientRect().right,
                        position: getComputedStyle(element).position,
                    }))
                    .filter((element) => element.right > innerWidth + 0.5)
                    .slice(0, 12),
            }));

            await page.screenshot({
                path: join(screenshotDirectory, "workspace-player-mobile.png"),
                fullPage: true,
            });
            expect(
                geometry.width,
                JSON.stringify(geometry),
            ).toBeLessThanOrEqual(360);
            expect(
                await page.evaluate(
                    () => document.documentElement.scrollWidth <= innerWidth,
                ),
            ).toBe(true);
            await page.screenshot({
                path: join(screenshotDirectory, "workspace-player-mobile.png"),
                fullPage: true,
            });
        }, 25000);

        it("should_present_login_without_playback_controls_when_no_discord_session_exists", async () => {
            //given
            await context.clearCookies();
            const page = await context.newPage();

            onTestFinished(() => page.close());

            //when
            await page.goto(origin);
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .waitFor();

            //then
            expect(await page.locator(".workspace-welcome").isVisible()).toBe(
                true,
            );
            expect(await page.locator('[data-mood="happy"]').isVisible()).toBe(
                true,
            );
            expect(await page.locator(".playback-card").count()).toBe(0);
            expect(await page.locator("canvas").count()).toBe(0);
            await page.setViewportSize({ width: 1440, height: 1000 });
            await page.screenshot({
                path: join(
                    screenshotDirectory,
                    "workspace-welcome-desktop.png",
                ),
                fullPage: true,
            });
            await page.setViewportSize({ width: 360, height: 900 });
            expect(
                await page
                    .locator(".account-link")
                    .evaluate(
                        (link) =>
                            link.getBoundingClientRect().bottom <=
                            link.closest(".room-panel")!.getBoundingClientRect()
                                .bottom,
                    ),
            ).toBe(true);
            expect(
                await page.evaluate(
                    () => document.documentElement.scrollWidth <= innerWidth,
                ),
            ).toBe(true);
            await page.screenshot({
                path: join(screenshotDirectory, "workspace-welcome-mobile.png"),
                fullPage: true,
            });
        }, 15000);
    });

    describe("stable player workspace", () => {
        async function geometry(page: import("playwright").Page) {
            return page.evaluate(() =>
                Object.fromEntries(
                    [
                        ".topbar",
                        ".app-footer",
                        ".room-panel",
                        ".player-deck",
                        ".playback-actions",
                        ".player-queue",
                        ".playlist-input-row",
                    ].map((selector) => {
                        const box = document
                            .querySelector(selector)!
                            .getBoundingClientRect();

                        return [
                            selector,
                            {
                                x: box.x,
                                y: box.y,
                                width: box.width,
                                height: box.height,
                            },
                        ];
                    }),
                ),
            );
        }

        it("should_keep_player_geometry_and_stream_when_room_tree_and_command_notices_change", async () => {
            //given
            const page = await openVisual();
            const before = await geometry(page);
            const starts = auth!.playback.controls.starts;
            const reads = auth!.controls.guildReads;
            const subscriptions: string[] = [];

            page.on("request", (request) => {
                if (new URL(request.url()).pathname.endsWith("/events")) {
                    subscriptions.push(request.url());
                }
            });
            await waitForDraws(page, 12);
            const draws = await visualDrawCount(page);
            const node = page.locator(
                `[data-guild-id="${sessionRequest.guildId}"]`,
            );

            //when
            await node.click();
            expect(await node.getAttribute("aria-expanded")).toBe("false");
            expect(await geometry(page)).toEqual(before);
            await node.click();
            await addItems(page, 1);
            await page.locator(".queue-row").first().waitFor();
            await waitForDraws(page, draws + 6);

            //then
            expect(await geometry(page)).toEqual(before);
            expect(auth!.playback.controls.starts).toBe(starts);
            expect(auth!.controls.guildReads).toBe(reads);
            expect(subscriptions).toEqual([]);
            await mkdir(screenshotDirectory, { recursive: true });
            await page.screenshot({
                path: join(screenshotDirectory, "stable-workspace-desktop.png"),
            });
        }, 25000);

        it("should_keep_controls_stationary_when_playlist_loading_results_and_failure_replace_notices", async () => {
            //given
            const pending = deferred<PlaylistPreview>();
            let failed = false;
            const page = await openVisual({
                playlistPreview: () =>
                    failed
                        ? Promise.reject(
                              new Error("fixture source unavailable"),
                          )
                        : pending.promise,
            });
            const before = await geometry(page);

            //when
            await page
                .getByLabel("Ссылка на плейлист YouTube", { exact: true })
                .fill(playlistUrl);
            await page
                .getByRole("checkbox", { name: "Добавлять сразу", exact: true })
                .uncheck();
            await page
                .getByRole("button", { name: "Показать треки", exact: true })
                .click();
            await page
                .getByText("Получаем список треков…", { exact: true })
                .waitFor();
            expect(await geometry(page)).toEqual(before);
            pending.resolve(playlistPlan);
            await page
                .locator(".playlist-preview-items input")
                .first()
                .waitFor();
            expect(await geometry(page)).toEqual(before);
            failed = true;
            await page
                .getByRole("checkbox", { name: "Добавлять сразу", exact: true })
                .uncheck();
            await page
                .getByRole("button", { name: "Показать треки", exact: true })
                .click();
            await page
                .getByText("Получаем список треков…", { exact: true })
                .waitFor({ state: "hidden" });

            //then
            expect(await geometry(page)).toEqual(before);
            expect(
                await page
                    .getByRole("button", { name: "Пауза", exact: true })
                    .isEnabled(),
            ).toBe(true);
        }, 25000);

        it("should_keep_header_and_footer_visible_when_narrow_main_content_scrolls", async () => {
            //given
            const page = await openVisual();

            await page.setViewportSize({ width: 390, height: 844 });
            const chrome = () =>
                page.evaluate(() =>
                    [".topbar", ".app-footer"].map((selector) => {
                        const box = document
                            .querySelector(selector)!
                            .getBoundingClientRect();

                        return {
                            top: box.top,
                            bottom: box.bottom,
                            height: box.height,
                        };
                    }),
                );
            const before = await chrome();

            //when
            await page.locator(".player-deck").scrollIntoViewIfNeeded();
            await page.screenshot({
                path: join(
                    screenshotDirectory,
                    "stable-workspace-mobile-player.png",
                ),
            });
            await page.locator("main").evaluate((element) => {
                element.scrollTop = element.scrollHeight;
            });
            await page.screenshot({
                path: join(
                    screenshotDirectory,
                    "stable-workspace-mobile-import.png",
                ),
            });

            //then
            expect(await chrome()).toEqual(before);
            expect(before[0]!.top).toBe(0);
            expect(before[1]!.bottom).toBe(844);
            expect(
                await page.evaluate(() => ({
                    outerScroll: scrollY,
                    width: document.documentElement.scrollWidth,
                    mainScroll: document.querySelector("main")!.scrollTop,
                })),
            ).toMatchObject({ outerScroll: 0, width: 390 });
            expect(
                await page
                    .locator("main")
                    .evaluate((element) => element.scrollTop),
            ).toBeGreaterThan(0);
        }, 25000);

        it("should_keep_tooltips_inside_viewport_when_visual_and_player_controls_touch_each_corner", async () => {
            //given
            const page = await openVisual();

            await page.setViewportSize({ width: 390, height: 844 });
            const starts = auth!.playback.controls.starts;
            const corners = [
                { top: "0", left: "0" },
                { top: "0", right: "0" },
                { bottom: "0", left: "0" },
                { bottom: "0", right: "0" },
            ];

            //when & then
            for (const name of [
                "Цвет визуализации",
                "Пауза",
                "Обновить доступ",
            ]) {
                const button = page.getByRole("button", { name, exact: true });

                for (const corner of corners) {
                    await button.evaluate((element, edge) => {
                        element.style.cssText =
                            "position: fixed; z-index: 100; transform: none";
                        Object.assign(element.style, edge);
                    }, corner);
                    await button.hover();
                    const tip = page.getByRole("tooltip", {
                        name,
                        exact: true,
                    });

                    await tip.waitFor();
                    const bounds = await tip.boundingBox();

                    expect(bounds!.x).toBeGreaterThanOrEqual(8);
                    expect(bounds!.y).toBeGreaterThanOrEqual(8);
                    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(382);
                    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(836);
                    expect(
                        await tip.evaluate((element) => ({
                            host: element.parentElement?.tagName,
                            pointer: getComputedStyle(element).pointerEvents,
                        })),
                    ).toEqual({ host: "BODY", pointer: "none" });
                    await button.focus();
                    await tip.waitFor();
                    await button.press("Escape");
                    await tip.waitFor({ state: "hidden" });
                    await page.mouse.move(195, 422);
                    await button.evaluate((element) => element.blur());
                }

                await button.evaluate((element) =>
                    element.removeAttribute("style"),
                );
            }

            expect(auth!.playback.controls.starts).toBe(starts);
            const draws = await visualDrawCount(page);

            await waitForDraws(page, draws + 3);
        }, 30000);

        it("should_leave_the_blank_space_next_to_palette_controls_inactive", async () => {
            //given
            const page = await openVisual();
            const panel = page.locator(".visualization-settings");
            const automatic = page.getByLabel("Плавная смена цвета", {
                exact: true,
            });

            await page
                .getByRole("button", { name: "Цвет визуализации", exact: true })
                .click();
            const before = await automatic.isChecked();
            const bounds = (await panel.boundingBox())!;

            //when
            for (const selector of [
                ".visualization-color",
                ".visualization-auto",
            ]) {
                const label = panel.locator(selector);
                const box = (await label.boundingBox())!;
                const x = bounds.x + bounds.width - 22;
                const y = box.y + box.height / 2;

                expect(box.x + box.width).toBeLessThan(x);
                expect(
                    await label.evaluate(
                        (node) => getComputedStyle(node).cursor,
                    ),
                ).toBe("pointer");
                expect(
                    await page.evaluate(
                        ({ x, y }) =>
                            document
                                .elementFromPoint(x, y)
                                ?.closest("label, input") === null,
                        { x, y },
                    ),
                ).toBe(true);
                await page.mouse.click(x, y);
            }

            //then
            expect(await panel.isVisible()).toBe(true);
            expect(await automatic.isChecked()).toBe(before);
            await panel.locator(".visualization-auto").click();
            expect(await automatic.isChecked()).toBe(!before);
            await automatic.setChecked(before);
        }, 25000);

        it("should_mark_the_open_palette_and_return_focus_only_on_escape", async () => {
            //given
            const page = await openVisual();
            const trigger = page.getByRole("button", {
                name: "Цвет визуализации",
                exact: true,
            });
            const automatic = page.getByLabel("Плавная смена цвета", {
                exact: true,
            });
            const field = page.locator(".playlist-preview input[type=url]");

            //when
            await trigger.click();
            await automatic.focus();

            //then
            expect(await trigger.getAttribute("aria-expanded")).toBe("true");
            expect(
                await trigger.evaluate(
                    (node) => getComputedStyle(node).boxShadow,
                ),
            ).not.toBe("none");
            await page.keyboard.press("Escape");
            await automatic.waitFor({ state: "hidden" });
            expect(
                await trigger.evaluate(
                    (node) => node === document.activeElement,
                ),
            ).toBe(true);
            await trigger.click();
            await field.click();
            await automatic.waitFor({ state: "hidden" });
            expect(
                await field.evaluate((node) => node === document.activeElement),
            ).toBe(true);
            await trigger.click();
            await page.locator(".visualization-stage").click({
                position: { x: 10, y: 12 },
            });
            await automatic.waitFor({ state: "hidden" });
            expect(await trigger.getAttribute("aria-expanded")).toBe("false");
        }, 25000);

        it("should_remeasure_and_dismiss_tooltip_when_focus_hover_scroll_and_resize_change", async () => {
            //given
            const page = await openVisual();
            const button = page.getByRole("button", {
                name: "Цвет визуализации",
                exact: true,
            });
            const tip = page.getByRole("tooltip", {
                name: "Цвет визуализации",
                exact: true,
            });
            const before = await geometry(page);

            //when
            await button.focus();
            await tip.waitFor();
            await button.hover();
            await tip.waitFor();

            //then
            expect(await geometry(page)).toEqual(before);
            await page.setViewportSize({ width: 390, height: 844 });
            await tip.waitFor({ state: "hidden", timeout: 3000 });
            await page.mouse.move(0, 0);
            await button.hover();
            await tip.waitFor({ timeout: 3000 });
            await mkdir(screenshotDirectory, { recursive: true });
            await page.screenshot({
                path: join(
                    screenshotDirectory,
                    "bounded-visualization-tooltip.png",
                ),
            });
            const scroll = await page.locator("main").evaluate((element) => {
                const before = element.scrollTop;

                element.scrollTop = before > 0 ? 0 : 100;

                return { before, after: element.scrollTop };
            });

            expect(scroll.after).not.toBe(scroll.before);
            await tip.waitFor({ state: "hidden", timeout: 3000 });
            expect(
                await page
                    .getByRole("button", { name: "Пауза", exact: true })
                    .isEnabled(),
            ).toBe(true);
        }, 25000);

        it.each([200, 404])(
            "should_hold_room_geometry_and_access_when_guild_icon_response_is_%i",
            async (status) => {
                //given
                auth!.reset();
                const iconUrl = `https://cdn.discordapp.com/icons/${sessionRequest.guildId}/${"b".repeat(32)}.png?size=64`;

                auth!.controls.guildIconUrl = iconUrl;
                const isolated = await browser.newContext({
                    locale: "ru-RU",
                    viewport: { width: 1440, height: 900 },
                });
                const image = deferred<void>();
                const requests: string[] = [];

                onTestFinished(async () => {
                    image.resolve();
                    await isolated.close();
                });
                await isolated.route("**/*", async (route) => {
                    const url = route.request().url();

                    if (url === iconUrl) {
                        requests.push(url);
                        await image.promise;
                        await route.fulfill({
                            status,
                            contentType:
                                status === 200 ? "image/svg+xml" : "text/plain",
                            body:
                                status === 200
                                    ? '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28"><rect width="28" height="28" rx="6" fill="#7ac486"/></svg>'
                                    : "Not found",
                        });
                    } else if (new URL(url).hostname === "127.0.0.1") {
                        await route.continue();
                    } else {
                        await route.abort();

                        throw new Error(
                            "Unexpected external guild image test request",
                        );
                    }
                });
                const page = await isolated.newPage();

                await page.goto(origin);
                await page
                    .getByRole("link", { name: "Войти через Discord" })
                    .click();
                const guild = page.getByRole("button", {
                    name: "Сервер: Test guild",
                    exact: true,
                });

                await guild.waitFor();
                const before = await guild.boundingBox();

                //when
                await vi.waitFor(() => expect(requests).toEqual([iconUrl]));
                image.resolve();

                if (status === 200) {
                    await vi.waitFor(async () =>
                        expect(
                            await guild
                                .locator("img")
                                .evaluate(
                                    (element) =>
                                        (element as HTMLImageElement)
                                            .naturalWidth,
                                ),
                        ).toBeGreaterThan(0),
                    );
                } else {
                    await vi.waitFor(async () =>
                        expect(await guild.locator("img").count()).toBe(0),
                    );
                    expect(await guild.locator(".guild-icon").innerText()).toBe(
                        "TE",
                    );
                }

                //then
                expect(await guild.boundingBox()).toEqual(before);
                await selectGuild(page, sessionRequest.guildId);
                await selectChannel(page, sessionRequest.voiceChannelId);
                expect(
                    await page
                        .getByRole("button", {
                            name: "Добавить музыку",
                            exact: true,
                        })
                        .isEnabled(),
                ).toBe(true);
                await mkdir(screenshotDirectory, { recursive: true });
                await page.screenshot({
                    path: join(screenshotDirectory, `guild-icon-${status}.png`),
                });
            },
            25000,
        );

        it("should_show_noninteractive_tooltip_on_keyboard_focus_without_changing_playback", async () => {
            //given
            const page = await openVisual();
            const before = await geometry(page);
            const button = page.getByRole("button", {
                name: "Обновить доступ",
                exact: true,
            });

            //when
            await button.focus();
            const tooltip = page.getByRole("tooltip", {
                name: "Обновить доступ",
                exact: true,
            });

            await tooltip.waitFor();

            //then
            expect(
                await tooltip.evaluate(
                    (element) => getComputedStyle(element).pointerEvents,
                ),
            ).toBe("none");
            const box = await tooltip.boundingBox();

            expect(box!.x).toBeGreaterThanOrEqual(0);
            expect(box!.y).toBeGreaterThanOrEqual(0);
            expect(box!.x + box!.width).toBeLessThanOrEqual(1440);
            expect(await geometry(page)).toEqual(before);
            await button.press("Escape");
            await tooltip.waitFor({ state: "hidden" });
            expect(
                await page
                    .getByRole("button", { name: "Пауза", exact: true })
                    .isEnabled(),
            ).toBe(true);
        }, 25000);

        it.each([200, 404])(
            "should_hold_profile_geometry_when_avatar_response_is_%i",
            async (status) => {
                //given
                auth!.reset();
                const avatarUrl = `https://cdn.discordapp.com/avatars/${sessionRequest.actorId}/${"a".repeat(32)}.png?size=64`;

                auth!.controls.avatarUrl = avatarUrl;
                const isolated = await browser.newContext({
                    locale: "ru-RU",
                    viewport: { width: 1440, height: 900 },
                });
                const image = deferred<void>();
                const requests: string[] = [];

                onTestFinished(async () => {
                    image.resolve();
                    await isolated.close();
                });
                await isolated.route("**/*", async (route) => {
                    const url = route.request().url();

                    if (url === avatarUrl) {
                        requests.push(url);
                        await image.promise;
                        await route.fulfill({
                            status,
                            contentType:
                                status === 200 ? "image/svg+xml" : "text/plain",
                            body:
                                status === 404
                                    ? "Not found"
                                    : '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="24" fill="green"/></svg>',
                        });
                    } else if (new URL(url).hostname === "127.0.0.1") {
                        await route.continue();
                    } else {
                        await route.abort();

                        throw new Error(
                            "Unexpected external avatar test request",
                        );
                    }
                });
                const page = await isolated.newPage();

                await page.goto(origin);
                await page
                    .getByRole("link", { name: "Войти через Discord" })
                    .click();
                await page
                    .getByText("Test listener", { exact: true })
                    .waitFor();
                const before = await page
                    .locator(".account-profile")
                    .boundingBox();
                const faces = page.locator(".voice-faces");

                await faces.locator("img").waitFor();
                const beforeFaces = await faces.boundingBox();

                //when
                await vi.waitFor(() => expect(requests).toEqual([avatarUrl]));
                image.resolve();

                if (status === 200) {
                    for (const area of [
                        page.locator(".account-profile"),
                        faces,
                    ]) {
                        await vi.waitFor(async () =>
                            expect(
                                await area
                                    .locator(".account-avatar img")
                                    .evaluate(
                                        (element) =>
                                            (element as HTMLImageElement)
                                                .naturalWidth,
                                    ),
                            ).toBeGreaterThan(0),
                        );
                    }
                } else {
                    await vi.waitFor(async () =>
                        expect(
                            await page.locator(".account-avatar img").count(),
                        ).toBe(0),
                    );
                }

                //then
                expect(await faces.boundingBox()).toEqual(beforeFaces);
                expect(
                    await page.locator(".account-profile").boundingBox(),
                ).toEqual(before);
                expect(
                    await page
                        .getByText("Test listener", { exact: true })
                        .isVisible(),
                ).toBe(true);
            },
            20000,
        );
    });

    async function confirmedVisualSession() {
        const page = await openVisual();

        await vi.waitFor(
            async () =>
                expect(
                    await page
                        .getByRole("button", { name: "Пауза", exact: true })
                        .isEnabled(),
                ).toBe(true),
            { timeout: 5_000 },
        );
        const source = await page.waitForFunction(() => {
            const sources = [...window.visualTest.sources];

            return sources.length === 1 &&
                sources[0]?.readyState === EventSource.OPEN
                ? sources[0]
                : null;
        });

        onTestFinished(async () => {
            await source.dispose();
        });

        return { page, source };
    }
    describe("audio visualization", () => {
        it("should_render_textured_audio_response_and_hold_identical_pixels_when_time_is_frozen", async () => {
            //given
            const page = await context.newPage();

            onTestFinished(async () => {
                await page.close();
            });
            await page.setContent('<canvas width="440" height="275"></canvas>');
            await page.addScriptTag({
                type: "module",
                content: await browserRendererProbe(),
            });
            //when
            const result = await page.evaluate(() => {
                const canvas = document.querySelector("canvas")!;
                const renderer = window.tunnelNativeTest(canvas);
                const gl = canvas.getContext("webgl2")!;
                const frame = {
                    sequence: 100,
                    positionMs: 10000,
                    playbackPositionMs: 10040,
                    rms: 180,
                    peak: 240,
                    bands: [
                        180, 168, 172, 144, 137, 131, 110, 122, 94, 90, 70, 60,
                        52, 40, 28, 20,
                    ],
                };
                const take = (
                    input: typeof frame,
                    seconds: number,
                    color: string,
                ) => {
                    renderer.draw(input, seconds, color, false);
                    const pixels = new Uint8Array(
                        canvas.width * canvas.height * 4,
                    );

                    gl.readPixels(
                        0,
                        0,
                        canvas.width,
                        canvas.height,
                        gl.RGBA,
                        gl.UNSIGNED_BYTE,
                        pixels,
                    );

                    return pixels;
                };
                const difference = (a: Uint8Array, b: Uint8Array) => {
                    let changed = 0;

                    for (let index = 0; index < a.length; index += 4) {
                        if (
                            Math.abs(a[index]! - b[index]!) +
                                Math.abs(a[index + 1]! - b[index + 1]!) +
                                Math.abs(a[index + 2]! - b[index + 2]!) >
                            6
                        ) {
                            changed++;
                        }
                    }

                    return changed / (a.length / 4);
                };

                try {
                    const quiet = take(
                        {
                            ...frame,
                            rms: 0,
                            peak: 0,
                            bands: Array<number>(16).fill(0),
                        },
                        12,
                        "#9fe7a2",
                    );
                    const active = take(frame, 12, "#9fe7a2");
                    const moved = take(frame, 12.15, "#9fe7a2");
                    const held = take(frame, 12.15, "#9fe7a2");
                    const blue = take(frame, 12.15, "#77aaff");
                    let minimum = 255,
                        maximum = 0;

                    for (let index = 0; index < active.length; index += 4) {
                        const luma =
                            (active[index]! +
                                active[index + 1]! +
                                active[index + 2]!) /
                            3;

                        minimum = Math.min(minimum, luma);
                        maximum = Math.max(maximum, luma);
                    }

                    return {
                        range: maximum - minimum,
                        audio: difference(quiet, active),
                        motion: difference(active, moved),
                        held: moved.reduce(
                            (count, value, index) =>
                                count + Number(value !== held[index]),
                            0,
                        ),
                        color: difference(held, blue),
                        glError: gl.getError(),
                    };
                } finally {
                    renderer.dispose();
                }
            });

            //then
            expect(result.glError).toBe(0);
            expect(result.range).toBeGreaterThan(40);
            expect(result.audio).toBeGreaterThan(0.05);
            expect(result.motion).toBeGreaterThan(0.05);
            expect(result.held).toBe(0);
            expect(result.color).toBeGreaterThan(0.05);
        }, 25000);
        it("should_recreate_canvas_when_development_strict_effects_remount", async () => {
            //given
            const fixture = await createWebFixture();
            const previousAuth = auth;
            let dev: Awaited<ReturnType<typeof startWebFixture>> | undefined;
            let temporaryAuth:
                Awaited<ReturnType<typeof createBrowserOAuth>> | undefined;
            let page: import("playwright").Page | undefined;

            try {
                dev = await startWebFixture(
                    fixture,
                    {
                        ...isolatedEnvironment(
                            `http://127.0.0.1:${backendPort}`,
                        ),
                        NODE_ENV: "development",
                    },
                    "dev",
                );
                temporaryAuth = await createBrowserOAuth(dev.origin);
                auth = temporaryAuth;
                //when
                page = await openVisual({}, sessionTrack, dev.origin);
                await waitForDraws(page, 12);
                //then
                expect(
                    await page
                        .locator(".visualization-stage")
                        .getAttribute("data-visual-view"),
                ).toBe("tunnel");
                expect(await visualPending(page)).toBeLessThanOrEqual(1);
                expect(
                    await page.evaluate(() => window.visualTest.sources.size),
                ).toBe(1);
            } finally {
                await page?.close();
                await temporaryAuth?.close();
                auth = previousAuth;
                await stopNode(dev?.child, true);
                await removeWebFixture(fixture);
            }
        }, 60000);
        it("should_keep_drawing_without_snapshot_reads_when_queue_remove_is_confirmed_on_live_stream", async () => {
            //given
            const { page, source } = await confirmedVisualSession();

            await addItems(page, 2);
            const before = auth!.playback.sessions.read(
                sessionRequest.guildId,
            )!;
            let reads = 0;
            let release!: () => void;
            const blocked = new Promise<void>((resolve) => {
                release = resolve;
            });

            onTestFinished(release);
            await page.route(
                `**/api/guilds/${sessionRequest.guildId}/playback`,
                async (route) => {
                    reads++;
                    await blocked;
                    await route.continue();
                },
            );
            const draws = await visualDrawCount(page);

            //when
            await page
                .getByRole("button", { name: /^Удалить трек/ })
                .first()
                .click();
            await page
                .getByText("Команда очереди принята.", { exact: true })
                .waitFor();
            //then
            expect(reads).toBe(0);
            await waitForDraws(page, draws + 6);
            expect(
                await source.evaluate(
                    (source) =>
                        source?.readyState === EventSource.OPEN &&
                        window.visualTest.sources.has(source),
                ),
            ).toBe(true);
            expect(
                await page
                    .locator('[aria-label="Следующие треки"] > li')
                    .count(),
            ).toBe(1);
            expect(
                await page
                    .getByRole("button", { name: /^Удалить трек/ })
                    .first()
                    .isEnabled(),
            ).toBe(true);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)
                    ?.currentItemId,
            ).toBe(before.currentItemId);
            expect(auth!.playback.controls.starts).toBe(1);
        }, 25000);
        it("should_keep_drawing_and_serialize_commands_when_snapshot_arrives_before_queue_receipt", async () => {
            //given
            const { page, source } = await confirmedVisualSession();

            await addItems(page, 2);
            let release!: () => void;
            const blocked = new Promise<void>((resolve) => {
                release = resolve;
            });

            onTestFinished(release);
            let commands = 0;
            let reads = 0;

            page.on("request", (request) => {
                if (
                    request
                        .url()
                        .endsWith(`/guilds/${sessionRequest.guildId}/playback`)
                ) {
                    reads++;
                }
            });
            await page.route("**/playback/*/queue/items/*", async (route) => {
                commands++;
                const response = await route.fetch();

                await blocked;
                await route.fulfill({ response });
            });
            //when
            await page
                .getByRole("button", { name: /^Удалить трек/ })
                .first()
                .click();
            await page
                .locator('[aria-label="Следующие треки"] > li')
                .first()
                .waitFor();
            const draws = await visualDrawCount(page);

            await waitForDraws(page, draws + 6);
            //then
            expect(
                await page
                    .getByRole("button", { name: /^Удалить трек/ })
                    .first()
                    .isDisabled(),
            ).toBe(true);
            expect(await source.evaluate((source) => source?.readyState)).toBe(
                1,
            );
            release();
            await page
                .getByText("Команда очереди принята.", { exact: true })
                .waitFor();
            expect(
                await source.evaluate((source) =>
                    window.visualTest.sources.has(source!),
                ),
            ).toBe(true);
            expect(reads).toBe(0);
            expect(commands).toBe(1);
        }, 25000);
        it("should_wait_for_matching_live_snapshot_when_queue_receipt_arrives_first", async () => {
            //given
            const { page, source } = await confirmedVisualSession();

            await addItems(page, 2);

            await page.evaluate(() => {
                window.visualTest.holdPlayback = true;
            });
            let reads = 0;

            page.on("request", (request) => {
                if (
                    request
                        .url()
                        .endsWith(`/guilds/${sessionRequest.guildId}/playback`)
                ) {
                    reads++;
                }
            });
            //when
            await page
                .getByRole("button", { name: /^Удалить трек/ })
                .first()
                .click();
            await page
                .getByText("Ожидаем обновление очереди…", { exact: true })
                .waitFor();
            await page.waitForFunction(
                () => window.visualTest.heldPlayback.length > 0,
            );
            //then
            expect(
                await page
                    .getByRole("button", { name: /^Удалить трек/ })
                    .first()
                    .isDisabled(),
            ).toBe(true);
            expect(
                await page
                    .locator('[aria-label="Следующие треки"] > li')
                    .count(),
            ).toBe(2);
            expect(await source.evaluate((source) => source?.readyState)).toBe(
                1,
            );
            await releasePlayback(page);
            await page
                .getByText("Команда очереди принята.", { exact: true })
                .waitFor();
            expect(
                await page
                    .locator('[aria-label="Следующие треки"] > li')
                    .count(),
            ).toBe(1);
            expect(
                await source.evaluate((source) =>
                    window.visualTest.sources.has(source!),
                ),
            ).toBe(true);
            expect(reads).toBe(0);
        }, 25000);
        it("should_resynchronize_once_without_repeating_queue_command_when_snapshot_confirmation_expires", async () => {
            //given
            const { page, source } = await confirmedVisualSession();

            await addItems(page, 2);

            await page.evaluate(() => {
                window.visualTest.holdPlayback = true;
            });
            let commands = 0;
            let reads = 0;

            page.on("request", (request) => {
                if (
                    request.method() === "DELETE" &&
                    request.url().includes("/queue/items/")
                ) {
                    commands++;
                }
            });
            await page.route(
                `**/api/guilds/${sessionRequest.guildId}/playback`,
                async (route) => {
                    reads++;
                    await page.evaluate(() => {
                        window.visualTest.holdPlayback = false;
                    });
                    await route.continue();
                },
            );
            //when
            await page
                .getByRole("button", { name: /^Удалить трек/ })
                .first()
                .click();
            await page
                .getByText("Ожидаем обновление очереди…", { exact: true })
                .waitFor();
            await page
                .locator('[aria-label="Следующие треки"] > li')
                .first()
                .waitFor();
            await vi.waitFor(
                async () =>
                    expect(
                        await page
                            .getByRole("button", { name: /^Удалить трек/ })
                            .first()
                            .isEnabled(),
                    ).toBe(true),
                { timeout: 15_000 },
            );
            //then
            expect(reads).toBe(1);
            expect(commands).toBe(1);
            expect(await source.evaluate((source) => source?.readyState)).toBe(
                2,
            );
            expect(
                await page.evaluate(() => window.visualTest.sources.size),
            ).toBe(1);
            expect(auth!.playback.controls.starts).toBe(1);
        }, 25000);
        it("should_recover_pending_confirmation_without_repeating_command_when_live_source_fails", async () => {
            //given
            const { page, source } = await confirmedVisualSession();

            await addItems(page, 2);

            await page.evaluate(() => {
                window.visualTest.holdPlayback = true;
            });
            let commands = 0;
            let reads = 0;

            page.on("request", (request) => {
                if (
                    request.method() === "DELETE" &&
                    request.url().includes("/queue/items/")
                ) {
                    commands++;
                }

                if (
                    request
                        .url()
                        .endsWith(`/guilds/${sessionRequest.guildId}/playback`)
                ) {
                    reads++;
                }
            });
            //when
            await page
                .getByRole("button", { name: /^Удалить трек/ })
                .first()
                .click();
            await page
                .getByText("Ожидаем обновление очереди…", { exact: true })
                .waitFor();
            await page.evaluate(() => {
                window.visualTest.holdPlayback = false;
            });
            await source.evaluate((source) =>
                source!.dispatchEvent(new Event("error")),
            );
            await page
                .locator('[aria-label="Следующие треки"] > li')
                .first()
                .waitFor();
            await page.locator('[data-visual-status="ready"]').waitFor();
            //then
            expect(reads).toBe(1);
            expect(commands).toBe(1);
            expect(await source.evaluate((source) => source?.readyState)).toBe(
                2,
            );
            expect(
                await page.evaluate(() => window.visualTest.sources.size),
            ).toBe(1);
        }, 25000);
        it("should_cancel_pending_queue_confirmation_without_snapshot_reads_when_signing_out", async () => {
            //given
            const { page } = await confirmedVisualSession();

            await addItems(page, 2);

            await page.evaluate(() => {
                window.visualTest.holdPlayback = true;
            });
            let reads = 0;

            page.on("request", (request) => {
                if (
                    request
                        .url()
                        .endsWith(`/guilds/${sessionRequest.guildId}/playback`)
                ) {
                    reads++;
                }
            });
            //when
            await page
                .getByRole("button", { name: /^Удалить трек/ })
                .first()
                .click();
            await page
                .getByText("Ожидаем обновление очереди…", { exact: true })
                .waitFor();
            await page
                .getByRole("button", { name: "Выйти", exact: true })
                .click();
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .waitFor();
            //then
            expect(
                await page.evaluate(() => window.visualTest.sources.size),
            ).toBe(0);
            expect(reads).toBe(0);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)?.state,
            ).toBe("playing");
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)?.upcoming,
            ).toHaveLength(1);
            expect(auth!.playback.controls.starts).toBe(1);
        }, 25000);
        it.each(["next", "previous"] as const)(
            "should_show_playing_and_resume_visuals_when_manual_%s_is_clicked_on_pause",
            async (action) => {
                //given
                const { page } = await confirmedVisualSession();

                await addItems(page, 1);

                if (action === "previous") {
                    await page
                        .getByRole("button", {
                            name: "Следующий трек",
                            exact: true,
                        })
                        .click();
                    await vi.waitFor(() =>
                        expect(auth!.playback.controls.starts).toBe(2),
                    );
                    await page
                        .getByText("Команда очереди принята.", { exact: true })
                        .waitFor();
                }

                await page
                    .getByRole("button", { name: "Пауза", exact: true })
                    .click();
                await page.locator('[data-visual-status="paused"]').waitFor();
                await vi.waitFor(async () =>
                    expect(
                        await page
                            .getByRole("button", {
                                name: "Продолжить",
                                exact: true,
                            })
                            .isEnabled(),
                    ).toBe(true),
                );
                const before = auth!.playback.sessions.read(
                    sessionRequest.guildId,
                )!;
                const starts = auth!.playback.controls.starts;
                const source = await page.waitForFunction(() => {
                    const sources = [...window.visualTest.sources];

                    return sources.length === 1 &&
                        sources[0]?.readyState === EventSource.OPEN
                        ? sources[0]
                        : null;
                });

                onTestFinished(async () => {
                    await source.dispose();
                });
                let resumes = 0,
                    reads = 0;

                page.on("request", (request) => {
                    if (request.url().endsWith("/resume")) {
                        resumes++;
                    }

                    if (
                        request
                            .url()
                            .endsWith(
                                `/guilds/${sessionRequest.guildId}/playback`,
                            )
                    ) {
                        reads++;
                    }
                });
                const draws = await visualDrawCount(page);

                //when
                await page
                    .getByRole("button", {
                        name:
                            action === "next"
                                ? "Следующий трек"
                                : "Предыдущий трек",
                        exact: true,
                    })
                    .click();
                await page
                    .getByText("Команда очереди принята.", { exact: true })
                    .waitFor();
                await page
                    .getByText("Трек воспроизводится", { exact: true })
                    .waitFor();
                await page.locator('[data-visual-status="ready"]').waitFor();
                await waitForDraws(page, draws + 6);
                //then
                expect(
                    auth!.playback.sessions.read(sessionRequest.guildId),
                ).toMatchObject({
                    state: "playing",
                    pauseRequested: false,
                });
                expect(
                    auth!.playback.sessions.read(sessionRequest.guildId)
                        ?.currentItemId,
                ).not.toBe(before.currentItemId);
                expect(auth!.playback.controls.starts).toBe(starts + 1);
                expect(
                    await page
                        .getByRole("button", { name: "Пауза", exact: true })
                        .isEnabled(),
                ).toBe(true);
                expect(
                    await source.evaluate(
                        (source) =>
                            source?.readyState === EventSource.OPEN &&
                            window.visualTest.sources.has(source),
                    ),
                ).toBe(true);
                expect(resumes).toBe(0);
                expect(reads).toBe(0);
            },
            25000,
        );
        it("should_keep_the_empty_queue_stable_until_the_replacement_stream_confirms_playback", async () => {
            //given
            const { page, source } = await confirmedVisualSession();
            const mascot = await page.waitForSelector(
                ".queue-empty .music-mascot",
            );
            const header = page.locator(".topbar");
            const before = await header.boundingBox();
            const gate = deferred<void>();
            const requested = deferred<void>();
            const banner = page.locator(".reconnect-badge");

            onTestFinished(() => gate.resolve(undefined));
            await page.route(
                "**/playback/events*",
                async (route) => {
                    requested.resolve(undefined);
                    await gate.promise;
                    await route.continue();
                },
                { times: 1 },
            );
            //when
            await source.evaluate((events) =>
                events?.dispatchEvent(new Event("error")),
            );
            await page.getByText(/^Связь потеряна\. Состояние/).waitFor();
            await requested.promise;

            //then
            try {
                expect(await header.boundingBox()).toEqual(before);
                expect(await header.getAttribute("data-interrupted")).toBe(
                    "true",
                );
                expect(await banner.textContent()).toBe(
                    "Восстанавливаем связь…",
                );
                expect(await mascot.evaluate((node) => node.isConnected)).toBe(
                    true,
                );
                expect(await mascot.getAttribute("data-mood")).toBe("quiet");
                expect(
                    await page
                        .locator(".playback-actions button:enabled")
                        .count(),
                ).toBe(0);
                await page
                    .getByRole("button", { name: "English", exact: true })
                    .click();
                await page
                    .getByText("Player disconnected", { exact: true })
                    .waitFor();
                expect(await banner.textContent()).toBe("Reconnecting…");
            } finally {
                gate.resolve(undefined);
            }

            await banner.waitFor({ state: "detached" });
            await page.waitForSelector('.queue-empty [data-mood="listening"]');
            expect(await mascot.evaluate((node) => node.isConnected)).toBe(
                true,
            );
            expect(auth!.playback.controls.starts).toBe(1);
            await page
                .getByRole("button", { name: "Русский", exact: true })
                .click();
        }, 20_000);
        it("should_keep_current_visuals_when_late_events_arrive_after_next_and_real_reconnect", async () => {
            //given
            const { page, source: previous } = await confirmedVisualSession();

            await addItems(page, 1);
            const before = auth!.playback.sessions.read(
                sessionRequest.guildId,
            )!;
            let releaseRead!: () => void;
            const blockedRead = new Promise<void>((resolve) => {
                releaseRead = resolve;
            });

            onTestFinished(releaseRead);
            await page.route(
                `**/api/guilds/${sessionRequest.guildId}/playback`,
                async (route) => {
                    await blockedRead;
                    await route.continue();
                },
            );
            //when
            await page
                .getByRole("button", { name: "Следующий трек", exact: true })
                .click();
            await page
                .getByText("Команда очереди принята.", { exact: true })
                .waitFor();
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)
                    ?.currentItemId,
            ).not.toBe(before.currentItemId);
            await previous.evaluate((source) =>
                source!.dispatchEvent(new Event("error")),
            );
            await page.waitForFunction(
                () => window.visualTest.sources.size === 0,
            );
            releaseRead();
            await page.waitForFunction((previous) => {
                const sources = [...window.visualTest.sources];

                return (
                    previous?.readyState === EventSource.CLOSED &&
                    sources.length === 1 &&
                    sources[0] !== previous &&
                    sources[0]?.readyState === EventSource.OPEN
                );
            }, previous);
            await page.locator('[data-visual-status="ready"]').waitFor();
            await previous.evaluate(async (source) => {
                if (!source) {
                    throw new Error("Expected the previous open EventSource.");
                }

                window.visualTest.dropVisual = true;
                source.dispatchEvent(
                    new MessageEvent("visualization", {
                        data: "late malformed old event",
                    }),
                );
                await new Promise<void>((resolve) =>
                    requestAnimationFrame(() => resolve()),
                );
            });
            //then
            expect(
                await page
                    .locator(".visualization-stage")
                    .getAttribute("data-visual-status"),
            ).toBe("ready");
            expect(
                await page.evaluate(() => window.visualTest.sources.size),
            ).toBe(1);
            expect(auth!.playback.controls.starts).toBe(2);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)?.state,
            ).toBe("playing");
        }, 25000);
        it("should_render_native_tunnel_with_bounded_pixels_and_frame_rate_when_current_features_arrive", async () => {
            //given
            const page = await openVisual();

            //when
            await waitForDraws(page, 20);
            //then
            expect(
                await page
                    .locator(".visualization-stage")
                    .getAttribute("data-visual-view"),
            ).toBe("tunnel");
            const draws = await page.evaluate(() =>
                window.visualTest.draws.filter(
                    (draw) => draw.mode === "tunnel",
                ),
            );

            expect(draws.length).toBeGreaterThan(8);

            for (const draw of draws) {
                expect(draw.width).toBeLessThanOrEqual(1280);
                expect(draw.height).toBeLessThanOrEqual(720);
            }

            const steady = draws.slice(-8);
            const intervals = steady
                .slice(1)
                .map((draw, i) => draw.at - steady[i]!.at);

            expect(Math.min(...intervals)).toBeGreaterThanOrEqual(30);
            expect(await visualPending(page)).toBeLessThanOrEqual(1);
            expect(
                (await page
                    .getByRole("button", { name: "Туннель", exact: true })
                    .locator("svg")
                    .boundingBox())!.width,
            ).toBeGreaterThanOrEqual(20);
            await mkdir(screenshotDirectory, { recursive: true });
            await page.locator(".playback-card").screenshot({
                path: join(screenshotDirectory, "visualization-tunnel.png"),
            });
        }, 25000);
        it("should_keep_audio_and_recover_visuals_when_server_analysis_is_unavailable", async () => {
            //given
            const page = await openVisual();

            //when
            auth!.controls.visualizationStatus = "unavailable";
            await page.locator('[data-visual-status="unavailable"]').waitFor();
            //then
            expect(await visualPending(page)).toBe(0);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)?.state,
            ).toBe("playing");
            expect(
                await page
                    .getByRole("button", { name: "Пауза", exact: true })
                    .isEnabled(),
            ).toBe(true);
            auth!.controls.visualizationStatus = "ready";
            await page.locator('[data-visual-status="ready"]').waitFor();
            expect(
                await page.evaluate(() => window.visualTest.sources.size),
            ).toBe(1);
        }, 25000);
        it.each([
            { width: 1440, view: "tunnel" },
            { width: 400, view: "tunnel" },
            { width: 320, view: "tunnel" },
            { width: 1440, view: "ordinary" },
            { width: 400, view: "ordinary" },
            { width: 320, view: "ordinary" },
        ] as const)(
            "should_record_render_budget_when_viewport_and_view_are_%j",
            async ({ width, view }) => {
                //given
                const page = await openVisual();

                await page
                    .getByRole("button", {
                        name: view === "tunnel" ? "Туннель" : "Обычный плеер",
                        exact: true,
                    })
                    .click();
                const client = await context.newCDPSession(page);

                onTestFinished(async () => {
                    await client.detach().catch(() => {});
                });
                await client.send("Emulation.setDeviceMetricsOverride", {
                    width,
                    height: 1000,
                    deviceScaleFactor: 3,
                    mobile: false,
                });
                await page.evaluate(() =>
                    window.dispatchEvent(new Event("resize")),
                );
                await client.send("Performance.enable");
                const before = (await client.send("Performance.getMetrics"))
                    .metrics;
                const started = await page.evaluate(() => performance.now());

                //when
                await page.waitForTimeout(900);
                const after = (await client.send("Performance.getMetrics"))
                    .metrics;
                const draws = await page.evaluate(
                    (started) =>
                        window.visualTest.draws.filter(
                            (draw) => draw.at >= started,
                        ),
                    started,
                );
                const intervals = draws
                    .slice(1)
                    .map((draw, i) => draw.at - draws[i]!.at);
                const delta = (name: string) =>
                    after.find((metric) => metric.name === name)!.value -
                    before.find((metric) => metric.name === name)!.value;
                const heap = after.find(
                    (metric) => metric.name === "JSHeapUsedSize",
                )!.value;

                //then
                expect(draws.length).toBeGreaterThan(1);
                expect(
                    draws.every(
                        (draw) => draw.width <= 1280 && draw.height <= 720,
                    ),
                ).toBe(true);
                expect(draws.at(-1)!.mode).toBe(view);
                expect(
                    await page.evaluate(
                        () =>
                            document.documentElement.scrollWidth <= innerWidth,
                    ),
                ).toBe(true);
                expect(heap).toBeGreaterThan(0);
                await mkdir(screenshotDirectory, { recursive: true });
                await writeFile(
                    join(
                        screenshotDirectory,
                        `visualization-performance-${view}-${width}.json`,
                    ),
                    JSON.stringify(
                        {
                            browser: browser.version(),
                            viewportWidth: width,
                            requestedDpr: 3,
                            renderer: view,
                            buffer: {
                                width: draws.at(-1)!.width,
                                height: draws.at(-1)!.height,
                            },
                            sampleSeconds: delta("Timestamp"),
                            frameCount: draws.length,
                            frameIntervalMs: {
                                minimum: Math.min(...intervals),
                                maximum: Math.max(...intervals),
                                mean:
                                    intervals.reduce((a, b) => a + b, 0) /
                                    intervals.length,
                            },
                            rendererTaskPercent:
                                (delta("TaskDuration") / delta("Timestamp")) *
                                100,
                            jsHeapUsedBytes: heap,
                            gpuLoadMeasured: false,
                        },
                        null,
                        2,
                    ),
                );
            },
            25000,
        );
        it("should_switch_views_and_persist_color_without_music_commands_or_extra_streams_when_preferences_change", async () => {
            //given
            const page = await openVisual();
            let requests = 0;

            page.on("request", (request) => {
                if (
                    request.method() === "POST" ||
                    request.url().endsWith("/playback/events")
                ) {
                    requests++;
                }
            });
            //when
            await page
                .getByRole("button", { name: "Обычный плеер", exact: true })
                .click();
            await page
                .getByRole("button", { name: "Цвет визуализации", exact: true })
                .focus();
            await page.keyboard.press("Enter");
            const color = page.getByLabel("Базовый цвет", { exact: true });

            await color.evaluate((input) => {
                Object.getOwnPropertyDescriptor(
                    HTMLInputElement.prototype,
                    "value",
                )!.set!.call(input, "#77aaff");
                input.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await page
                .getByLabel("Плавная смена цвета", { exact: true })
                .check();
            //then
            expect(await color.inputValue()).toBe("#77aaff");
            expect(requests).toBe(0);
            expect(
                await page.evaluate(() => window.visualTest.sources.size),
            ).toBe(1);
            expect(auth!.playback.controls.starts).toBe(1);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)?.state,
            ).toBe("playing");
            await page.reload();
            await selectGuild(page, sessionRequest.guildId);
            await selectChannel(page, sessionRequest.voiceChannelId);
            await page
                .getByRole("button", { name: "Обычный плеер", exact: true })
                .waitFor();
            await vi.waitFor(async () =>
                expect(
                    await page
                        .getByRole("button", {
                            name: "Обычный плеер",
                            exact: true,
                        })
                        .getAttribute("aria-pressed"),
                ).toBe("true"),
            );
            await page
                .getByRole("button", { name: "Цвет визуализации", exact: true })
                .click();
            expect(
                await page
                    .getByLabel("Базовый цвет", { exact: true })
                    .inputValue(),
            ).toBe("#77aaff");
            expect(
                await page
                    .getByLabel("Плавная смена цвета", { exact: true })
                    .isChecked(),
            ).toBe(true);
            await page.locator(".playback-card").screenshot({
                path: join(screenshotDirectory, "visualization-spectrum.png"),
            });
        }, 25000);
        it("should_freeze_graphics_and_resume_one_loop_when_playback_is_paused_and_resumed", async () => {
            //given
            const page = await openVisual();

            await waitForDraws(page);
            //when
            await page
                .getByRole("button", { name: "Пауза", exact: true })
                .click();
            await page.locator('[data-visual-status="paused"]').waitFor();
            await vi.waitFor(async () =>
                expect(
                    await page
                        .getByRole("button", {
                            name: "Продолжить",
                            exact: true,
                        })
                        .isEnabled(),
                ).toBe(true),
            );
            await vi.waitFor(async () =>
                expect(await visualPending(page)).toBe(0),
            );
            // The confirmed pause may publish one final feature after the command reopens SSE.
            await page.waitForTimeout(150);
            const before = await visualDrawCount(page);

            await page.waitForTimeout(350);
            //then
            expect(await visualDrawCount(page)).toBe(before);
            await page
                .getByRole("button", { name: "Продолжить", exact: true })
                .click();
            await page.locator('[data-visual-status="ready"]').waitFor();
            await vi.waitFor(async () =>
                expect(await visualDrawCount(page)).toBeGreaterThan(before),
            );
            expect(await visualPending(page)).toBeLessThanOrEqual(1);
        }, 25000);
        it("should_stop_continuous_drawing_when_reduced_motion_is_requested", async () => {
            //given
            const page = await openVisual({ reduced: true });

            await page.locator('[data-visual-status="reduced"]').waitFor();
            //when
            const before = await visualDrawCount(page);

            await page.waitForTimeout(350);
            //then
            expect(await visualDrawCount(page)).toBe(before);
            expect(await visualPending(page)).toBe(0);
            expect(
                await page
                    .getByRole("button", { name: "Пауза", exact: true })
                    .isEnabled(),
            ).toBe(true);
        }, 25000);
        it("should_resume_from_latest_features_without_backlog_when_visibility_returns", async () => {
            //given
            const page = await openVisual();

            await waitForDraws(page);
            //when
            await page.evaluate(() => {
                Object.defineProperty(document, "hidden", {
                    value: true,
                    configurable: true,
                });
                document.dispatchEvent(new Event("visibilitychange"));
            });
            const before = await visualDrawCount(page);

            await page.waitForTimeout(350);
            //then
            expect(await visualDrawCount(page)).toBe(before);
            expect(await visualPending(page)).toBe(0);
            await page.evaluate(() => {
                Reflect.deleteProperty(document, "hidden");
                document.dispatchEvent(new Event("visibilitychange"));
            });
            await vi.waitFor(async () =>
                expect(await visualDrawCount(page)).toBeGreaterThan(before),
            );
            expect(await visualPending(page)).toBeLessThanOrEqual(1);
        }, 25000);
        it("should_freeze_on_missing_features_and_recover_without_reconnecting_when_new_frames_return", async () => {
            //given
            const page = await openVisual();

            await waitForDraws(page);
            //when
            await page.evaluate(() => {
                window.visualTest.dropVisual = true;
            });
            await page.locator('[data-visual-status="stale"]').waitFor();
            //then
            expect(await visualPending(page)).toBe(0);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)?.state,
            ).toBe("playing");
            await page.evaluate(() => {
                window.visualTest.dropVisual = false;
            });
            await page.locator('[data-visual-status="ready"]').waitFor();
            expect(
                await page.evaluate(() => window.visualTest.sources.size),
            ).toBe(1);
        }, 25000);
        it("should_preserve_music_and_stream_when_a_visual_event_is_malformed", async () => {
            //given
            const page = await openVisual();

            //when
            await page.evaluate(() => {
                window.visualTest.dropVisual = true;
                [...window.visualTest.sources][0]!.dispatchEvent(
                    new MessageEvent("visualization", { data: "malformed" }),
                );
            });
            await page.locator('[data-visual-status="invalid"]').waitFor();
            //then
            expect(await visualPending(page)).toBe(0);
            expect(
                await page
                    .getByText("Трек воспроизводится", { exact: true })
                    .isVisible(),
            ).toBe(true);
            expect(
                await page.evaluate(() => window.visualTest.sources.size),
            ).toBe(1);
            await page.evaluate(() => {
                window.visualTest.dropVisual = false;
            });
            await page.locator('[data-visual-status="ready"]').waitFor();
        }, 25000);
        it("should_fall_back_to_new_2d_canvas_when_webgl_is_unavailable", async () => {
            //given & when
            const page = await openVisual({ noGl: true });

            //then
            expect(
                await page
                    .locator(".visualization-stage")
                    .getAttribute("data-visual-view"),
            ).toBe("ordinary");
            expect(
                await page
                    .getByText("Туннель недоступен. Включён обычный вид.", {
                        exact: true,
                    })
                    .isVisible(),
            ).toBe(true);
            expect(
                await page.evaluate(() =>
                    window.visualTest.draws.some(
                        (draw) => draw.mode === "ordinary",
                    ),
                ),
            ).toBe(true);
            expect(
                await page
                    .getByRole("button", { name: "Пауза", exact: true })
                    .isEnabled(),
            ).toBe(true);
        }, 25000);
        it("should_release_lost_context_and_keep_controls_when_native_webgl_context_is_lost", async () => {
            //given
            const page = await openVisual();
            const oldCanvas = await page
                .locator(".visualization-canvas")
                .elementHandle();
            //when
            const lost = await page
                .locator(".visualization-canvas")
                .evaluate((canvas) => {
                    const extension = (canvas as HTMLCanvasElement)
                        .getContext("webgl2")
                        ?.getExtension("WEBGL_lose_context");

                    extension?.loseContext();

                    return !!extension;
                });

            //then
            expect(lost).toBe(true);
            await page.locator('[data-visual-view="ordinary"]').waitFor();
            expect(
                await oldCanvas!.evaluate((canvas) => canvas.isConnected),
            ).toBe(false);
            expect(
                await page
                    .getByRole("button", { name: "Пауза", exact: true })
                    .isEnabled(),
            ).toBe(true);
        }, 25000);
        it("should_keep_static_artwork_and_music_controls_when_all_canvas_contexts_fail", async () => {
            //given
            const page = await openVisual({ noCanvas: true });

            //when & then
            await page.locator('[data-visual-view="static"]').waitFor();
            expect(
                await page
                    .getByText("Графика недоступна.", { exact: true })
                    .isVisible(),
            ).toBe(true);
            await page
                .getByRole("button", { name: "Пауза", exact: true })
                .click();
            await page
                .getByText("Воспроизведение на паузе", { exact: true })
                .waitFor();
            expect(auth!.playback.controls.pauses).toBe(1);
            expect(await visualPending(page)).toBe(0);
        }, 25000);
        it("should_keep_preferences_in_memory_when_local_storage_is_blocked", async () => {
            //given
            const page = await openVisual({ blockedStorage: true });

            //when
            await page
                .getByRole("button", { name: "Обычный плеер", exact: true })
                .click();
            await page
                .getByRole("button", { name: "Цвет визуализации", exact: true })
                .click();
            await page
                .getByLabel("Плавная смена цвета", { exact: true })
                .check();
            //then
            expect(
                await page
                    .getByRole("button", { name: "Обычный плеер", exact: true })
                    .getAttribute("aria-pressed"),
            ).toBe("true");
            expect(
                await page
                    .getByLabel("Плавная смена цвета", { exact: true })
                    .isChecked(),
            ).toBe(true);
            expect(
                await page
                    .getByRole("button", { name: "Пауза", exact: true })
                    .isEnabled(),
            ).toBe(true);
        }, 25000);
        it("should_bound_layout_and_canvas_with_long_metadata_when_screen_size_changes", async () => {
            //given
            const page = await openVisual(
                {},
                {
                    ...sessionTrack,
                    title: "T".repeat(256),
                    artist: "И".repeat(256),
                },
            );

            //when & then
            for (const width of [1440, 400, 320]) {
                await page.setViewportSize({ width, height: 1000 });
                expect(
                    await page.evaluate(
                        () =>
                            document.documentElement.scrollWidth <= innerWidth,
                    ),
                ).toBe(true);
                expect(await page.locator(".track-artist").textContent()).toBe(
                    "И".repeat(256),
                );
                await page
                    .getByRole("button", {
                        name: "Цвет визуализации",
                        exact: true,
                    })
                    .click();
                expect(
                    await page.evaluate(
                        () =>
                            document.documentElement.scrollWidth <= innerWidth,
                    ),
                ).toBe(true);
                await page
                    .getByRole("button", {
                        name: "Цвет визуализации",
                        exact: true,
                    })
                    .click();
            }

            await page.locator(".playback-card").screenshot({
                path: join(screenshotDirectory, "visualization-narrow.png"),
            });
        }, 25000);
        it("should_keep_one_loop_and_release_all_graphics_when_views_repeat_and_user_signs_out", async () => {
            //given
            const page = await openVisual();

            //when
            for (let i = 0; i < 3; i++) {
                await page
                    .getByRole("button", { name: "Обычный плеер", exact: true })
                    .click();
                await page
                    .getByRole("button", { name: "Туннель", exact: true })
                    .click();
            }

            await waitForDraws(page);
            //then
            expect(await visualPending(page)).toBeLessThanOrEqual(1);
            await page
                .getByRole("button", { name: "Выйти", exact: true })
                .click();
            await page
                .getByRole("link", { name: "Войти через Discord", exact: true })
                .waitFor();
            expect(await visualPending(page)).toBe(0);
            expect(
                await page.evaluate(() => window.visualTest.sources.size),
            ).toBe(0);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)?.state,
            ).toBe("playing");
        }, 25000);
        it("should_change_hue_smoothly_and_hold_it_when_auto_color_playback_is_paused", async () => {
            //given
            const page = await openVisual();

            await page
                .getByRole("button", { name: "Цвет визуализации", exact: true })
                .click();
            await page
                .getByLabel("Плавная смена цвета", { exact: true })
                .check();
            //when
            const before = await page.evaluate(
                () => window.visualTest.colors.at(-1)!.rgb,
            );

            await page.waitForTimeout(450);
            //then
            expect(
                await page.evaluate(() => window.visualTest.colors.at(-1)!.rgb),
            ).not.toEqual(before);
            await page
                .getByRole("button", { name: "Пауза", exact: true })
                .click();
            await page.locator('[data-visual-status="paused"]').waitFor();
            const paused = await page.evaluate(
                () => window.visualTest.colors.at(-1)!.rgb,
            );

            await page.waitForTimeout(250);
            expect(
                await page.evaluate(() => window.visualTest.colors.at(-1)!.rgb),
            ).toEqual(paused);
        }, 25000);
    });

    async function addItems(page: import("playwright").Page, count: number) {
        const before = auth!.playback.sessions.read(sessionRequest.guildId)!;

        for (let index = 0; index < count; index++) {
            const current = auth!.playback.sessions.read(
                sessionRequest.guildId,
            )!;

            expect(
                auth!.playback.sessions.mutateQueue({
                    ...sessionRequest,
                    sessionId: current.sessionId!,
                    action: "add",
                    trackReference: current.track!.trackReference,
                    requestId: crypto.randomUUID(),
                    expectedQueueVersion: current.queueVersion,
                }).status,
            ).toBe("applied");
        }

        await vi.waitFor(async () =>
            expect(
                await page
                    .locator('[aria-label="Следующие треки"] > li')
                    .count(),
            ).toBe(before.upcoming.length + count),
        );
    }
    async function dragQueue(
        page: import("playwright").Page,
        source: import("playwright").Locator,
        target: import("playwright").Locator,
    ) {
        await source.scrollIntoViewIfNeeded();
        const from = (await source.boundingBox())!;
        const to = (await target.boundingBox())!;

        await page.mouse.move(from.x + 12, from.y + 12);
        await page.mouse.down();
        await page.mouse.move(to.x + 50, to.y + 4, { steps: 12 });
        await page.waitForFunction(() =>
            document
                .querySelector(".queue-drag-slot")
                ?.getAttribute("style")
                ?.includes("order: 0"),
        );
        await page.mouse.up();
    }
    it("should_wait_for_current_guild_access_before_loading_channels_when_refresh_fails", async () => {
        //given
        const page = await openQueue();
        let channels = 0;
        let fail = true;

        page.on("request", (request) => {
            if (request.url().endsWith("/voice-channels")) {
                channels++;
            }
        });
        await page.route("**/api/guilds", async (route) => {
            if (fail) {
                await route.fulfill({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({
                        error: { code: "AUTH_UNAVAILABLE" },
                    }),
                });
            } else {
                await route.continue();
            }
        });
        //when
        await page
            .getByRole("button", { name: "Обновить доступ", exact: true })
            .click();
        await page
            .getByText("Не удалось обновить доступ. Попробуйте ещё раз.", {
                exact: true,
            })
            .waitFor();
        //then
        expect(channels).toBe(0);
        fail = false;
        await page
            .getByRole("button", { name: "Обновить доступ", exact: true })
            .click();
        await page.getByLabel("Сервер", { exact: true }).waitFor();
        await page.getByLabel("Голосовой канал", { exact: true }).waitFor();
        expect(
            await page
                .getByText("Не удалось обновить доступ. Попробуйте ещё раз.", {
                    exact: true,
                })
                .count(),
        ).toBe(0);
        expect(auth!.playback.controls.starts).toBe(1);
        await page.getByText("Трек воспроизводится", { exact: true }).waitFor();
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await page.close();
    }, 25_000);
    it("should_accept_current_success_when_session_and_guild_reads_each_finish_within_own_deadline", async () => {
        //given
        auth!.reset();
        await context.clearCookies();
        const page = await context.newPage();

        await page.goto(origin);
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await page.getByLabel("Сервер", { exact: true }).waitFor();
        let sessionReads = 0,
            guildReads = 0;

        await page.route("**/api/session", async (route) => {
            sessionReads++;
            const response = await route.fetch();

            await new Promise((resolve) => setTimeout(resolve, 3000));
            await route.fulfill({ response });
        });
        await page.route("**/api/guilds", async (route) => {
            guildReads++;
            const response = await route.fetch();

            await new Promise((resolve) => setTimeout(resolve, 3000));
            await route.fulfill({ response });
        });
        //when
        await page
            .getByRole("button", { name: "Обновить доступ", exact: true })
            .click();
        await page
            .getByText("Получаем доступные серверы…", { exact: true })
            .waitFor();
        //then
        await page
            .getByLabel("Сервер", { exact: true })
            .waitFor({ timeout: 8000 });
        expect(sessionReads).toBe(1);
        expect(guildReads).toBe(1);
        expect(
            await page
                .getByText("Не удалось обновить доступ. Попробуйте ещё раз.", {
                    exact: true,
                })
                .count(),
        ).toBe(0);
        await page.close();
    }, 20_000);
    it("should_restore_channel_picker_after_transient_503_without_restarting_music", async () => {
        //given
        const page = await openQueue();
        let fail = true,
            reads = 0;

        // Older backends send the presence hint and serve channels separately.
        await page.route("**/api/guilds", async (route) => {
            const response = await route.fetch();
            const data = await response.json();

            delete data.guilds[0].voice;
            await route.fulfill({ response, json: data });
        });
        await page.route("**/voice-channels", async (route) => {
            reads++;

            if (fail) {
                await route.fulfill({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({
                        error: {
                            code: "DISCORD_UNAVAILABLE",
                            message: "private-error",
                        },
                    }),
                });
            } else {
                await route.continue();
            }
        });
        //when
        await page
            .getByRole("button", { name: "Обновить доступ", exact: true })
            .click();
        await page
            .getByText("Не удалось получить каналы. Обновите доступ.", {
                exact: true,
            })
            .waitFor();
        await page
            .getByText(
                "Discord временно не подтвердил доступ. Повторите проверку.",
                { exact: true },
            )
            .waitFor();
        fail = false;
        await page
            .getByRole("button", { name: "Обновить доступ", exact: true })
            .click();
        //then
        await page.getByLabel("Голосовой канал", { exact: true }).waitFor();
        await page.getByText("Трек воспроизводится", { exact: true }).waitFor();
        expect(reads).toBe(2);
        expect(auth!.playback.controls.starts).toBe(1);
        expect(await page.content()).not.toContain("private-error");
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await page.close();
    }, 25_000);
    it("should_preserve_player_and_picker_when_focus_rechecks_only_local_session", async () => {
        //given
        const page = await openQueue();
        const initial = auth!.controls.guildReads;
        let catalog = 0,
            subscriptions = 0;

        auth!.controls.failGuildReadAt = initial + 2;
        page.on("request", (request) => {
            if (
                request.url().endsWith("/api/guilds") ||
                request.url().endsWith("/voice-channels")
            ) {
                catalog++;
            }

            if (request.url().endsWith("/playback/events")) {
                subscriptions++;
            }
        });
        const checked = page.waitForResponse(
            (response) =>
                response.url().endsWith("/api/session") &&
                response.status() === 200,
        );

        //when
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await (await checked).finished();
        await page.evaluate(
            () =>
                new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                ),
        );
        //then
        expect(catalog).toBe(0);
        expect(auth!.controls.guildReads).toBe(initial);
        expect(subscriptions).toBe(0);
        expect(
            await page
                .getByLabel("Голосовой канал", { exact: true })
                .isVisible(),
        ).toBe(true);
        expect(auth!.playback.controls.starts).toBe(1);
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await page.close();
    }, 25_000);
    it("should_expire_known_session_during_pending_refresh_and_ignore_late_success", async () => {
        //given
        auth!.reset();
        await context.clearCookies();
        const page = await context.newPage();
        let first = true;

        await page.route("**/api/session", async (route) => {
            const response = await route.fetch();

            if (response.status() !== 200) {
                await route.fulfill({ response });

                return;
            }

            if (first) {
                first = false;
                const body = await response.json();

                body.expiresAt = Date.now() + 3000;
                await route.fulfill({ response, json: body });
            } else {
                await new Promise((resolve) => setTimeout(resolve, 5000));
                await route.fulfill({ response });
            }
        });
        await page.goto(origin);
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await page.getByText("Test listener", { exact: true }).waitFor();
        //when
        await page
            .getByRole("button", { name: "Обновить доступ", exact: true })
            .click();
        //then
        await page
            .getByRole("link", { name: "Войти через Discord" })
            .waitFor({ timeout: 4500 });
        await page
            .getByText("Срок входа истёк. Войдите снова.", { exact: true })
            .waitFor();
        await new Promise((resolve) => setTimeout(resolve, 3000));
        expect(
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .isVisible(),
        ).toBe(true);
        await page.close();
    }, 20_000);
    it("should_coalesce_repeated_activation_events_while_session_check_is_pending", async () => {
        //given
        const page = await openQueue();
        let reads = 0;
        let release!: () => void;
        const released = new Promise<void>((resolve) => {
            release = resolve;
        });

        await page.route("**/api/session", async (route) => {
            reads++;
            const response = await route.fetch();

            await released;
            await route.fulfill({ response });
        });
        //when
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await vi.waitFor(() => expect(reads).toBe(1));
        await page.evaluate(() => {
            for (let i = 0; i < 5; i++) {
                window.dispatchEvent(new Event("focus"));
                const restored = new Event("pageshow");

                Object.defineProperty(restored, "persisted", { value: true });
                window.dispatchEvent(restored);
                document.dispatchEvent(new Event("visibilitychange"));
            }
        });
        //then
        await page.evaluate(
            () =>
                new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                ),
        );
        expect(reads).toBe(1);
        release();
        await page.unrouteAll({ behavior: "wait" });
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await page.close();
    }, 25_000);
    it("should_retry_only_channels_after_temporary_failure_without_reselecting_server", async () => {
        //given
        const page = await openQueue();

        auth!.controls.beforeVoiceRead = () => {
            throw new Error("private-channel-error");
        };
        await page
            .getByRole("button", { name: "Обновить доступ", exact: true })
            .click();
        await page
            .getByText("Не удалось получить каналы. Обновите доступ.", {
                exact: true,
            })
            .waitFor();
        const initial = auth!.controls.guildReads;

        //when
        auth!.controls.beforeVoiceRead = undefined;
        await page
            .getByRole("button", {
                name: "Повторить загрузку каналов",
                exact: true,
            })
            .click();
        //then
        await page.getByLabel("Голосовой канал", { exact: true }).waitFor();
        expect(
            await page
                .getByLabel("Сервер", { exact: true })
                .getAttribute("data-selected-guild"),
        ).toBe(sessionRequest.guildId);
        expect(auth!.controls.guildReads).toBe(initial + 1);
        expect(auth!.playback.controls.starts).toBe(1);
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await page.close();
    }, 25_000);
    it("should_ignore_delayed_session_success_when_logout_happens_during_focus_check", async () => {
        //given
        const page = await openQueue();
        let arrived = false;
        let release!: () => void;
        const released = new Promise<void>((resolve) => {
            release = resolve;
        });

        await page.route("**/api/session", async (route) => {
            const response = await route.fetch();

            arrived = true;
            await released;
            await route.fulfill({ response });
        });
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await vi.waitFor(() => expect(arrived).toBe(true));
        //when
        await page.getByRole("button", { name: "Выйти", exact: true }).click();
        release();
        await page.unrouteAll({ behavior: "wait" });
        //then
        await page.getByRole("link", { name: "Войти через Discord" }).waitFor();
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)?.state,
        ).toBe("playing");
        await page.evaluate(
            () =>
                new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                ),
        );
        expect(
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .isVisible(),
        ).toBe(true);
        await auth!.playback.sessions.close();
        await page.close();
    }, 25_000);
    it.each(["focus", "manual"] as const)(
        "should_keep_catalog_on_session_check_failure_and_clear_warning_when_recovery_is_%s",
        async (recovery) => {
            //given
            const page = await openQueue();
            let fail = true;

            await page.route("**/api/session", async (route) => {
                if (fail) {
                    await route.fulfill({
                        status: 503,
                        contentType: "application/json",
                        body: JSON.stringify({
                            error: { code: "AUTH_UNAVAILABLE" },
                        }),
                    });
                } else {
                    await route.continue();
                }
            });
            //when
            await page.evaluate(() => window.dispatchEvent(new Event("focus")));
            //then
            await page
                .getByText(
                    "Не удалось перепроверить вход. Повторите проверку, когда связь восстановится.",
                    {
                        exact: true,
                    },
                )
                .waitFor();
            expect(
                await page
                    .getByLabel("Голосовой канал", { exact: true })
                    .isVisible(),
            ).toBe(true);

            for (const width of [1920, 768, 360, 1440]) {
                await page.setViewportSize({ width, height: 945 });
                await expectNoticeFits(page.locator(".account-feedback"));
            }

            fail = false;
            const checked = page.waitForResponse(
                (response) =>
                    response.url().endsWith("/api/session") &&
                    response.status() === 200,
            );

            if (recovery === "focus") {
                await page.evaluate(() =>
                    window.dispatchEvent(new Event("focus")),
                );
            } else {
                await page
                    .getByRole("button", {
                        name: "Обновить доступ",
                        exact: true,
                    })
                    .click();
            }

            await (await checked).finished();
            await vi.waitFor(async () =>
                expect(
                    await page
                        .getByText(
                            "Не удалось перепроверить вход. Повторите проверку, когда связь восстановится.",
                            { exact: true },
                        )
                        .count(),
                ).toBe(0),
            );
            await page.getByLabel("Голосовой канал", { exact: true }).waitFor();
            await page.unrouteAll({ behavior: "wait" });
            await page
                .getByRole("button", { name: "Остановить", exact: true })
                .click();
            await page
                .getByText("Воспроизведение остановлено", { exact: true })
                .waitFor();
            await page.close();
        },
        25_000,
    );
    it("should_recheck_only_session_on_visibility_restore_and_ignore_hidden_focus", async () => {
        //given
        const page = await openQueue();
        let sessions = 0,
            catalog = 0;

        page.on("request", (request) => {
            if (request.url().endsWith("/api/session")) {
                sessions++;
            }

            if (
                request.url().endsWith("/api/guilds") ||
                request.url().endsWith("/voice-channels")
            ) {
                catalog++;
            }
        });
        await page.evaluate(() => {
            Object.defineProperty(document, "visibilityState", {
                configurable: true,
                value: "hidden",
            });
            window.dispatchEvent(new Event("focus"));
            document.dispatchEvent(new Event("visibilitychange"));
        });
        await page.evaluate(
            () =>
                new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                ),
        );
        expect(sessions).toBe(0);
        const checked = page.waitForResponse(
            (response) =>
                response.url().endsWith("/api/session") &&
                response.status() === 200,
        );

        //when
        await page.evaluate(() => {
            Object.defineProperty(document, "visibilityState", {
                configurable: true,
                value: "visible",
            });
            document.dispatchEvent(new Event("visibilitychange"));
        });
        await (await checked).finished();
        await page.evaluate(
            () =>
                new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                ),
        );
        //then
        expect(sessions).toBe(1);
        expect(catalog).toBe(0);
        expect(
            await page
                .getByLabel("Голосовой канал", { exact: true })
                .isVisible(),
        ).toBe(true);
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await page.close();
    }, 25_000);
    it("should_reload_catalog_after_other_tab_rotates_session_on_activation", async () => {
        //given
        auth!.reset();
        await context.clearCookies();
        const first = await context.newPage();

        await first.goto(origin);
        await first.getByRole("link", { name: "Войти через Discord" }).click();
        await first.getByLabel("Сервер", { exact: true }).waitFor();
        const second = await context.newPage();

        auth!.controls.inVoice = false;
        await second.goto(origin + "/auth/discord");
        await second.getByLabel("Сервер", { exact: true }).waitFor();
        let catalogs = 0;

        first.on("request", (request) => {
            if (request.url().endsWith("/api/guilds")) {
                catalogs++;
            }
        });
        const checked = first.waitForResponse(
            (response) =>
                response.url().endsWith("/api/session") &&
                response.status() === 200,
        );

        //when
        await first.bringToFront();
        await first.evaluate(() => window.dispatchEvent(new Event("focus")));
        await (await checked).finished();
        //then
        await vi.waitFor(() => expect(catalogs).toBe(1));
        await first.getByLabel("Сервер", { exact: true }).waitFor();
        expect(
            await first
                .getByLabel("Сервер", { exact: true })
                .getAttribute("data-selected-guild"),
        ).toBe("");
        await first.close();
        await second.close();
    }, 25_000);
    it("should_synchronize_queue_navigation_when_two_tabs_control_one_session", async () => {
        //given
        const first = await openQueue();

        await addItems(first, 2);
        const initial = auth!.playback.sessions.read(sessionRequest.guildId)!;
        const second = await context.newPage();

        await second.goto(origin);
        await selectGuild(second, sessionRequest.guildId);
        await selectChannel(second, sessionRequest.voiceChannelId);
        await vi.waitFor(async () =>
            expect(
                await second
                    .locator('[aria-label="Следующие треки"] > li')
                    .count(),
            ).toBe(2),
        );
        //when
        await first
            .getByRole("button", { name: "Следующий трек", exact: true })
            .click();

        //then
        for (const page of [first, second]) {
            await vi.waitFor(async () =>
                expect(
                    await page
                        .locator('[aria-label="Следующие треки"] > li')
                        .count(),
                ).toBe(1),
            );
            await page
                .getByText("Трек воспроизводится", { exact: true })
                .waitFor();
        }

        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.currentItemId,
        ).not.toBe(initial.currentItemId);
        await second
            .getByRole("button", { name: "Предыдущий трек", exact: true })
            .click();

        for (const page of [first, second]) {
            await vi.waitFor(async () =>
                expect(
                    await page
                        .locator('[aria-label="Следующие треки"] > li')
                        .count(),
                ).toBe(2),
            );
            await page
                .getByText("Трек воспроизводится", { exact: true })
                .waitFor();
        }

        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.history,
        ).toEqual([]);
        await mkdir(screenshotDirectory, { recursive: true });
        await first.screenshot({
            path: join(screenshotDirectory, "web-queue-desktop.png"),
            fullPage: true,
        });
        await second
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await first
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await first.close();
        await second.close();
    }, 25_000);
    it("should_commit_one_move_per_gesture_when_pointer_and_keyboard_reorder", async () => {
        //given
        const page = await openQueue();

        await addItems(page, 3);
        const ids = auth!.playback.sessions
            .read(sessionRequest.guildId)!
            .upcoming.map((x) => x.itemId);
        let moves = 0;

        page.on("request", (request) => {
            if (
                request.method() === "POST" &&
                request.url().endsWith("/move")
            ) {
                moves++;
            }
        });
        const row = (id: string) => page.locator(`[data-item-id="${id}"]`);

        //when
        await dragQueue(
            page,
            row(ids[2]!).getByRole("button", { name: /Переместить трек/ }),
            row(ids[0]!),
        );
        //then
        await vi.waitFor(
            () =>
                expect(
                    auth!.playback.sessions
                        .read(sessionRequest.guildId)!
                        .upcoming.map((x) => x.itemId),
                ).toEqual([ids[2], ids[0], ids[1]]),
            { timeout: 5_000 },
        );
        const handle = row(ids[2]!).getByRole("button", {
            name: /Переместить трек/,
        });

        await handle.focus();
        await handle.press("Space");
        await handle.press("End");
        await handle.press("Escape");
        expect(moves).toBe(1);
        await handle.focus();
        await handle.press("Space");
        await handle.press("End");
        await handle.press("Enter");
        await vi.waitFor(() =>
            expect(
                auth!.playback.sessions
                    .read(sessionRequest.guildId)!
                    .upcoming.map((x) => x.itemId),
            ).toEqual(ids),
        );
        expect(moves).toBe(2);
        await vi.waitFor(async () =>
            expect(
                await handle.evaluate(
                    (element) => element === document.activeElement,
                ),
            ).toBe(true),
        );
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await page.close();
    }, 25_000);
    it("should_recover_queue_without_repeating_remove_when_its_response_is_lost", async () => {
        //given
        const page = await openQueue();

        await addItems(page, 2);
        let commands = 0;

        await page.route("**/playback/*/queue/items/*", async (route) => {
            commands++;
            await route.fetch();
            await route.abort();
        });
        //when
        await page
            .getByRole("button", { name: /^Удалить трек/ })
            .first()
            .click();
        //then
        await vi.waitFor(async () =>
            expect(
                await page
                    .locator('[aria-label="Следующие треки"] > li')
                    .count(),
            ).toBe(1),
        );
        expect(commands).toBe(1);
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming,
        ).toHaveLength(1);
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await page.close();
    }, 20_000);
    it("should_cancel_keyboard_preview_when_another_tab_removes_a_track", async () => {
        //given
        const first = await openQueue();

        await addItems(first, 2);
        const second = await context.newPage();

        await second.goto(origin);
        await selectGuild(second, sessionRequest.guildId);
        await selectChannel(second, sessionRequest.voiceChannelId);
        await second
            .getByText("Трек воспроизводится", { exact: true })
            .waitFor();
        const grip = first
            .getByRole("button", { name: /Переместить трек/ })
            .first();

        await grip.focus();
        await grip.press("Space");
        await grip.press("ArrowDown");
        //when
        await second
            .getByRole("button", { name: /^Удалить трек/ })
            .last()
            .click();
        //then
        await first
            .getByText(
                "Очередь изменилась или связь потеряна. Перемещение отменено.",
                { exact: true },
            )
            .waitFor();
        expect(
            await first
                .getByRole("button", {
                    name: "Подтвердить перемещение",
                    exact: true,
                })
                .count(),
        ).toBe(0);
        await second
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await first
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await first.close();
        await second.close();
    }, 25_000);
    it("should_keep_long_queue_metadata_within_narrow_layout_and_allow_full_disclosure", async () => {
        //given
        const title = "ОченьДлинноеНазвание".repeat(20).slice(0, 256),
            artist = "ОченьДлинныйИсполнитель".repeat(20).slice(0, 256);
        const page = await openQueue({ ...sessionTrack, title, artist });

        await addItems(page, 2);
        await page.setViewportSize({ width: 320, height: 900 });
        //when
        const first = page
            .locator('[aria-label="Следующие треки"] > li')
            .first();

        await first.locator("summary").focus();
        await page.keyboard.press("Enter");
        //then
        expect(
            await first
                .locator("details")
                .evaluate((element) => (element as HTMLDetailsElement).open),
        ).toBe(true);
        expect(await first.locator(".queue-title").textContent()).toBe(title);
        await first.locator(".queue-artist").hover();
        await page.getByRole("tooltip").filter({ hasText: artist }).waitFor();
        expect(await first.locator("details p").textContent()).toBe(
            sessionTrack.attribution,
        );
        expect(
            await page.evaluate(
                () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
        ).toBe(true);
        await mkdir(screenshotDirectory, { recursive: true });
        await page.locator(".queue-panel").screenshot({
            path: join(screenshotDirectory, "web-queue-narrow.png"),
        });
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await page.close();
    }, 25_000);
    it("should_start_and_stop_shared_playback_when_two_tabs_control_the_same_server", async () => {
        //given
        auth!.reset();
        const first = await context.newPage();

        await first.goto(origin);
        await first.getByRole("link", { name: "Войти через Discord" }).click();
        await selectGuild(first, sessionRequest.guildId);
        await selectChannel(first, sessionRequest.voiceChannelId);
        //when
        await startFixtureTrack(first);
        await first
            .getByText("Готовим трек к воспроизведению…", { exact: true })
            .waitFor();
        const second = await context.newPage();

        await second.goto(origin);
        await selectGuild(second, sessionRequest.guildId);
        await selectChannel(second, sessionRequest.voiceChannelId);
        await second
            .getByText("Готовим трек к воспроизведению…", { exact: true })
            .waitFor();
        auth!.playback.runs[0]!.state("playing");
        //then
        await first
            .getByText("Трек воспроизводится", { exact: true })
            .waitFor();
        await second
            .getByText("Трек воспроизводится", { exact: true })
            .waitFor();
        expect(auth!.playback.controls.starts).toBe(1);
        auth!.playback.controls.positionMs = 26_000;
        await first
            .locator("[data-testid=playback-position]", { hasText: /^0:26$/ })
            .waitFor();
        const pauseButton = first.getByRole("button", {
            name: "Пауза",
            exact: true,
        });

        await pauseButton.focus();
        await first.keyboard.press("Space");
        await first
            .getByText("Воспроизведение на паузе", { exact: true })
            .waitFor();
        await second
            .getByText("Воспроизведение на паузе", { exact: true })
            .waitFor();
        auth!.playback.controls.positionMs = 50_000;
        await second.reload();
        await selectGuild(second, sessionRequest.guildId);
        await selectChannel(second, sessionRequest.voiceChannelId);
        await second
            .getByText("Воспроизведение на паузе", { exact: true })
            .waitFor();
        expect(
            await second.getByTestId("playback-position").textContent(),
        ).toBe("0:26");
        expect(
            await second
                .getByRole("progressbar", { name: "Позиция воспроизведения" })
                .getAttribute("value"),
        ).toBe("26000");
        await second
            .getByRole("button", { name: "Продолжить", exact: true })
            .click();
        await first
            .getByText("Трек воспроизводится", { exact: true })
            .waitFor();
        await second
            .getByText("Трек воспроизводится", { exact: true })
            .waitFor();
        await first
            .locator("[data-testid=playback-position]", { hasText: /^0:50$/ })
            .waitFor();
        expect(auth!.playback.controls).toMatchObject({
            starts: 1,
            stops: 0,
            pauses: 1,
            resumes: 1,
        });
        await mkdir(screenshotDirectory, { recursive: true });
        await first.screenshot({
            path: join(screenshotDirectory, "playback-desktop.png"),
            fullPage: true,
        });
        await first.setViewportSize({ width: 320, height: 740 });
        await first.getByText("Источник и атрибуция", { exact: true }).click();
        await first.screenshot({
            path: join(screenshotDirectory, "playback-narrow.png"),
            fullPage: true,
        });
        expect(
            await first.evaluate(
                () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
        ).toBe(true);
        await second
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await first
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await second
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        expect(auth!.playback.controls.stops).toBe(1);
        expect(externalRequests).toEqual([]);
        await first.close();
        await second.close();
    }, 20_000);

    it("should_keep_full_long_metadata_and_accessible_controls_when_viewport_is_narrow", async () => {
        //given
        const title = "Длинное название ".repeat(16).slice(0, 256);
        const artist = "ОченьДлинныйИсполнительБезПробелов"
            .repeat(10)
            .slice(0, 256);

        auth!.reset({ ...sessionTrack, title, artist });
        const page = await context.newPage();

        await page.goto(origin);
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await selectGuild(page, sessionRequest.guildId);
        await selectChannel(page, sessionRequest.voiceChannelId);
        await startFixtureTrack(page);
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page.locator('[data-playback-state="stopped"]').waitFor();
        const play = page.getByRole("button", {
            name: "Включить трек",
            exact: true,
        });

        await play.waitFor();

        //when & then
        for (const width of [1440, 400, 320]) {
            await page.setViewportSize({ width, height: 900 });
            expect(await page.locator(".track-title").textContent()).toBe(
                title,
            );
            expect(await page.locator(".track-artist").textContent()).toBe(
                artist,
            );
            expect(
                await page.evaluate(
                    () =>
                        document.documentElement.scrollWidth <=
                        window.innerWidth,
                ),
            ).toBe(true);
        }

        await play.focus();
        expect(
            await play.evaluate(
                (element) => getComputedStyle(element).outlineStyle,
            ),
        ).toBe("solid");
        expect(await play.locator("svg").getAttribute("aria-hidden")).toBe(
            "true",
        );
        await page.emulateMedia({ reducedMotion: "reduce" });
        await play.hover();
        expect(
            await play.evaluate(
                (element) => getComputedStyle(element).transform,
            ),
        ).toBe("none");
        await mkdir(screenshotDirectory, { recursive: true });
        await page.screenshot({
            path: join(screenshotDirectory, "player-long-metadata.png"),
            fullPage: true,
        });
        await page.close();
    }, 20_000);

    it("should_recover_confirmed_pause_without_repeating_command_when_response_is_lost", async () => {
        //given
        auth!.reset();
        auth!.playback.controls.autoPlaying = true;
        const page = await context.newPage();

        await page.goto(origin);
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await selectGuild(page, sessionRequest.guildId);
        await selectChannel(page, sessionRequest.voiceChannelId);
        await startFixtureTrack(page);
        await page.getByText("Трек воспроизводится", { exact: true }).waitFor();
        let commands = 0;

        await page.route("**/playback/*/pause", async (route) => {
            commands++;
            await route.fetch();
            await route.abort();
        });
        //when
        await page.getByRole("button", { name: "Пауза", exact: true }).click();
        //then
        await page
            .getByText("Воспроизведение на паузе", { exact: true })
            .waitFor();
        await page
            .getByRole("button", { name: "Продолжить", exact: true })
            .waitFor();
        expect(commands).toBe(1);
        expect(auth!.playback.controls.pauses).toBe(1);
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText("Воспроизведение остановлено", { exact: true })
            .waitFor();
        await page.close();
    }, 20_000);

    it("should_read_state_without_replaying_command_when_start_response_is_lost", async () => {
        //given
        auth!.reset();
        const page = await context.newPage();

        await page.goto(origin);
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await selectGuild(page, sessionRequest.guildId);
        await selectChannel(page, sessionRequest.voiceChannelId);
        await startFixtureTrack(page);
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page.locator('[data-playback-state="stopped"]').waitFor();
        const starts = auth!.playback.controls.starts;
        let commands = 0;

        await page.route(
            `**/api/guilds/${sessionRequest.guildId}/playback`,
            async (route) => {
                if (route.request().method() !== "POST") {
                    await route.continue();

                    return;
                }

                commands++;
                await route.fetch();
                await route.abort();
            },
        );
        //when
        await page
            .getByRole("button", { name: "Включить трек", exact: true })
            .click();
        //then
        await page
            .getByText(
                "Состояние обновлено после потери ответа. Повторная команда не отправлялась.",
                {
                    exact: true,
                },
            )
            .waitFor();
        await page
            .getByText("Готовим трек к воспроизведению…", { exact: true })
            .waitFor();
        expect(commands).toBe(1);
        expect(auth!.playback.controls.starts).toBe(starts + 1);
        expect(
            await page
                .getByRole("button", { name: "Включить трек", exact: true })
                .count(),
        ).toBe(0);
        await page.close();
    }, 15_000);

    it("should_show_source_error_and_block_restart_when_cleanup_is_unconfirmed", async () => {
        //given
        auth!.reset();
        auth!.playback.controls.sourceFailure = true;
        const page = await context.newPage();

        await page.goto(origin);
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await selectGuild(page, sessionRequest.guildId);
        await selectChannel(page, sessionRequest.voiceChannelId);
        //when
        await startFixtureTrack(page);
        //then
        await page
            .getByText("Источник трека временно недоступен.", { exact: true })
            .waitFor();
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)
                ?.cleanupComplete,
        ).toBe(true);
        auth!.playback.controls.sourceFailure = false;
        auth!.playback.controls.cleanupComplete = false;
        const lateCleanup = deferred<boolean>();

        auth!.playback.controls.cleanupConfirmation = lateCleanup.promise;
        await page
            .getByRole("button", { name: "Включить трек", exact: true })
            .click();
        await page
            .getByText("Готовим трек к воспроизведению…", { exact: true })
            .waitFor();
        await page
            .getByRole("button", { name: "Остановить", exact: true })
            .click();
        await page
            .getByText(
                "Предыдущий сеанс не удалось завершить. Новый запуск временно недоступен.",
                {
                    exact: true,
                },
            )
            .waitFor();
        const status = page.locator(".player-deck .playback-status");

        expect(await status.locator("p").count()).toBe(2);

        for (const width of [1920, 1440, 960, 390]) {
            await page.setViewportSize({ width, height: 900 });
            expect(
                await status.evaluate(
                    (element) =>
                        element.scrollHeight <= element.clientHeight &&
                        element.scrollWidth <= element.clientWidth &&
                        element.getBoundingClientRect().bottom <=
                            element.nextElementSibling!.getBoundingClientRect()
                                .top,
                ),
            ).toBe(true);

            if (width >= 1251) {
                expect(
                    await status.evaluate((element) => {
                        const deck = element.closest(".player-deck")!;

                        return (
                            deck.getBoundingClientRect().bottom <=
                            deck.parentElement!.getBoundingClientRect().bottom +
                                1
                        );
                    }),
                ).toBe(true);
            }
        }

        expect(
            await page
                .getByRole("button", { name: "Включить трек", exact: true })
                .isDisabled(),
        ).toBe(true);
        const starts = auth!.playback.controls.starts;

        lateCleanup.resolve(true);
        await status
            .getByText(
                "Теперь можно снова включить этот трек или выбрать другой.",
                { exact: true },
            )
            .waitFor();
        expect(
            await page
                .getByRole("button", { name: "Включить трек", exact: true })
                .isEnabled(),
        ).toBe(true);
        expect(auth!.playback.controls.starts).toBe(starts);
        await page.close();
    }, 15_000);

    it("should_explain_revoked_read_access_without_stopping_music", async () => {
        //given
        auth!.reset();
        const page = await context.newPage();

        await page.goto(origin);
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await selectGuild(page, sessionRequest.guildId);
        await selectChannel(page, sessionRequest.voiceChannelId);
        await startFixtureTrack(page);
        await page
            .getByText("Готовим трек к воспроизведению…", { exact: true })
            .waitFor();
        //when
        auth!.playback.controls.read = false;
        auth!.playback.runs[0]!.state("playing");
        //then
        await page
            .getByText(
                "Доступ к этому каналу больше не подтверждён. Обновите доступ.",
                { exact: true },
            )
            .waitFor();
        expect(
            await page
                .getByRole("button", { name: "Остановить", exact: true })
                .isDisabled(),
        ).toBe(true);
        expect(auth!.playback.controls.starts).toBe(1);
        expect(auth!.playback.controls.stops).toBe(0);
        expect(
            auth!.playback.sessions.read(sessionRequest.guildId)?.state,
        ).toBe("playing");
        await page.close();
    }, 15_000);

    it("should_follow_actual_backend_readiness_when_user_rechecks_connection", async () => {
        //given
        ready = true;
        const page = await context.newPage();

        //when
        await page.goto(origin);
        await page
            .getByRole("status")
            .getByText("Сервис готов", { exact: true })
            .waitFor();
        const before = calls;

        ready = false;
        await page.getByRole("button", { name: "Проверить снова" }).click();
        //then
        await page
            .getByRole("status")
            .getByText("Сервис пока не готов", { exact: true })
            .waitFor();
        expect(calls).toBeGreaterThan(before);
        expect(
            await page
                .getByRole("button", { name: "Проверить снова" })
                .isEnabled(),
        ).toBe(true);
        await mkdir(screenshotDirectory, { recursive: true });
        await page.screenshot({
            path: join(screenshotDirectory, "desktop.png"),
            fullPage: true,
        });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({
            path: join(screenshotDirectory, "mobile.png"),
            fullPage: true,
        });
        expect(
            await page.evaluate(
                () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
        ).toBe(true);
        await page.setViewportSize({ width: 320, height: 740 });
        await page.screenshot({
            path: join(screenshotDirectory, "narrow.png"),
            fullPage: true,
        });
        expect(
            await page.evaluate(
                () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
        ).toBe(true);
        expect(externalRequests).toEqual([]);
        await page.close();
    });

    it("should_require_login_and_one_explicit_start_when_backend_restarts_during_playback", async () => {
        //given
        ready = true;
        await context.clearCookies();
        const page = await openVisual();
        const previous = auth!.playback;
        const guild = sessionRequest.guildId;
        const login = page.getByRole("link", { name: "Войти через Discord" });
        const service = page.locator(".connection-status");
        const room = () => auth!.playback.sessions.read(guild)!;
        let checks = 0;
        let expired = false;

        await addItems(page, 1);
        await service.getByText("Сервис готов", { exact: true }).waitFor();
        page.on("request", (request) => {
            if (request.url().endsWith("/api/health")) {
                checks++;
            }
        });
        page.on("response", (response) => {
            if (
                response.url().endsWith("/playback") &&
                response.status() === 401
            ) {
                expired = true;
            }
        });
        const runtime = room().runtimeId;
        const row = await page.waitForSelector(".queue-row");

        expect(room().state).toBe("playing");
        expect(previous.controls.starts).toBe(1);
        //when
        await new Promise<void>((resolve, reject) => {
            backend.close((error) => (error ? reject(error) : resolve()));
            backend.closeAllConnections();
        });

        try {
            auth!.reset(sessionTrack, { visualization: true });
            auth!.playback.controls.autoPlaying = true;
            await service
                .getByText("Не удалось подключиться", { exact: true })
                .waitFor();
            await page.getByText(/^Связь потеряна\. Состояние/).waitFor();
            expect(
                await page
                    .locator(".playback-actions button:enabled:visible")
                    .count(),
            ).toBe(0);
            expect(await previous.sessions.close()).toBe(true);
            expect(previous.controls.stops).toBe(1);
            await page.waitForResponse(
                (response) =>
                    response.url().endsWith("/playback") &&
                    response.status() >= 500,
            );
            await page.getByText(/^Связь потеряна\. Состояние/).waitFor();
            expect(checks).toBe(1);
            expect(await row.evaluate((node) => node.isConnected)).toBe(true);
            expect(await page.locator(".queue-play").isDisabled()).toBe(true);
            expect(
                await page.locator(".topbar").getAttribute("data-interrupted"),
            ).toBe("true");
        } finally {
            await new Promise<void>((resolve) =>
                backend.listen(backendPort, "127.0.0.1", resolve),
            );
        }

        //then
        await login.waitFor();
        await service.getByText("Сервис готов", { exact: true }).waitFor();
        expect(checks).toBe(2);
        expect(expired).toBe(true);
        expect(await page.locator(".reconnect-badge").count()).toBe(0);
        expect(room().runtimeId).not.toBe(runtime);
        expect(room().state).toBe("idle");
        expect(room().upcoming).toHaveLength(0);
        expect(await page.locator(".playback-card").count()).toBe(0);
        await login.click();
        await selectGuild(page, guild);
        await selectChannel(page, sessionRequest.voiceChannelId);
        await page.locator('[data-playback-state="idle"]').waitFor();
        expect(auth!.playback.controls.starts).toBe(0);
        await startFixtureTrack(page);
        await page.getByText("Трек воспроизводится", { exact: true }).waitFor();
        await page.locator('[data-visual-status="ready"]').waitFor();
        expect(auth!.playback.controls.starts).toBe(1);
        expect(room().upcoming).toHaveLength(0);
        expect(previous.controls.starts).toBe(1);
    }, 35_000);

    it("should_hide_api_identifiers_and_release_streams_when_backend_disconnects", async () => {
        //given
        backend.closeAllConnections();
        await new Promise<void>((resolve, reject) =>
            backend.close((error) => (error ? reject(error) : resolve())),
        );

        try {
            //when
            await checkProxyOutage(origin, backendPort, frontendOutput);
        } finally {
            await new Promise<void>((resolve) =>
                backend.listen(backendPort, "127.0.0.1", resolve),
            );
        }

        //then
        expect((await fetch(origin + "/api/health")).status).toBe(
            ready ? 200 : 503,
        );
    }, 30_000);

    it("should_show_recoverable_failure_when_backend_connection_is_lost", async () => {
        //given
        ready = true;
        const page = await context.newPage();

        await page.goto(origin);
        await page
            .getByRole("status")
            .getByText("Сервис готов", { exact: true })
            .waitFor();
        backend.closeAllConnections();
        await new Promise<void>((resolve, reject) =>
            backend.close((error) => (error ? reject(error) : resolve())),
        );

        try {
            //when
            await page.getByRole("button", { name: "Проверить снова" }).click();
            //then
            await page
                .getByRole("status")
                .getByText("Не удалось подключиться", { exact: true })
                .waitFor();
            expect(
                await page
                    .getByRole("button", { name: "Проверить снова" })
                    .isEnabled(),
            ).toBe(true);
            const callback = await fetch(
                `${origin}/auth/discord/callback?code=private-callback-on-failed-proxy&state=invalid&iss=https%3A%2F%2Fdiscord.com`,
                { redirect: "manual" },
            );

            expect(callback.status).toBe(303);
            expect(callback.headers.get("location")).toBe("/?auth=unavailable");
            expect(frontendOutput()).not.toContain(
                "private-callback-on-failed-proxy",
            );

            for (const path of [
                "/api/session?note=private-query-marker",
                "/auth/discord?code=private-query-marker",
                `/api/guilds/${sessionRequest.guildId}/playback/events?diagnostic=private-query-marker`,
            ]) {
                const response = await fetch(origin + path);

                expect(response.status).toBe(400);
                expect(response.headers.get("cache-control")).toBe("no-store");
            }

            expect(frontendOutput()).not.toContain("private-query-marker");
        } finally {
            await new Promise<void>((resolve) =>
                backend.listen(backendPort, "127.0.0.1", resolve),
            );
        }

        await page.getByRole("button", { name: "Проверить снова" }).click();
        await page
            .getByRole("status")
            .getByText("Сервис готов", { exact: true })
            .waitFor();
        await page.close();
    });

    it("should_report_only_the_setting_name_when_the_backend_origin_is_malformed", () => {
        //given
        const env = isolatedEnvironment(
            "http://user:private-origin-marker@invalid host",
        );

        //when
        const result = spawnSync(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                "await import('./apps/web/next.config.mjs')",
            ],
            { env, encoding: "utf8", windowsHide: true },
        );

        //then
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(
            "WEB_API_ORIGIN must be a loopback HTTP origin.",
        );
        expect(result.stdout + result.stderr).not.toContain(
            "private-origin-marker",
        );
    });
    it("should_keep_private_values_out_when_browser_assets_are_built", async () => {
        //given
        expect(fixture).toBeDefined();
        //when
        const script = await browserJavaScript(fixture!);
        const html = await (await fetch(origin)).text();

        //then
        expect(script.length).toBeGreaterThan(0);

        for (const marker of privateMarkers) {
            expect(script).not.toContain(marker);
            expect(html).not.toContain(marker);
            expect(frontendOutput()).not.toContain(marker);
        }

        expect(externalRequests).toEqual([]);
    });
    describe("current voice room", () => {
        const guild = sessionRequest.guildId;
        const channel = sessionRequest.voiceChannelId;

        function liveRoom() {
            let notify: (actorId?: string) => void;

            auth!.reset(sessionTrack, {
                watchVoice: (changed) => {
                    notify = changed;

                    return () => {};
                },
            });
            auth!.playback.controls.autoPlaying = true;
            auth!.controls.inVoice = false;

            return (room: "main" | "other" | "outside") => {
                auth!.controls.inVoice = room === "main";
                auth!.controls.otherVoice = room === "other";
                notify(sessionRequest.actorId);
            };
        }

        it("should_show_the_listener_and_live_bounded_peers_without_reloading_the_room", async () => {
            //given
            let changed: (channelId: string) => void;
            const preview = [
                { displayName: "Анна" },
                { displayName: "Вова" },
                {
                    displayName: "Alex",
                    avatarUrl: "https://example.invalid/avatar",
                },
            ];
            let total = 17;

            auth!.reset(sessionTrack, {
                watchVoice: (_, notify) => {
                    changed = notify;

                    return () => {};
                },
                voicePeers: () => ({ total, preview: total ? preview : [] }),
            });
            const page = await context.newPage();

            onTestFinished(() => page.close());
            await page.setViewportSize({ width: 1920, height: 1080 });
            const reads: string[] = [];

            page.on("request", (request) => {
                const path = new URL(request.url()).pathname;

                if (
                    path === "/api/guilds" ||
                    path.endsWith("/voice-channels") ||
                    path === "/avatar"
                ) {
                    reads.push(path);
                }
            });
            await page.goto(origin + "/auth/discord");
            const row = page.locator(`[data-channel-id="${channel}"]`);
            const faces = row.locator(".voice-faces .account-avatar");
            const badge = row.locator(".voice-more");

            await badge.waitFor();
            await page.locator('[data-playback-state="idle"]').waitFor();
            const player = await page.locator(".player-deck").elementHandle();
            const count = await faces.count();

            expect(count).toBeGreaterThan(1);
            expect(count).toBeLessThanOrEqual(4);
            expect(await badge.innerText()).toBe(`+${18 - count}`);
            expect(await row.getAttribute("aria-description")).toContain(
                "Анна",
            );
            expect(await row.innerText()).not.toContain("Вы здесь");
            expect(
                await row.evaluate(
                    (item) => item.scrollWidth <= item.clientWidth,
                ),
            ).toBe(true);

            //when
            total = 0;
            changed!(channel);
            await badge.waitFor({ state: "detached" });

            //then
            expect(await faces.count()).toBe(1);
            expect(await row.getAttribute("aria-description")).not.toContain(
                "Анна",
            );
            expect(reads).toEqual(["/api/guilds"]);
            expect(await player.evaluate((node) => node.isConnected)).toBe(
                true,
            );
            expect(auth!.playback.controls.starts).toBe(0);
        }, 25_000);

        it("should_restore_a_browsed_channel_after_refresh_and_reveal_only_the_changed_voice_room", async () => {
            //given
            const move = liveRoom();
            const page = await context.newPage();

            onTestFinished(() => page.close());
            auth!.controls.inVoice = true;
            await expandRoomFixture(page, 1);
            await page.goto(origin + "/auth/discord");
            const tree = page.locator(".room-tree");
            const voices = tree.locator(".voice-channels");
            const middle = tree.locator('[data-channel-id="5018"]');
            const fixed = () =>
                page
                    .locator(
                        ".account-profile, .account-controls, .guild-node, .text-channel-action, .channel-tools",
                    )
                    .evaluateAll((elements) =>
                        elements.map(
                            (item) => item.getBoundingClientRect().top,
                        ),
                    );

            await page
                .locator(`[data-selected-channel="${channel}"]`)
                .waitFor();
            await expect
                .poll(() => selectedChannelVisible(page), { timeout: 5000 })
                .toBe(true);
            expect(
                await tree.evaluate(
                    (element) => element.scrollHeight <= element.clientHeight,
                ),
            ).toBe(true);
            const controls = await fixed();

            await mkdir(screenshotDirectory, { recursive: true });
            await page.locator(".room-panel").screenshot({
                path: join(screenshotDirectory, "room-tree-long-list.png"),
            });
            await middle.focus();
            const top = await voices.evaluate((element) => element.scrollTop);

            expect(top).toBeGreaterThan(0);
            expect(await selectedChannelVisible(page)).toBe(false);

            //when
            move("main");
            await tree.getByText(/множеством каналов 2$/).waitFor();
            await middle.waitFor();

            //then
            expect(await voices.evaluate((element) => element.scrollTop)).toBe(
                top,
            );
            expect(
                await middle.evaluate(
                    (element) => element === document.activeElement,
                ),
            ).toBe(true);
            expect(await fixed()).toEqual(controls);
            await page.emulateMedia({ reducedMotion: "reduce" });
            move("other");
            await page
                .locator('[data-selected-channel="345678901234567890"]')
                .waitFor();
            expect(await selectedChannelVisible(page)).toBe(true);
            expect(
                await voices.evaluate((element) => element.scrollTop),
            ).toBeLessThan(top);
            expect(await fixed()).toEqual(controls);
            expect(auth!.playback.controls.starts).toBe(0);
        }, 25_000);

        it.each([
            [1097, 539],
            [960, 472],
            [960, 421],
        ])(
            "should_keep_the_selected_channel_visible_at_zoomed_desktop_size_%ix%i",
            async (width, height) => {
                //given
                const page = await openRoom();

                await page.setViewportSize({ width: 1920, height: 1080 });
                await page.emulateMedia({ reducedMotion: "reduce" });
                await expandRoomFixture(page, 1);
                await page
                    .getByRole("link", { name: "Войти через Discord" })
                    .click();

                //when
                const tree = page.locator(".room-tree");

                await tree.locator('[aria-pressed="true"]').waitFor();

                await expect
                    .poll(() => selectedChannelVisible(page), { timeout: 5000 })
                    .toBe(true);
                await page.setViewportSize({ width, height });
                await expect
                    .poll(() => selectedChannelVisible(page), { timeout: 5000 })
                    .toBe(true);

                for (const language of ["English", "Русский"]) {
                    await page
                        .getByRole("button", { name: language, exact: true })
                        .click();

                    //then
                    await expect
                        .poll(() => selectedChannelVisible(page), {
                            timeout: 5000,
                        })
                        .toBe(true);
                    expect(
                        await tree.evaluate((node) => {
                            const bounds = node.getBoundingClientRect();
                            const guild = node
                                .querySelector(
                                    '.guild-node[aria-current="true"]',
                                )!
                                .getBoundingClientRect();

                            return (
                                guild.top >= bounds.top - 1 &&
                                guild.bottom <= bounds.bottom + 1 &&
                                node.clientHeight >= 180 &&
                                node.scrollWidth <= node.clientWidth
                            );
                        }),
                    ).toBe(true);
                    await page.locator(".player-queue").waitFor();
                    expect(
                        await page.locator("main").evaluate((main) => {
                            const panel = main.querySelector(".room-panel")!;
                            const bounds = main.getBoundingClientRect();
                            const end = main.scrollHeight - main.clientHeight;

                            main.scrollTop = 0;
                            const start = panel.getBoundingClientRect().top;

                            return (
                                end > 0 &&
                                [0.5, 1].every((fraction) => {
                                    main.scrollTop = end * fraction;
                                    const box = panel.getBoundingClientRect();

                                    return (
                                        Math.abs(box.top - start) <= 1 &&
                                        box.top >= bounds.top &&
                                        box.bottom <= bounds.bottom
                                    );
                                })
                            );
                        }),
                    ).toBe(true);
                }
            },
            25_000,
        );
        it("should_show_the_whole_selected_channel_when_text_doubles_on_a_short_screen", async () => {
            //given
            const page = await openRoom();

            await page.setViewportSize({ width: 320, height: 600 });
            await page.emulateMedia({ reducedMotion: "reduce" });
            await expandRoomFixture(page);
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .click();
            await page.locator('.room-tree [aria-pressed="true"]').waitFor();

            //when
            await page.evaluate(() => {
                document.documentElement.style.fontSize = "200%";
            });

            //then
            await checkBothLanguages(page, async () => {
                await expect
                    .poll(() => selectedChannelVisible(page))
                    .toBe(true);
            });
        });
        it("should_keep_long_names_and_focus_inside_the_room_tree_with_or_without_overflow", async () => {
            //given
            const page = await openRoom();

            await page.setViewportSize({ width: 320, height: 700 });
            await page.emulateMedia({ reducedMotion: "reduce" });
            await expandRoomFixture(page);
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .click();
            const tree = page.locator(".room-tree");
            const server = tree.locator(".guild-node");
            const last = tree.locator(`[data-channel-id="${channel}"]`);
            const tip = page.getByRole("tooltip");
            const width = () =>
                server.evaluate((node) => node.getBoundingClientRect().width);

            await last.waitFor();
            await expect
                .poll(() => selectedChannelVisible(page), { timeout: 5000 })
                .toBe(true);
            const initialWidth = await width();

            //when
            await last.hover();
            await tip.filter({ hasText: longRoomName }).waitFor();

            //then
            expect(
                await tip.evaluate((node) => {
                    const rect = node.getBoundingClientRect();

                    return (
                        rect.left >= 0 &&
                        rect.top >= 0 &&
                        rect.right <= innerWidth &&
                        rect.bottom <= innerHeight &&
                        getComputedStyle(node).pointerEvents === "none"
                    );
                }),
            ).toBe(true);
            await page.keyboard.press("Escape");
            await tip.waitFor({ state: "hidden" });
            await page.mouse.move(0, 0);
            await server.focus();
            await tip.filter({ hasText: /множеством каналов/ }).waitFor();
            await page.keyboard.press("Escape");
            await server.dispatchEvent("pointerdown", { pointerType: "touch" });
            await tip.waitFor();
            await server.dispatchEvent("mouseout", { bubbles: true });
            await tip.filter({ hasText: /множеством каналов/ }).waitFor();
            await page.keyboard.press("Escape");
            await tip.waitFor({ state: "hidden" });
            expect(
                await tree.evaluate((node) => ({
                    horizontal: node.scrollWidth > node.clientWidth,
                    vertical: node.scrollHeight > node.clientHeight,
                    localScroll:
                        node.querySelector(".voice-channels")!.scrollTop > 0,
                    gutter: getComputedStyle(node).scrollbarGutter,
                    fits: Array.from(node.querySelectorAll(".room-node")).every(
                        (row) =>
                            row.getBoundingClientRect().right <=
                            node.getBoundingClientRect().left +
                                node.clientWidth -
                                4,
                    ),
                })),
            ).toEqual({
                horizontal: false,
                vertical: false,
                localScroll: true,
                gutter: "stable",
                fits: true,
            });
            await server.click();
            await last.waitFor({ state: "hidden" });
            expect(
                await tree.evaluate(
                    (node) => node.scrollHeight <= node.clientHeight,
                ),
            ).toBe(true);
            expect(await width()).toBe(initialWidth);
            await server.click();
            await expect
                .poll(() => selectedChannelVisible(page), { timeout: 5000 })
                .toBe(true);
        }, 25_000);

        it("should_scroll_many_servers_separately_and_keep_both_offsets_on_refresh", async () => {
            //given
            const page = await openRoom();

            await page.emulateMedia({ reducedMotion: "reduce" });
            await expandRoomFixture(page, 14);
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .click();
            const tree = page.locator(".room-tree");
            const voices = tree.locator(".voice-channels");
            const header = tree.locator('.guild-node[aria-current="true"]');
            const position = () =>
                tree.evaluate((node) => {
                    const channels = node.querySelector(".voice-channels")!;

                    return {
                        tree: node.scrollTop,
                        channels: channels.scrollTop,
                    };
                });

            await expect
                .poll(() => selectedChannelVisible(page), { timeout: 5000 })
                .toBe(true);
            const initial = await position();

            expect(initial.tree).toBeGreaterThan(0);
            expect(initial.channels).toBeGreaterThan(0);
            expect(
                await header.evaluate((node) => {
                    const bounds = node.closest("nav")!.getBoundingClientRect();
                    const rect = node.getBoundingClientRect();

                    return (
                        rect.top >= bounds.top - 1 &&
                        rect.bottom <= bounds.bottom
                    );
                }),
            ).toBe(true);

            //when
            await voices.evaluate((node) => {
                node.scrollTop = 220;
            });
            const browsed = await position();

            expect(browsed).toEqual({ tree: initial.tree, channels: 220 });
            const refresh = page.getByRole("button", {
                name: "Обновить доступ",
                exact: true,
            });

            await refresh.click();
            await tree.getByText(/множеством каналов 2$/).waitFor();
            await voices.waitFor();

            //then
            expect(await position()).toEqual(browsed);
            expect(
                await refresh.evaluate(
                    (node) => node === document.activeElement,
                ),
            ).toBe(true);
            await tree.evaluate((node) => {
                node.scrollTop = 0;
            });
            expect(await position()).toEqual({ tree: 0, channels: 220 });
            expect(
                await tree.evaluate((node) => {
                    const [first, second] =
                        node.querySelectorAll(".guild-node");

                    return (
                        second!.getBoundingClientRect().top -
                        first!.getBoundingClientRect().bottom
                    );
                }),
            ).toBeGreaterThanOrEqual(6);
        }, 25_000);

        it("should_save_a_text_channel_after_reloading_a_stale_list_and_open_the_current_room", async () => {
            //given
            const move = liveRoom();
            const page = await context.newPage();

            onTestFinished(() => page.close());
            const destination = "456789012345678901";
            const submissions: unknown[] = [];
            const version = "73e3aaf1-8083-466a-9902-28cd1d208121";
            let configured = false;

            await page.route("**/api/guilds", async (route) => {
                const state = configured
                    ? {
                          hasCurrentVoice: true,
                          voice: {
                              channels: [
                                  {
                                      id: channel,
                                      name: "Main voice",
                                      isCurrent: true,
                                  },
                              ],
                          },
                      }
                    : { setupRequired: true };

                await route.fulfill({
                    json: {
                        guilds: [
                            {
                                id: guild,
                                name: "Test guild",
                                canSetTextChannel: true,
                                ...state,
                            },
                        ],
                    },
                });
            });
            await page.route("**/api/guilds/*/text-channel", async (route) => {
                const request = route.request();

                if (request.method() === "GET") {
                    await route.fulfill({
                        json: {
                            channels: [
                                {
                                    id: destination,
                                    name: "music",
                                    category: "Shared",
                                },
                            ],
                            selected: null,
                            version,
                            fixed: false,
                            unavailable: false,
                        },
                    });

                    return;
                }

                submissions.push({
                    body: request.postDataJSON(),
                    csrf: Boolean(request.headers()["x-csrf-token"]),
                });

                if (submissions.length === 1) {
                    await route.fulfill({
                        status: 409,
                        json: { error: { code: "SETTINGS_CHANGED" } },
                    });

                    return;
                }

                configured = true;
                await route.fulfill({ json: { saved: true } });
            });
            await page.goto(origin + "/auth/discord");
            await page
                .getByRole("button", { name: "Канал сообщений — Test guild" })
                .click();
            const dialog = page.getByRole("dialog", {
                name: "Канал сообщений",
            });
            const select = dialog.getByRole("combobox");
            const save = dialog.getByRole("button", { name: "Сохранить" });

            //when
            expect(await save.isDisabled()).toBe(true);
            await select.selectOption({ label: "Shared / #music" });
            await save.click();
            await dialog
                .getByText("Настройка уже изменилась.", { exact: false })
                .waitFor();
            expect(await save.isDisabled()).toBe(true);
            await dialog
                .getByRole("button", { name: "Обновить список" })
                .click();
            await select.selectOption(destination);
            await save.click();

            //then
            await dialog.waitFor({ state: "hidden" });
            move("main");
            await page
                .locator('[data-selected-channel="' + channel + '"]')
                .waitFor();
            const expected = {
                body: { channelId: destination, version },
                csrf: true,
            };

            expect(submissions).toEqual([expected, expected]);
            expect(auth!.playback.controls.starts).toBe(0);
        });

        it("should_drop_the_selected_room_when_the_bot_is_removed_and_show_setup_after_installation", async () => {
            //given
            const move = liveRoom();
            const page = await context.newPage();

            onTestFinished(() => page.close());
            move("main");
            await page.goto(origin + "/auth/discord");
            await page
                .locator(`[data-selected-channel="${channel}"]`)
                .waitFor();
            let installed = false;

            await page.route("**/api/guilds", async (route) => {
                const state = installed
                    ? { setupRequired: true }
                    : { inviteClientId: "567890123456789012" };

                await route.fulfill({
                    json: {
                        guilds: [{ id: guild, name: "Test guild", ...state }],
                    },
                });
            });

            //when
            move("outside");
            const invite = page.getByRole("link", {
                name: "Добавить бота на сервер Test guild",
            });

            await invite.waitFor();

            //then
            expect(await page.locator(".player-deck").count()).toBe(0);
            expect(await invite.getAttribute("href")).toBe(
                `https://discord.com/oauth2/authorize?client_id=567890123456789012&scope=bot&permissions=3148800&guild_id=${guild}&disable_guild_select=true`,
            );
            installed = true;
            move("main");
            await page
                .getByText("Требуется настройка", { exact: true })
                .waitFor();
            expect(await invite.count()).toBe(0);
            expect(await page.locator("[data-guild-id]").count()).toBe(0);
            expect(auth!.playback.controls.starts).toBe(0);
        }, 25_000);

        it("should_follow_join_move_leave_and_return_without_restarting_music", async () => {
            //given
            const move = liveRoom();
            const page = await context.newPage();

            onTestFinished(() => page.close());
            await page.goto(origin + "/auth/discord");
            await page
                .getByText(/^Войдите в голосовой канал Discord/)
                .waitFor();
            const main = page.locator(`[data-selected-channel="${channel}"]`);
            const other = page.locator(
                '[data-selected-channel="345678901234567890"]',
            );
            const pause = page.getByRole("button", {
                name: "Пауза",
                exact: true,
            });

            //when
            move("main");
            await main.waitFor();
            expect(auth!.playback.controls.starts).toBe(0);
            await startFixtureTrack(page);
            await page.locator('[data-playback-state="playing"]').waitFor();
            await addItems(page, 1);
            await page.locator(".queue-row").first().waitFor();
            const initial = auth!.playback.sessions.read(guild)!;

            move("other");
            await other.waitFor();
            await page
                .getByText(/^Музыка играет в канале „Main voice“/)
                .waitFor();

            //then
            expect(await pause.isEnabled()).toBe(false);
            expect(
                await page
                    .getByRole("button", { name: "Остановить", exact: true })
                    .isEnabled(),
            ).toBe(false);
            expect(
                await page
                    .getByRole("button", { name: /^Удалить трек 1:/ })
                    .isEnabled(),
            ).toBe(false);
            await page.locator(`[data-channel-id="${channel}"]`).click();
            expect(await pause.isEnabled()).toBe(false);
            move("outside");
            await page.locator('[data-selected-channel=""]').waitFor();
            expect(await pause.isEnabled()).toBe(false);
            auth!.controls.voiceAccess = false;
            move("other");
            await other.waitFor();
            await page
                .getByText(
                    "Для управления подключитесь к голосовому каналу бота.",
                    { exact: true },
                )
                .waitFor();
            expect(
                await page.locator(".player-deck").innerText(),
            ).not.toContain("Main voice");
            auth!.controls.voiceAccess = true;
            move("main");
            await main.waitFor();
            await pause.click();
            await page.locator('[data-playback-state="paused"]').waitFor();
            expect(auth!.playback.sessions.read(guild)).toMatchObject({
                sessionId: initial.sessionId,
                currentItemId: initial.currentItemId,
                upcoming: initial.upcoming,
            });
            expect(auth!.playback.controls.starts).toBe(1);
            expect(auth!.playback.controls.stops).toBe(0);
        }, 25_000);

        it("should_retry_a_denied_playback_read_on_return_to_an_accessible_room", async () => {
            //given
            const move = liveRoom();
            const page = await context.newPage();

            onTestFinished(() => page.close());
            auth!.playback.controls.read = false;
            move("other");
            await page.goto(origin + "/auth/discord");
            await page
                .getByText(
                    "Доступ к этому каналу больше не подтверждён. Обновите доступ.",
                    { exact: true },
                )
                .waitFor();

            //when
            auth!.playback.controls.read = true;
            move("main");

            //then
            await page
                .locator(`[data-selected-channel="${channel}"]`)
                .waitFor();
            await page
                .getByText("Музыка пока не играет", { exact: true })
                .waitFor();
            await vi.waitFor(async () =>
                expect(
                    await page
                        .getByRole("button", {
                            name: "Добавить музыку",
                            exact: true,
                        })
                        .isEnabled(),
                ).toBe(true),
            );
            expect(auth!.playback.controls.starts).toBe(0);
        }, 25_000);
        it("should_ignore_an_old_directory_result_after_a_second_voice_move", async () => {
            //given
            const move = liveRoom();
            const page = await context.newPage();
            const started = deferred<undefined>();
            const release = deferred<undefined>();
            const finished = deferred<undefined>();

            onTestFinished(() => {
                release.resolve(undefined);

                return page.close();
            });
            await page.goto(origin + "/auth/discord");
            await page
                .getByText(/^Войдите в голосовой канал Discord/)
                .waitFor();
            await page.route(
                "**/api/guilds",
                async (route) => {
                    const response = await route.fetch();

                    started.resolve(undefined);
                    await release.promise;

                    try {
                        await route.fulfill({ response });
                    } finally {
                        finished.resolve(undefined);
                    }
                },
                { times: 1 },
            );

            //when
            move("main");
            await started.promise;
            move("other");
            const selected = page.locator(
                '[data-selected-channel="345678901234567890"]',
            );

            await selected.waitFor();
            release.resolve(undefined);
            await finished.promise;

            //then
            expect(await selected.isVisible()).toBe(true);
            expect(auth!.playback.controls.starts).toBe(0);
        }, 25_000);
        it("should_recheck_current_voice_after_a_lost_notification_connection", async () => {
            //given
            const move = liveRoom();
            const page = await context.newPage();
            const first = deferred<undefined>();
            const disconnect = deferred<undefined>();

            onTestFinished(() => {
                disconnect.resolve(undefined);

                return page.close();
            });
            await page.route(
                "**/api/session/voice",
                async (route) => {
                    first.resolve(undefined);
                    await disconnect.promise;
                    await route.abort();
                },
                { times: 1 },
            );
            await page.goto(origin + "/auth/discord");
            await page
                .getByText(/^Войдите в голосовой канал Discord/)
                .waitFor();
            await first.promise;

            //when
            move("main");
            disconnect.resolve(undefined);
            await page
                .locator(`[data-selected-channel="${channel}"]`)
                .waitFor();

            //then
            expect(auth!.controls.guildReads).toBe(2);
            expect(auth!.playback.controls.starts).toBe(0);
        }, 25_000);

        async function openRoom() {
            auth!.reset();
            await context.clearCookies();
            const page = await context.newPage();

            onTestFinished(() => page.close());
            await page.goto(origin);

            return page;
        }

        it("should_open_directly_on_the_current_track_when_each_restore_read_is_delayed", async () => {
            //given
            await context.clearCookies();
            const page = await openQueue();

            onTestFinished(() => page.close());
            await page
                .locator('.queue-empty [data-mood="listening"]')
                .waitFor();
            await addItems(page, 1);
            const title = await page.locator(".track-title").innerText();
            const starts = auth!.playback.controls.starts;
            const gates = [
                "session",
                "guilds",
                "guilds/" + guild + "/playback",
            ].map((path) => ({
                path,
                requested: deferred<undefined>(),
                release: deferred<undefined>(),
            }));

            for (const gate of gates) {
                onTestFinished(() => gate.release.resolve(undefined));
                await page.route(`**/api/${gate.path}`, async (route) => {
                    gate.requested.resolve(undefined);
                    await gate.release.promise;
                    await route.continue();
                });
            }

            //when
            await page.reload({ waitUntil: "domcontentloaded" });
            const opening = page.locator(".workspace-opening");
            const position = await opening.boundingBox();

            expect(position).not.toBeNull();
            await page.emulateMedia({ reducedMotion: "no-preference" });
            expect(
                await opening
                    .locator(".welcome-record")
                    .evaluate(
                        (node) =>
                            getComputedStyle(node, "::before").animationName,
                    ),
            ).toBe("music-loading");

            for (const gate of gates) {
                await gate.requested.promise;
                expect(await opening.boundingBox()).toEqual(position);
                expect(await page.locator(".room-panel").isVisible()).toBe(
                    false,
                );
                expect(
                    await page
                        .locator(
                            ".workspace-welcome, .account-link, .playback-card",
                        )
                        .count(),
                ).toBe(0);
                gate.release.resolve(undefined);
            }

            //then
            await page
                .getByText("Трек воспроизводится", { exact: true })
                .waitFor();
            expect(await opening.count()).toBe(0);
            expect(await page.locator(".track-title").innerText()).toBe(title);
            expect(await page.locator(".queue-row").count()).toBe(1);
            expect(
                await page.locator(".room-panel-heading .music-mascot").count(),
            ).toBe(1);
            expect(
                await page.locator(".playback-card .music-mascot").count(),
            ).toBe(0);
            expect(auth!.playback.controls.starts).toBe(starts);
        }, 25_000);
        it("should_reveal_access_and_retry_after_the_first_playback_read_fails", async () => {
            //given
            const page = await openRoom();
            const path = `**/api/guilds/${guild}/playback`;

            await page.route(path, (route) => route.fulfill({ status: 503 }), {
                times: 1,
            });

            //when
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .click();
            await page.getByText(/^Связь потеряна\. Состояние/).waitFor();

            //then
            expect(
                await page
                    .locator(
                        ".workspace-opening, .workspace-welcome, .track-title",
                    )
                    .count(),
            ).toBe(0);
            expect(await page.locator(".room-panel").isVisible()).toBe(true);
            await page.locator('[data-playback-state="idle"]').waitFor();
            await page.locator('.empty-player [data-mood="curious"]').waitFor();
            expect(auth!.playback.controls.starts).toBe(0);
        }, 25_000);
        it("should_resolve_the_room_with_one_oauth_read_per_page_load", async () => {
            //given
            const page = await openRoom();

            auth!.controls.failGuildReadAt = 2;
            //when
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .click();
            await page
                .locator(
                    '.room-tree [data-selected-channel], .room-tree [aria-label="Повторить загрузку каналов"]',
                )
                .first()
                .waitFor();

            //then
            expect(auth!.controls.guildReads).toBe(1);
            await page
                .locator(`[data-selected-channel="${channel}"]`)
                .waitFor();
            auth!.controls.failGuildReadAt = 3;
            await page.reload();
            await page
                .locator(`[data-selected-channel="${channel}"]`)
                .waitFor();
            expect(auth!.controls.guildReads).toBe(2);
            expect(auth!.playback.controls.starts).toBe(0);
        }, 25_000);
        it.each([false, true])(
            "should_select_only_a_unique_server_without_starting_playback_when_ambiguous_is_%s",
            async (ambiguous) => {
                //given
                const page = await openRoom();
                const reads: string[] = [];
                const writes: string[] = [];
                const selected = page.locator(
                    `[data-selected-guild="${guild}"] [aria-expanded="true"][data-guild-id="${guild}"]`,
                );
                const current = page.locator(
                    `[data-channel-id="${channel}"][aria-pressed="true"]`,
                );

                page.on("request", (request) => {
                    const path = new URL(request.url()).pathname;

                    if (path.endsWith("/voice-channels")) {
                        reads.push(path);
                    }

                    if (request.method() === "POST") {
                        writes.push(path);
                    }
                });
                await page.route("**/api/guilds", async (route) => {
                    const response = await route.fetch();
                    const data = await response.json();

                    data.guilds.unshift({
                        id: "987654321098765432",
                        name: "Other guild",
                        hasCurrentVoice: ambiguous,
                    });
                    await route.fulfill({ response, json: data });
                });
                //when
                await page
                    .getByRole("link", { name: "Войти через Discord" })
                    .click();

                if (ambiguous) {
                    await page.locator('[data-selected-guild=""]').waitFor();
                    expect(reads).toEqual([]);
                    await selectGuild(page, guild);
                }

                //then
                await selected.waitFor();
                await current
                    .locator(".voice-faces .account-avatar")
                    .first()
                    .waitFor();
                expect(
                    await current.getAttribute("aria-description"),
                ).toContain("Вы здесь");
                await page.locator('[data-playback-state="idle"]').waitFor();
                const path = `/api/guilds/${guild}/voice-channels`;

                expect(reads).toEqual(ambiguous ? [path] : []);
                await page.reload();

                if (ambiguous) {
                    await page.locator('[data-selected-guild=""]').waitFor();
                    expect(reads).toEqual([path]);
                } else {
                    await current.waitFor();
                    await page
                        .locator('[data-playback-state="idle"]')
                        .waitFor();
                    expect(reads).toEqual([]);
                }

                expect(writes).toEqual([]);
                expect(auth!.playback.controls.starts).toBe(0);
            },
            25_000,
        );
        it("should_offer_manual_selection_then_detect_voice_when_access_is_refreshed", async () => {
            //given
            const page = await openRoom();

            auth!.controls.inVoice = false;
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .click();
            await page
                .getByText(/^Войдите в голосовой канал Discord/)
                .waitFor();
            expect(
                await page.locator('[data-mood="curious"]').isVisible(),
            ).toBe(true);
            await page.locator('[data-selected-guild=""]').waitFor();
            await selectGuild(page, guild);
            await page.locator('[data-selected-channel=""]').waitFor();
            await selectChannel(page, channel);
            await selectGuild(page, "");

            //when
            auth!.controls.inVoice = true;
            await page.getByRole("button", { name: "Обновить доступ" }).click();

            //then
            await page
                .locator(`[data-selected-channel="${channel}"]`)
                .waitFor();
            await selectChannel(page, "");
            await page.locator('[data-selected-channel=""]').waitFor();
            expect(auth!.playback.controls.starts).toBe(0);
        }, 25_000);
        it("should_leave_channel_unselected_when_user_leaves_after_guild_read", async () => {
            //given
            const page = await openRoom();

            auth!.controls.beforeVoiceRead = () => {
                auth!.controls.inVoice = false;
            };
            //when
            await page
                .getByRole("link", { name: "Войти через Discord" })
                .click();

            //then
            await page.locator('[data-selected-channel=""]').waitFor();
            const node = page.locator(`[data-channel-id="${channel}"]`);

            expect(await node.getAttribute("aria-pressed")).toBe("false");
            expect(await node.innerText()).not.toContain("Вы здесь");
            expect(await node.locator(".voice-faces").count()).toBe(0);
            expect(auth!.playback.controls.starts).toBe(0);
        }, 25_000);
    });
    it("should_sign_in_browse_fresh_access_and_log_out_across_tabs_when_browser_uses_real_routes", async () => {
        //given
        auth!.reset();
        await context.clearCookies();
        const page = await context.newPage();

        await page.goto(origin);
        //when
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await page.getByText("Test listener", { exact: true }).waitFor();
        await selectGuild(page, sessionRequest.guildId);
        await selectChannel(page, sessionRequest.voiceChannelId);
        //then
        expect(page.url()).toBe(`${origin}/`);
        expect(await page.evaluate(() => document.cookie)).not.toContain(
            "dm_session",
        );
        expect(
            (await context.cookies(origin)).find(
                (cookie) => cookie.name === "dm_session",
            ),
        ).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });
        expect(
            await page
                .getByLabel("Голосовой канал", { exact: true })
                .getAttribute("data-selected-channel"),
        ).toBe(sessionRequest.voiceChannelId);
        await mkdir(screenshotDirectory, { recursive: true });
        await page.screenshot({
            path: join(screenshotDirectory, "auth-desktop.png"),
            fullPage: true,
        });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({
            path: join(screenshotDirectory, "auth-mobile.png"),
            fullPage: true,
        });
        expect(
            await page.evaluate(
                () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
        ).toBe(true);
        await page.setViewportSize({ width: 1440, height: 1000 });
        auth!.controls.voiceAccess = false;
        await page.getByRole("button", { name: "Обновить доступ" }).click();
        await selectGuild(page, sessionRequest.guildId);
        await page
            .getByText("Доступных голосовых каналов нет.", { exact: true })
            .waitFor();
        const second = await context.newPage();

        await second.goto(origin);
        await second.getByText("Test listener", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Выйти", exact: true }).click();
        await page.getByRole("link", { name: "Войти через Discord" }).waitFor();
        await second.getByRole("button", { name: "Обновить доступ" }).click();
        await second
            .getByRole("link", { name: "Войти через Discord" })
            .waitFor();
        expect(
            await page.getByText("Test listener", { exact: true }).count(),
        ).toBe(0);
        expect(externalRequests).toEqual([]);
        await page.close();
        await second.close();
    });
    it("should_show_empty_access_and_expired_session_when_server_authorization_changes", async () => {
        //given
        auth!.reset();
        await context.clearCookies();
        const page = await context.newPage();

        await page.goto(origin);
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await page.getByText("Test listener", { exact: true }).waitFor();
        //when
        auth!.controls.member = false;
        await page.getByRole("button", { name: "Обновить доступ" }).click();
        //then
        await page
            .getByText("Доступных серверов пока нет.", { exact: true })
            .waitFor();
        expect(await page.locator('[data-mood="quiet"]').isVisible()).toBe(
            true,
        );
        auth!.controls.clockOffset = 3_600_001;
        await page.getByRole("button", { name: "Обновить доступ" }).click();
        await page.getByRole("link", { name: "Войти через Discord" }).waitFor();
        await page.close();
    });
    it("should_recover_from_consent_denial_and_failed_exchange_without_private_values", async () => {
        //given
        auth!.reset();
        await context.clearCookies();
        auth!.controls.decline = true;
        const page = await context.newPage();

        await page.goto(origin);
        //when
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        //then
        await page
            .getByText("Вход отменён. Его можно начать снова.", { exact: true })
            .waitFor();
        expect(auth!.controls.exchanges).toBe(0);
        auth!.controls.decline = false;
        auth!.controls.failExchange = true;
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await page
            .getByText("Не удалось завершить вход. Попробуйте ещё раз.", {
                exact: true,
            })
            .waitFor();
        expect(frontendOutput()).not.toContain("oauth-private");
        expect(await page.content()).not.toContain("oauth-private");
        await page.close();
    });
    it("should_keep_logout_available_when_discord_directory_cannot_be_read", async () => {
        //given
        auth!.reset();
        await context.clearCookies();
        auth!.controls.failDirectory = true;
        const page = await context.newPage();

        await page.goto(origin);
        //when
        await page.getByRole("link", { name: "Войти через Discord" }).click();
        await page
            .getByText("Не удалось обновить доступ. Попробуйте ещё раз.", {
                exact: true,
            })
            .waitFor();
        //then
        await expectNoticeFits(page.locator(".room-access-status"));
        expect(
            await page.getByText("Test listener", { exact: true }).isVisible(),
        ).toBe(true);
        await page.getByRole("button", { name: "Выйти", exact: true }).click();
        await page.getByRole("link", { name: "Войти через Discord" }).waitFor();
        await page.close();
    });
    it("should_hide_callback_code_and_api_identifiers_from_development_logs_when_backend_is_unreachable", async () => {
        //given
        const devFixture = await createWebFixture();
        let dev: Awaited<ReturnType<typeof startWebFixture>> | undefined;

        backend.closeAllConnections();
        await new Promise<void>((resolve, reject) =>
            backend.close((error) => (error ? reject(error) : resolve())),
        );

        try {
            dev = await startWebFixture(
                devFixture,
                {
                    ...isolatedEnvironment(`http://127.0.0.1:${backendPort}`),
                    NODE_ENV: "development",
                },
                "dev",
            );
            //when
            const response = await fetch(
                `${dev.origin}/auth/discord/callback?code=private-development-callback&state=invalid&iss=https%3A%2F%2Fdiscord.com`,
                { redirect: "manual" },
            );

            //then
            expect(response.status).toBe(303);
            expect(response.headers.get("location")).toBe("/?auth=unavailable");
            expect(dev.output()).not.toContain("private-development-callback");
            await checkProxyOutage(dev.origin, backendPort, dev.output);
        } finally {
            try {
                await stopNode(dev?.child, true);

                if (dev) {
                    const address = new URL(dev.origin);
                    const listening = await new Promise<boolean>((resolve) => {
                        const socket = createConnection({
                            host: address.hostname,
                            port: Number(address.port),
                        });

                        socket.once("connect", () => {
                            socket.destroy();
                            resolve(true);
                        });
                        socket.once("error", () => {
                            socket.destroy();
                            resolve(false);
                        });
                    });

                    expect(listening).toBe(false);
                }
            } finally {
                await removeWebFixture(devFixture);
                await new Promise<void>((resolve) =>
                    backend.listen(backendPort, "127.0.0.1", resolve),
                );
            }
        }
    }, 60_000);
    describe("approved player workspace and progressive server import", () => {
        const ids = [
            "abcdefghijk",
            "lmnopqrstuv",
            "zyxwvutsrqp",
            "12345678901",
            "22222222222",
            "33333333333",
            "44444444444",
            "55555555555",
        ];

        async function importSource(page: import("playwright").Page) {
            await page
                .getByLabel("Ссылка на плейлист YouTube", { exact: true })
                .fill(playlistUrl);
            await page
                .getByRole("button", {
                    name: "Добавить плейлист в очередь",
                    exact: true,
                })
                .click();
            await vi.waitFor(
                async () =>
                    expect(
                        await page.locator(".queue-scroll .queue-row").count(),
                    ).toBeGreaterThanOrEqual(3),
                { timeout: 8000 },
            );
        }
        it("should_keep_native_1920_geometry_and_show_six_readable_cards_with_passive_avatar_tooltip", async () => {
            //given
            const plan = youtubePlan("playlist", ids);
            const page = await openVisual({
                youtube: new YoutubeLibrary(async () => plan),
            });

            await page.setViewportSize({ width: 1920, height: 1080 });
            //when
            await importSource(page);
            await vi.waitFor(async () =>
                expect(
                    await page.locator(".queue-scroll .queue-row").count(),
                ).toBe(8),
            );
            const geometry = await page.evaluate(() => {
                const box = (selector: string) =>
                    document.querySelector(selector)!.getBoundingClientRect();
                const stage = box(".visualization-stage");
                const scroll = box(".queue-scroll");
                const rows = [
                    ...document.querySelectorAll(".queue-scroll .queue-row"),
                ];

                return {
                    stage: [stage.width, stage.height],
                    header: box(".topbar").top,
                    footer: box(".app-footer").bottom,
                    cards: rows.filter((node) => {
                        const rect = node.getBoundingClientRect();

                        return (
                            rect.top >= scroll.top &&
                            rect.bottom <= scroll.bottom
                        );
                    }).length,
                    font: getComputedStyle(
                        document.querySelector(".queue-title")!,
                    ).fontSize,
                    overflow: document.documentElement.scrollWidth > innerWidth,
                };
            });

            //then
            expect(geometry.stage).toEqual([968, 536]);
            expect(geometry.header).toBe(0);
            expect(geometry.footer).toBe(1080);
            expect(geometry.cards).toBeGreaterThanOrEqual(6);
            expect(geometry.font).toBe("18px");
            expect(geometry.overflow).toBe(false);
            expect(
                await page
                    .getByRole("button", {
                        name: "Добавить в очередь",
                        exact: true,
                    })
                    .count(),
            ).toBe(0);
            const participant = page
                .locator(".queue-row .participant-name")
                .first();

            await participant.hover();
            const tip = page.locator(".participant-tooltip");

            await tip.waitFor();
            expect(await tip.locator(".account-avatar").count()).toBe(1);
            expect(
                await tip.evaluate((node) => ({
                    pointer: getComputedStyle(node).pointerEvents,
                    height: node.getBoundingClientRect().height,
                })),
            ).toEqual({ pointer: "none", height: 46 });
            expect(await tip.textContent()).not.toContain(
                sessionRequest.actorId,
            );
            await participant.press("Escape");
            expect(await tip.count()).toBe(0);
            await mkdir(screenshotDirectory, { recursive: true });
            await page.screenshot({
                path: join(
                    screenshotDirectory,
                    "approved-player-1920x1080.png",
                ),
            });
        }, 25000);
        it("should_distinguish_playing_a_queue_title_from_opening_the_video_and_channel", async () => {
            //given
            const plan = youtubePlan("playlist", ids);
            const sourceChannelId = `UC${"x".repeat(22)}`;
            const youtube = new YoutubeLibrary(async () => ({
                ...plan,
                tracks: plan.tracks.map((track, index) => ({
                    ...track,
                    viewCount: index === 0 ? 1245201 : -1,
                    likeCount: index === 0 ? 0 : 0.5,
                    sourceChannelId:
                        index === 0
                            ? sourceChannelId
                            : "https://invalid.example/",
                })),
            }));
            const page = await openVisual({ youtube });

            await importSource(page);
            const row = page.locator(".queue-scroll .queue-row").first();
            const title = row.locator(".queue-title");
            const summary = page.locator(".track-summary");
            const source = row.getByRole("link", {
                name: /^Открыть на YouTube/,
            });

            //when
            await source.hover();
            const tip = page.getByRole("tooltip", {
                name: "Открыть на YouTube",
                exact: true,
            });
            const bounds = await source.boundingBox();
            const grip = await row.locator(".queue-grip").boundingBox();
            const remove = await row
                .getByRole("button", { name: /^Удалить трек/ })
                .boundingBox();
            const hint = await tip.boundingBox();

            //then
            expect(await row.locator("details").count()).toBe(0);
            expect(await source.getAttribute("href")).toBe(
                "https://www.youtube.com/watch?v=abcdefghijk",
            );
            expect(await source.getAttribute("target")).toBe("_blank");
            expect(await source.getAttribute("rel")).toBe(
                "noopener noreferrer",
            );
            expect(bounds!.x).toBe(grip!.x);
            expect(bounds!.y).toBeGreaterThan(grip!.y + grip!.height);
            expect(bounds!.x + bounds!.width).toBeLessThan(remove!.x);
            expect(hint!.x + hint!.width).toBeLessThan(bounds!.x);
            await page.keyboard.press("Escape");

            //when
            await title.hover();

            //then
            expect(await page.getByRole("tooltip").textContent()).toBe(
                "Включить сейчас в Discord: YouTube track 1",
            );
            expect(await row.locator(".artist-link").getAttribute("href")).toBe(
                `https://www.youtube.com/channel/${sourceChannelId}`,
            );
            expect(
                await page.locator(".queue-scroll .artist-link").count(),
            ).toBe(1);

            //when
            try {
                await page
                    .getByRole("button", { name: "English", exact: true })
                    .click();
                await row
                    .getByRole("link", { name: /^Open on YouTube/ })
                    .waitFor();
                await title.focus();
                await page
                    .getByRole("tooltip")
                    .filter({ hasText: "Play now in Discord: YouTube track 1" })
                    .waitFor();
                await title.press("Enter");
                await summary.locator(".video-link").waitFor();

                //then
                expect(
                    await summary.locator(".video-link").getAttribute("href"),
                ).toBe("https://www.youtube.com/watch?v=abcdefghijk");
                expect(
                    await summary.locator(".artist-link").getAttribute("href"),
                ).toBe(`https://www.youtube.com/channel/${sourceChannelId}`);
                const titleMetrics = await summary
                    .locator(".track-title")
                    .evaluate((node) => {
                        const style = getComputedStyle(node);

                        return (
                            parseFloat(style.lineHeight) /
                            parseFloat(style.fontSize)
                        );
                    });

                expect(titleMetrics).toBeGreaterThanOrEqual(1.35);
                expect(await summary.innerText()).not.toContain("https://");
                expect(await summary.getByRole("link").count()).toBe(2);
                const video = summary.locator(".video-link");
                const views = summary.getByRole("img", {
                    name: "Video views: 1,245,201",
                });

                expect(await video.textContent()).toBe("");
                expect(await video.boundingBox()).toMatchObject({
                    width: 36,
                    height: 36,
                });
                expect(await views.innerText()).toBe("1.2M");
                expect(
                    await summary
                        .getByRole("img", { name: "Video likes: 0" })
                        .innerText(),
                ).toBe("0");

                await video.focus();
                const tooltip = page
                    .getByRole("tooltip")
                    .filter({ hasText: "Open on YouTube" });

                await tooltip.waitFor();
                await video.press("Escape");
                await tooltip.waitFor({ state: "hidden" });

                for (const link of await summary.getByRole("link").all()) {
                    expect(await link.getAttribute("target")).toBe("_blank");
                    expect(await link.getAttribute("rel")).toBe(
                        "noopener noreferrer",
                    );
                }
            } finally {
                await page.evaluate(() =>
                    localStorage.removeItem("discord-music:locale:v1"),
                );
            }
        }, 25_000);
        it("should_reflow_controls_and_keep_the_contributor_visible_when_text_size_doubles", async () => {
            //given
            const plan = youtubePlan("playlist", ids);
            const page = await openVisual({
                youtube: new YoutubeLibrary(async () => plan),
            });

            await importSource(page);
            await page.setViewportSize({ width: 320, height: 800 });

            //when
            for (const language of ["English", "Русский"]) {
                await page
                    .getByRole("button", { name: language, exact: true })
                    .click();

                for (const scale of [1, 2]) {
                    const layout = await measureWorkspaceText(page, scale);

                    //then
                    expect(layout).toEqual({
                        titleSize: 18 * scale,
                        visibleName: true,
                        clipped: [],
                        overlapping: [],
                    });
                }
            }
        }, 25_000);
        it("should_keep_the_queue_still_on_a_playlist_link_error_with_double_text", async () => {
            //given
            const page = await openVisual({ noCanvas: true });
            const feedback = page.locator(".playlist-feedback");
            const link = page.locator(".playlist-preview input[type=url]");

            await page.setViewportSize({ width: 320, height: 800 });
            await page.evaluate(() => {
                document.documentElement.style.fontSize = "200%";
            });
            await page.route("**/playlist-preview", (route) =>
                route.fulfill({
                    status: 400,
                    json: { error: { code: "INVALID_PLAYLIST_URL" } },
                }),
            );
            await page.locator(".playlist-auto-add input").uncheck();
            await link.fill(playlistUrl);
            const before = (await feedback.boundingBox())!.height;

            //when
            await link.press("Enter");
            await feedback.getByText(/YouTube/).waitFor();

            //then
            await checkBothLanguages(page, async () => {
                await expectNoticeFits(feedback);
                expect((await feedback.boundingBox())!.height).toBe(before);
            });
        });
        it("should_animate_pointer_slot_cancel_with_escape_and_activate_selected_card_from_pause", async () => {
            //given
            const plan = youtubePlan("playlist", ids.slice(0, 4));
            const page = await openVisual({
                youtube: new YoutubeLibrary(async () => plan),
            });

            await page.setViewportSize({ width: 1920, height: 1080 });
            await importSource(page);
            await vi.waitFor(async () =>
                expect(
                    await page.locator(".queue-scroll .queue-row").count(),
                ).toBe(4),
            );
            const before = auth!.playback.sessions.read(
                sessionRequest.guildId,
            )!;
            const row = (id: string) => page.locator(`[data-item-id="${id}"]`);
            const handle = row(before.upcoming[2]!.itemId).locator(
                ".queue-grip",
            );
            const source = (await handle.boundingBox())!;
            const target = (await row(
                before.upcoming[0]!.itemId,
            ).boundingBox())!;

            //when
            await page.mouse.move(source.x + 12, source.y + 12);
            await page.mouse.down();
            await page.mouse.move(target.x + 70, target.y + 5, { steps: 12 });
            await page.locator(".queue-drag-ghost").waitFor();

            //then
            expect(await page.locator(".queue-drag-slot").count()).toBe(1);
            const ghost = page.locator(".queue-drag-ghost");

            expect(
                await ghost.evaluate((card) => {
                    const box = card.getBoundingClientRect();
                    const layer = card.parentElement!.getBoundingClientRect();
                    const inside = (inner: DOMRect, outer: DOMRect) =>
                        inner.left >= outer.left - 1 &&
                        inner.top >= outer.top - 1 &&
                        inner.right <= outer.right + 1 &&
                        inner.bottom <= outer.bottom + 1;

                    return (
                        inside(box, layer) &&
                        [
                            ...card.querySelectorAll(
                                ".queue-title, .queue-artist, .queue-contributor, .video-link",
                            ),
                        ].every((node) =>
                            inside(node.getBoundingClientRect(), box),
                        )
                    );
                }),
            ).toBe(true);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!
                    .queueVersion,
            ).toBe(before.queueVersion);
            //when
            await page.keyboard.press("Escape");
            await page.mouse.up();

            //then
            expect(await page.locator(".queue-drag-ghost").count()).toBe(0);
            const stage = (await page
                .locator(".visualization-stage")
                .boundingBox())!;

            await handle.hover();
            await page.mouse.down();
            await ghost.waitFor();
            await page.mouse.move(stage.x + stage.width / 2, stage.y + 12);
            await ghost.waitFor({ state: "detached" });
            await page.mouse.up();
            expect(
                await page
                    .locator(".queue-drag-layer, .queue-drag-slot")
                    .count(),
            ).toBe(0);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!
                    .queueVersion,
            ).toBe(before.queueVersion);
            await page
                .getByRole("button", { name: "Пауза", exact: true })
                .click();
            await page.locator('[data-playback-state="paused"]').waitFor();
            //when
            await row(before.upcoming[2]!.itemId)
                .locator(".queue-play")
                .click();
            await vi.waitFor(() =>
                expect(
                    auth!.playback.sessions.read(sessionRequest.guildId)!
                        .currentItemId,
                ).toBe(before.upcoming[2]!.itemId),
            );

            //then
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!.state,
            ).toBe("playing");
            expect(
                auth!.playback.sessions
                    .read(sessionRequest.guildId)!
                    .upcoming.map((item) => item.itemId),
            ).toEqual(
                before.upcoming
                    .filter((_, index) => index !== 2)
                    .map((item) => item.itemId),
            );
        }, 25000);
        it("should_cancel_a_move_outside_the_queue_only_after_the_top_layer_closes", async () => {
            //given
            const page = await openVisual();

            await addItems(page, 4);
            const handle = page.locator(".queue-scroll .queue-grip").first();
            const controls = page.locator(".queue-move");
            const history = page.locator(".history-button button");
            const dialog = page.locator(".queue-history-dialog");
            const palette = page.locator(".visualization-settings");
            const link = page.locator(".playlist-preview input[type=url]");
            const version = () =>
                auth!.playback.sessions.read(sessionRequest.guildId)!
                    .queueVersion;
            const before = version();

            //when
            await handle.hover();
            await page
                .getByRole("tooltip")
                .filter({ hasText: "нажмите пробел" })
                .waitFor();
            await handle.press("Space");
            await page.keyboard.press("ArrowDown");
            await controls.getByText("Esc", { exact: true }).waitFor();
            await history.click();
            await dialog.locator("h3:focus").waitFor();

            //then
            expect(await dialog.getByRole("tooltip").count()).toBe(0);
            await page.keyboard.press("Tab");
            await dialog
                .getByRole("tooltip", { name: "Закрыть историю" })
                .waitFor();
            await page.keyboard.press("Escape");
            await dialog.waitFor({ state: "hidden" });
            expect(await controls.isVisible()).toBe(true);
            expect(
                await history.evaluate(
                    (node) => node === document.activeElement,
                ),
            ).toBe(true);
            expect(await history.getAttribute("aria-describedby")).toBeNull();
            await history.click();
            await dialog
                .getByRole("button", { name: "Закрыть историю" })
                .click();
            await dialog.waitFor({ state: "hidden" });
            expect(await history.getAttribute("aria-describedby")).toBeNull();
            expect(
                await history.evaluate(
                    (node) => getComputedStyle(node).outlineStyle,
                ),
            ).toBe("none");
            await history.hover();
            await page
                .getByRole("tooltip", { name: "История и отчёт добавления" })
                .waitFor();
            await page
                .getByRole("button", { name: "Цвет визуализации", exact: true })
                .click();
            await palette.waitFor();
            await page.keyboard.press("Escape");
            await palette.waitFor({ state: "hidden" });
            expect(await controls.isVisible()).toBe(true);
            await link.fill("ab");
            await page.keyboard.press("ArrowLeft");
            await page.keyboard.press("Space");
            expect(await link.inputValue()).toBe("a b");
            await page.keyboard.press("Escape");
            await controls.waitFor({ state: "hidden" });
            expect(
                await link.evaluate((node) => node === document.activeElement),
            ).toBe(true);
            expect(version()).toBe(before);
        }, 25000);

        it("should_keep_an_edited_position_when_imports_append_more_occurrences", async () => {
            //given
            const page = await openVisual();
            const ids = () =>
                auth!.playback.sessions
                    .read(sessionRequest.guildId)!
                    .upcoming.map((item) => item.itemId);

            await addItems(page, 3);
            const [first, second, third] = ids();
            const edit = page.locator(`[data-item-id="${first}"] .queue-edit`);
            const bar = page.locator(".queue-move");

            //when
            await edit.click();
            await bar.locator(".move-last").click();
            await bar.getByText("Позиция 3 из 3").waitFor();
            await addItems(page, 1);
            await bar.getByText("Позиция 3 из 4").waitFor();
            await addItems(page, 2);
            const appended = ids().slice(3);

            //then
            await bar.getByText("Позиция 3 из 6").waitFor();
            expect(ids()[0]).toBe(first);
            await bar.locator(".move-confirm").click();
            await vi.waitFor(
                () =>
                    expect(ids()).toEqual([second, third, first, ...appended]),
                { timeout: 5000 },
            );
            await page
                .locator(`[data-item-id="${first}"][data-recent-move]`)
                .waitFor();
            await page.locator(".queue-edit:focus").waitFor();
            expect(
                await edit.evaluate((node) => node === document.activeElement),
            ).toBe(true);
        }, 25000);

        it("should_keep_space_from_scrolling_while_a_card_activation_is_pending", async () => {
            //given
            const page = await openVisual();
            const gate = deferred<void>();
            const list = page.locator(".queue-scroll");
            const title = list.locator(".queue-title").first();
            let calls = 0;

            await addItems(page, 20);
            await page.route("**/playback/*/activate", async (route) => {
                calls++;
                await gate.promise;
                await route.continue();
            });

            //when
            try {
                await title.click();
                await page.locator(".queue-scroll:focus").waitFor();
                await vi.waitFor(() => expect(calls).toBe(1));
                await page.keyboard.press("Space");
                await list.evaluate((node) => (node as HTMLElement).blur());
                await page.keyboard.press("Space");

                //then
                expect(
                    await page.evaluate(() => {
                        const event = new KeyboardEvent("keydown", {
                            key: " ",
                            bubbles: true,
                            cancelable: true,
                        });

                        document.body.dispatchEvent(event);

                        return event.defaultPrevented;
                    }),
                ).toBe(true);
                expect(await list.evaluate((node) => node.scrollTop)).toBe(0);
                expect(calls).toBe(1);
            } finally {
                gate.resolve();
            }

            await list.locator(".queue-title:focus").waitFor();
        }, 25000);

        it("should_not_page_through_the_queue_with_space_on_the_list", async () => {
            //given
            const page = await openVisual();

            await addItems(page, 20);
            const list = page.locator(".queue-scroll");
            const grip = list.locator(".queue-grip").first();
            const pressSpace = async () => {
                await list.focus();

                return list.evaluate((node) => {
                    const event = new KeyboardEvent("keydown", {
                        key: " ",
                        code: "Space",
                        bubbles: true,
                        cancelable: true,
                    });

                    node.dispatchEvent(event);

                    return event.defaultPrevented;
                });
            };

            //when
            expect(await pressSpace()).toBe(true);
            await page.keyboard.press("Space");
            await grip.press("Space");
            await page.locator(".queue-move").waitFor();

            //then
            expect(await pressSpace()).toBe(true);
            await page.keyboard.press("Space");
            await page.keyboard.press("Escape");
            await page.locator(".queue-move").waitFor({ state: "hidden" });
            expect(await list.evaluate((node) => node.scrollTop)).toBe(0);
        }, 25000);

        it("should_keep_the_keyboard_move_visible_and_return_to_the_same_occurrence", async () => {
            //given
            const page = await openVisual();

            await page.setViewportSize({ width: 1920, height: 1080 });
            await addItems(page, 35);
            const queue = () =>
                auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming;
            const id = queue()[0]!.itemId;
            const handle = page.locator(`[data-move-id="${id}"]`);
            const position = () =>
                handle.evaluate((node) => {
                    const item = node.closest<HTMLElement>(".queue-row")!;
                    const row = item.getBoundingClientRect();
                    const list = item
                        .closest(".queue-scroll")!
                        .getBoundingClientRect();

                    return node === document.activeElement &&
                        row.top >= list.top - 1 &&
                        row.bottom <= list.bottom + 1
                        ? Number(item.style.order)
                        : null;
                });

            //when
            await handle.focus();
            await page.keyboard.press("Space");
            await page.keyboard.press("End");

            //then
            await vi.waitFor(async () => expect(await position()).toBe(34));
            expect(queue()[0]!.itemId).toBe(id);
            await page.keyboard.press("ArrowUp");
            expect(await position()).toBe(33);
            await page.keyboard.press("Home");
            expect(await position()).toBe(0);
            await page.keyboard.press("End");
            await page.keyboard.press("Escape");
            await page.locator(".queue-move").waitFor({ state: "hidden" });
            expect(await position()).toBe(0);
            expect(queue()[0]!.itemId).toBe(id);
            await page.keyboard.press("Enter");
            await page.keyboard.press("End");
            await page.keyboard.press("Enter");
            await vi.waitFor(
                async () => {
                    expect(queue().at(-1)!.itemId).toBe(id);
                    expect(await handle.getAttribute("aria-pressed")).toBe(
                        "false",
                    );
                    expect(await position()).toBe(34);
                },
                { timeout: 5000 },
            );
        }, 25000);

        it("should_leave_focus_on_the_list_when_clicking_cancel_in_the_position_editor", async () => {
            //given
            const page = await openVisual();

            await page.setViewportSize({ width: 1920, height: 1080 });
            await addItems(page, 19);
            const list = page.locator(".queue-scroll");
            const edit = list.locator(".queue-edit").first();
            const highlighted = list.locator("[data-recent-move]");
            const first = await list
                .locator("[data-item-id]")
                .first()
                .getAttribute("data-item-id");
            const bar = page.locator(".queue-move");
            const version = () =>
                auth!.playback.sessions.read(sessionRequest.guildId)!
                    .queueVersion;
            const before = version();

            //when
            await edit.click();
            await bar.locator(".move-cancel").click();
            await bar.waitFor({ state: "hidden" });

            //then
            await highlighted.waitFor();
            expect(await highlighted.getAttribute("data-item-id")).toBe(first);
            expect(
                await list.evaluate((node) => node === document.activeElement),
            ).toBe(true);
            expect(await edit.getAttribute("aria-describedby")).toBeNull();
            expect(
                await edit.evaluate(
                    (node) => getComputedStyle(node).outlineStyle,
                ),
            ).toBe("none");
            await page.keyboard.press("Space");
            expect(await bar.isVisible()).toBe(false);
            expect(await list.evaluate((node) => node.scrollTop)).toBe(0);
            await edit.hover();
            await page
                .getByRole("tooltip")
                .filter({ hasText: "Изменить позицию в очереди" })
                .waitFor();
            await edit.click();
            expect(await highlighted.count()).toBe(0);
            await page.keyboard.press("End");
            await bar.getByText("Позиция 19 из 19").waitFor();
            await bar.locator(".move-cancel").click();
            await bar.waitFor({ state: "hidden" });
            expect(
                await list.evaluate(
                    (node) =>
                        node.scrollTop > 0 &&
                        node.scrollTop + node.clientHeight >=
                            node.scrollHeight - 1,
                ),
            ).toBe(true);
            expect(
                await list
                    .locator(".queue-row-actions button[aria-describedby]")
                    .count(),
            ).toBe(0);
            await edit.click();
            await page.keyboard.press("Escape");
            await bar.waitFor({ state: "hidden" });
            await highlighted.waitFor();
            expect(
                await edit.evaluate((node) => node === document.activeElement),
            ).toBe(true);
            await highlighted.waitFor({ state: "detached" });
            expect(version()).toBe(before);
        }, 25000);

        it("should_preview_and_confirm_moves_using_compact_controls_with_shortcuts", async () => {
            //given
            const page = await openVisual();

            await page.setViewportSize({ width: 320, height: 800 });
            await addItems(page, 4);
            const read = () =>
                auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming;
            const id = read()[0]!.itemId;
            const handle = page.locator(`[data-move-id="${id}"]`);
            const bar = page.getByRole("group", { name: "Перемещение трека" });
            const button = (name: string) =>
                bar.getByRole("button", { name, exact: true });
            const last = button("В конец очереди");

            //when
            await handle.press("Enter");
            await last.focus();
            // Deliver the pending focus scroll without moving the button again.
            await page
                .locator("main")
                .dispatchEvent("scroll", { bubbles: false });

            //then
            expect(
                await bar.locator("button[aria-keyshortcuts] svg").count(),
            ).toBe(6);
            expect(
                await bar.evaluate(
                    (element) => element.scrollWidth <= element.clientWidth,
                ),
            ).toBe(true);
            expect(
                await bar
                    .locator("button")
                    .evaluateAll(
                        (buttons) =>
                            new Set(
                                buttons.map(
                                    (button) =>
                                        button.getBoundingClientRect().top,
                                ),
                            ).size,
                    ),
            ).toBe(1);
            await page
                .getByRole("tooltip")
                .filter({ hasText: "В конец очереди" })
                .waitFor();
            expect(await page.locator('[role="tooltip"] kbd').innerText()).toBe(
                "End",
            );
            await page.keyboard.press("Enter");
            await bar.getByText("Позиция 4 из 4").waitFor();
            expect(await last.getAttribute("aria-disabled")).toBe("true");
            await button("На позицию выше").click();
            await bar.getByText("Позиция 3 из 4").waitFor();
            expect(read()[0]!.itemId).toBe(id);
            await button("Отменить перемещение").press("Enter");
            await bar.waitFor({ state: "hidden" });
            expect(
                await handle.evaluate(
                    (node) => node === document.activeElement,
                ),
            ).toBe(true);
            await page.keyboard.press("Space");
            await button("На позицию ниже").click();
            await button("Подтвердить перемещение").click();
            await vi.waitFor(() => expect(read()[1]!.itemId).toBe(id), {
                timeout: 5000,
            });
        }, 25000);

        it("should_focus_the_neighbour_or_empty_queue_after_playing_a_card", async () => {
            //given
            const page = await openVisual();

            await addItems(page, 3);
            const list = page.locator(".queue-scroll");
            const items = list.locator(".queue-row");
            const first = await items.first().getAttribute("data-item-id");
            const last = await items.last().getAttribute("data-item-id");
            const focused = () =>
                page.evaluate(() => {
                    const node = document.activeElement!;

                    return [
                        node
                            .closest(".queue-row")
                            ?.getAttribute("data-item-id") ?? null,
                        node.matches(
                            ".queue-title, .queue-play, .queue-scroll",
                        ),
                    ];
                });

            //when
            await items.nth(1).locator(".queue-title").focus();
            await page.keyboard.press("Enter");

            //then
            await vi.waitFor(
                async () => {
                    expect(await items.count()).toBe(2);
                    expect(await focused()).toEqual([last, true]);
                },
                { timeout: 5000 },
            );
            await items.last().locator(".queue-play").focus();
            await page.keyboard.press("Enter");
            await vi.waitFor(
                async () => {
                    expect(await items.count()).toBe(1);
                    expect(await focused()).toEqual([first, true]);
                    expect(
                        await list.locator(".queue-play:focus").count(),
                    ).toBe(1);
                },
                { timeout: 5000 },
            );
            await page.keyboard.press("Enter");
            await vi.waitFor(
                async () => {
                    expect(await items.count()).toBe(0);
                    expect(await list.locator(".queue-empty").isVisible()).toBe(
                        true,
                    );
                    expect(
                        await list.evaluate(
                            (node) => node === document.activeElement,
                        ),
                    ).toBe(true);
                },
                { timeout: 5000 },
            );
        }, 25000);

        it("should_scroll_the_queue_gradually_when_dragging_near_an_edge_or_using_the_wheel", async () => {
            //given
            const page = await openVisual();

            await page.setViewportSize({ width: 1920, height: 943 });
            await addItems(page, 16);
            const viewport = page.locator(".queue-scroll");
            const box = (await viewport.boundingBox())!;
            const scroll = () =>
                viewport.evaluate((element) => element.scrollTop);

            await viewport.locator(".queue-grip").nth(2).hover();
            await page.mouse.down();
            await page.locator(".queue-drag-ghost").waitFor();

            //when
            const samples = await viewport.evaluate(async (element) => {
                for (let index = 0; index < 5; index++) {
                    element.dispatchEvent(
                        new WheelEvent("wheel", {
                            deltaY: 120,
                            bubbles: true,
                            cancelable: true,
                        }),
                    );
                }

                const positions = [element.scrollTop];

                for (let index = 0; index < 8; index++) {
                    await new Promise(requestAnimationFrame);
                    positions.push(element.scrollTop);
                }

                return positions;
            });

            //then
            expect(samples[0]).toBe(0);
            expect(new Set(samples).size).toBeGreaterThan(2);
            expect(Math.max(...samples)).toBeLessThanOrEqual(88);
            await vi.waitFor(async () => expect(await scroll()).toBe(88), {
                timeout: 4000,
            });
            const reverse = await viewport.evaluate(async (element) => {
                const wheel = (deltaY: number) =>
                    element.dispatchEvent(
                        new WheelEvent("wheel", {
                            deltaY,
                            bubbles: true,
                            cancelable: true,
                        }),
                    );

                wheel(600);

                for (let index = 0; index < 3; index++) {
                    await new Promise(requestAnimationFrame);
                }

                const before = element.scrollTop;

                wheel(-120);
                await new Promise(requestAnimationFrame);

                return { before, after: element.scrollTop };
            });

            expect(reverse.before).toBeGreaterThan(88);
            expect(reverse.after).toBeLessThan(reverse.before);
            await vi.waitFor(async () =>
                expect(await scroll()).toBe(reverse.before - 88),
            );
            const starting = await scroll();

            await page.mouse.move(
                box.x + box.width / 2,
                box.y + box.height - 10,
            );
            await vi.waitFor(async () =>
                expect(await scroll()).toBeGreaterThan(starting + 20),
            );
            const lower = await scroll();

            await page.mouse.move(box.x + box.width / 2, box.y + 10);
            await vi.waitFor(async () =>
                expect(await scroll()).toBeLessThan(lower),
            );
            expect(
                await page.locator("main").evaluate((node) => node.scrollTop),
            ).toBe(0);
            await page.keyboard.press("Escape");
            await page.mouse.up();
        }, 25000);
        it("should_show_the_server_deadline_and_replay_the_last_item_without_a_new_session", async () => {
            //given
            const page = await openVisual({});
            const read = () =>
                auth!.playback.sessions.read(sessionRequest.guildId)!;
            const initial = read();

            //when
            auth!.playback.runs[0]!.result.resolve({
                outcome: "completed",
                cleanupComplete: true,
            });
            await page.locator('[data-playback-state="waiting"]').waitFor();
            const clock = page.getByRole("timer");

            //then
            expect(await clock.innerText()).toMatch(/^(2:00|1:5\d)$/);
            await page
                .getByRole("button", { name: "Включить плейлист", exact: true })
                .waitFor();
            expect(
                await page
                    .getByRole("button", { name: "Сыграть снова", exact: true })
                    .isEnabled(),
            ).toBe(true);
            expect(
                await page
                    .getByRole("button", { name: "Остановить", exact: true })
                    .isEnabled(),
            ).toBe(true);
            await page
                .getByRole("button", { name: "История и отчёт добавления" })
                .click();
            await page.getByRole("button", { name: /^Сыграть снова:/ }).click();
            await page.locator('[data-playback-state="playing"]').waitFor();
            expect(await clock.count()).toBe(0);
            expect(read().sessionId).toBe(initial.sessionId);
            expect(read().currentItemId).not.toBe(initial.currentItemId);
            expect(read().history).toMatchObject([
                { itemId: initial.currentItemId, outcome: "completed" },
            ]);
        }, 25000);
        it("should_fit_two_lines_of_attribution_without_moving_playback_controls", async () => {
            //given
            const page = await openVisual(
                {},
                {
                    ...sessionTrack,
                    attribution:
                        "YouTube: Artist — Track (Official Lyric Video)\nhttps://www.youtube.com/watch?v=abcdefghijk",
                },
            );
            const details = page.locator(".track-attribution > summary");
            const actions = page.locator(".playback-actions");
            const progress = page.locator(".playback-progress-slot");

            for (const width of [1920, 1366, 390]) {
                await page.setViewportSize({ width, height: 945 });
                const controls = await actions.boundingBox();
                const timeline = await progress.boundingBox();

                //when
                await details.click();

                //then
                await expectNoticeFits(page.locator(".track-summary"));
                await expectNoticeFits(page.locator(".playback-feedback"));
                expect(await actions.boundingBox()).toEqual(controls);
                expect(await progress.boundingBox()).toEqual(timeline);
                await details.click();
            }
        }, 25000);
        it("should_keep_the_deck_and_history_geometry_stable_and_replay_completed_tracks", async () => {
            //given
            const page = await openVisual(
                {},
                {
                    ...sessionTrack,
                    title: "SABATON – Templars (Official Lyric Video) ".repeat(
                        4,
                    ),
                    attribution: "Full attribution ".repeat(40),
                },
            );

            await page.setViewportSize({ width: 1920, height: 943 });
            await addItems(page, 2);
            const summary = page.locator(".track-summary");
            const summaryOverflow = () =>
                summary.evaluate(
                    (node) => node.scrollHeight - node.clientHeight,
                );

            expect(await summaryOverflow()).toBe(0);
            const read = () =>
                auth!.playback.sessions.read(sessionRequest.guildId)!;
            const deck = page.locator(".player-deck");
            const geometry = () =>
                deck.evaluate((node) => {
                    const box = (selector: string) =>
                        node
                            .querySelector(selector)!
                            .getBoundingClientRect()
                            .toJSON();

                    return {
                        overflowX: node.scrollWidth - node.clientWidth,
                        overflowY: node.scrollHeight - node.clientHeight,
                        stage: box(".visualization-stage"),
                        progress: box(".playback-progress-slot"),
                        controls: box(".playback-actions"),
                    };
                });
            const opening = await geometry();
            const openHistory = () =>
                page
                    .getByRole("button", { name: "История и отчёт добавления" })
                    .click();
            const dialog = page.getByRole("dialog", {
                name: "История и отчёт добавления",
            });

            //when
            await page.locator(".track-attribution > summary").click();
            expect(await summaryOverflow()).toBeGreaterThan(0);
            await page
                .getByRole("button", { name: "Пауза", exact: true })
                .click();
            await page.locator('[data-playback-state="paused"]').waitFor();

            //then
            expect(opening).toMatchObject({ overflowX: 0, overflowY: 0 });
            expect(await geometry()).toEqual(opening);
            await page
                .getByRole("button", { name: "Продолжить", exact: true })
                .click();
            await page.locator('[data-playback-state="playing"]').waitFor();
            await openHistory();
            await dialog.getByText("Предыдущих треков пока нет.").waitFor();
            await dialog
                .locator('.history-empty [data-mood="quiet"]')
                .waitFor();
            const historyBox = await dialog.boundingBox();

            await dialog
                .getByRole("button", { name: "Не добавлено (0)" })
                .click();
            await dialog.getByText("Добавлений пока нет.").waitFor();
            await dialog
                .locator('.history-empty [data-mood="curious"]')
                .waitFor();
            expect(await dialog.boundingBox()).toEqual(historyBox);
            await dialog.getByRole("button", { name: "Ранее (0/20)" }).click();
            const first = read().currentItemId;

            auth!.playback.runs[0]!.result.resolve({
                outcome: "completed",
                cleanupComplete: true,
            });
            const replay = dialog.getByRole("button", {
                name: /^Сыграть снова:/,
            });

            await replay.waitFor();
            expect(await dialog.locator(".history-empty").count()).toBe(0);
            expect(await dialog.boundingBox()).toEqual(historyBox);
            const beforeReplay = read();

            //when
            await replay.click();
            await vi.waitFor(() =>
                expect(read().currentItemId).not.toBe(
                    beforeReplay.currentItemId,
                ),
            );
            await page.locator('[data-playback-state="playing"]').waitFor();

            //then
            expect(read().currentItemId).not.toBe(first);
            expect(read().sessionId).toBe(beforeReplay.sessionId);
            expect(read().upcoming).toEqual(beforeReplay.upcoming);
            expect(read().history[0]).toMatchObject({
                itemId: first,
                outcome: "completed",
            });
            expect(await geometry()).toEqual(opening);
            await page
                .getByRole("button", { name: "Остановить", exact: true })
                .click();
            await page.locator('[data-playback-state="stopped"]').waitFor();
            await openHistory();
            await replay.click();
            await page.locator('[data-playback-state="playing"]').waitFor();
            expect(read().sessionId).not.toBe(beforeReplay.sessionId);

            await vi.waitFor(async () =>
                expect(
                    await page
                        .getByRole("button", { name: "Пауза", exact: true })
                        .isEnabled(),
                ).toBe(true),
            );
            const source = await page.waitForFunction(() =>
                [...window.visualTest.sources].find(
                    (item) => item.readyState === EventSource.OPEN,
                ),
            );

            await page.route(
                `**/api/guilds/${sessionRequest.guildId}/playback`,
                (route) => route.fulfill({ status: 503 }),
            );
            await source.evaluate((stream) =>
                stream?.dispatchEvent(new Event("error")),
            );
            await source.dispose();
            await page.getByText(/^Связь потеряна\. Состояние/).waitFor();
            expect(await geometry()).toEqual(opening);
        }, 25000);
        it("should_keep_verifying_and_adding_after_browser_page_closes_and_restore_report_on_reopen", async () => {
            //given
            const plan = youtubePlan("playlist", ids.slice(0, 6));
            const remaining = deferred<void>();
            const library = new YoutubeLibrary(
                async () => plan,
                Date.now,
                async (track, signal) => {
                    if (plan.tracks.indexOf(track) >= 3) {
                        await new Promise<void>((resolve, reject) => {
                            const abort = () => reject(signal.reason);

                            signal.addEventListener("abort", abort, {
                                once: true,
                            });
                            void remaining.promise
                                .then(resolve)
                                .finally(() =>
                                    signal.removeEventListener("abort", abort),
                                );

                            if (signal.aborted) {
                                abort();
                            }
                        });
                    }
                },
            );
            const page = await openVisual({ youtube: library });

            await importSource(page);
            expect(
                auth!.playback.sessions.read(sessionRequest.guildId)!.upcoming,
            ).toHaveLength(3);
            //when
            await page.close();
            remaining.resolve();
            await vi.waitFor(() =>
                expect(
                    auth!.playback.sessions.read(sessionRequest.guildId)!
                        .upcoming,
                ).toHaveLength(6),
            );
            const reopened = await context.newPage();

            onTestFinished(() => reopened.close());
            await reopened.goto(origin);
            await selectGuild(reopened, sessionRequest.guildId);
            await selectChannel(reopened, sessionRequest.voiceChannelId);
            //then
            await reopened
                .getByText("Добавлено: 6. Не добавлено: 0.", { exact: true })
                .waitFor();
            expect(auth!.playback.controls.starts).toBe(1);
            expect(
                await reopened.locator(".queue-scroll .queue-row").count(),
            ).toBe(6);
        }, 25000);
    });
});
