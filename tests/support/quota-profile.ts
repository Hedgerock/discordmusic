import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { Page } from "playwright";
import { expect } from "vitest";

import { YoutubeDataUsage } from "@discordmusic/adapters/diagnostics/youtube-data-usage.js";
import type { createBrowserOAuth } from "./browser-oauth.js";
import { deferred, sessionTrack } from "./session-fixture.js";
import { screenshotDirectory } from "./web-fixture.js";

const path = "/api/session/youtube-quota";

async function checkBackgroundReads(page: Page, usage: YoutubeDataUsage) {
    const dialog = page.locator(".quota-dialog");
    const refresh = dialog.getByRole("button", { name: "Обновить показания" });
    const pending = deferred<void>();
    const release = deferred<void>();
    const before = await dialog.boundingBox();
    const observed = await dialog.locator(".quota-update").textContent();
    let active = 0;

    // Hold a background read past another interval, even as usage grows.
    await page.route("**" + path, async (route) => {
        active++;
        pending.resolve();
        await release.promise;
        await route.continue();
    });
    await page.clock.fastForward(5_100);
    await pending.promise;

    try {
        for (let index = 0; index < 2_628; index++) {
            usage.observe("videos.list")()(null);
        }

        await page.clock.fastForward(6_000);
        await refresh.evaluate((button) =>
            (button as HTMLButtonElement).click(),
        );
        expect(active).toBe(1);
        expect(await dialog.innerText()).toContain("2 ед.");
        expect(await dialog.locator(".quota-update").textContent()).toBe(
            observed,
        );
        expect(await dialog.boundingBox()).toEqual(before);
    } finally {
        release.resolve();
    }

    await dialog.getByText(/26,3\s?%/).waitFor();
    await page.unroute("**" + path);
    expect(await dialog.boundingBox()).toEqual(before);
    expect(await dialog.getByRole("meter").getAttribute("aria-valuenow")).toBe(
        "2630",
    );
    await dialog.screenshot({
        animations: "disabled",
        path: join(screenshotDirectory, "quota-active.png"),
    });
    const filled = await dialog
        .getByRole("meter")
        .evaluate(
            (node) =>
                node.firstElementChild!.getBoundingClientRect().width /
                node.getBoundingClientRect().width,
        );

    expect(filled).toBeCloseTo(0.263, 2);

    // A temporary error keeps the last dated reading. Recovery needs no click.
    await page.route("**" + path, (route) => route.fulfill({ status: 503 }), {
        times: 1,
    });
    await page.clock.fastForward(5_100);
    await dialog.getByText("Сбой обновления").waitFor();
    expect(await dialog.innerText()).toMatch(/26,3\s?%/);
    expect(await dialog.boundingBox()).toEqual(before);
    usage.observe("videos.list")()(null);
    await page.clock.fastForward(15_100);
    await dialog.getByText(/26,31\s?%/).waitFor();
    expect(await dialog.getByText("Автообновление").isVisible()).toBe(true);
}

async function checkQuotaLimits(page: Page) {
    const dialog = page.locator(".quota-dialog");
    const refresh = dialog.getByRole("button", { name: "Refresh usage" });
    const meter = dialog.getByRole("meter");

    for (const limit of [null, 2_000]) {
        await page.route(
            "**" + path,
            async (route) => {
                const response = await route.fetch();
                const sample = await response.json();

                await route.fulfill({
                    response,
                    json: { ...sample, configuredDailyLimit: limit },
                });
            },
            { times: 1 },
        );
        await refresh.click();

        if (limit === null) {
            await dialog.getByText(/Not set/).waitFor();
            expect(await meter.count()).toBe(0);
            expect(await dialog.innerText()).not.toContain("%");
        } else {
            await dialog.getByText("131.6%").waitFor();
            expect(await meter.getAttribute("aria-valuenow")).toBe("2000");
            expect(await meter.getAttribute("aria-valuemax")).toBe("2000");
        }

        expect(await dialog.getByText("2,632 units").isVisible()).toBe(true);
    }
}

export async function checkQuotaProfile(
    page: Page,
    origin: string,
    auth: Awaited<ReturnType<typeof createBrowserOAuth>>,
) {
    //given
    const usage = new YoutubeDataUsage(10_000);
    const shield = page.getByRole("button", {
        name: "Суперадминистратор · Квота YouTube",
    });
    const dialog = page.locator(".quota-dialog");
    const login = page.getByRole("link", { name: "Войти через Discord" });
    let reads = 0;

    auth.reset(sessionTrack, {
        quota: usage,
        playlistPreview: () => Promise.reject(),
    });

    usage.observe("playlistItems.list")()(null);
    usage.observe("videos.list")()(null);
    await page.clock.install();

    page.on("request", (request) => {
        if (new URL(request.url()).pathname === path) {
            reads++;
        }
    });
    await page.setViewportSize({ width: 1920, height: 945 });
    await page.goto(origin);
    await login.click();
    await shield.waitFor();
    await page.locator(".platforms").waitFor();
    expect(reads).toBe(0);
    await mkdir(screenshotDirectory, { recursive: true });
    const panel = await page.locator(".room-panel").boundingBox();

    await page.screenshot({
        path: join(screenshotDirectory, "quota-profile.png"),
        clip: { ...panel!, height: 193 },
    });

    //when
    await shield.click();
    await dialog.getByText("2 ед.").waitFor();
    expect(await dialog.innerText()).toMatch(/0,02\s?%/);
    await dialog.screenshot({
        path: join(screenshotDirectory, "quota-dialog.png"),
    });

    //then
    expect(reads).toBe(1);
    expect(await dialog.innerText()).toMatch(/10\s?000/);
    expect(await page.locator(".quota-dialog h2:focus").count()).toBe(1);
    await checkBackgroundReads(page, usage);
    usage.observe("videos.list")()(null);
    await dialog.getByRole("button", { name: "Обновить показания" }).click();
    await dialog.getByText(/26,32\s?%/).waitFor();
    expect(reads).toBe(5);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.clock.fastForward(10_000);
    expect(reads).toBe(5);
    expect(await dialog.textContent()).not.toContain("26,32");

    //when
    await page.getByRole("button", { name: "English", exact: true }).click();
    await page.setViewportSize({ width: 320, height: 740 });
    const english = page.getByRole("button", {
        name: "Super admin · YouTube quota",
    });

    await english.click();
    await dialog.getByText("2,632 units").waitFor();
    expect(await dialog.innerText()).toContain("26.32%");
    expect(await page.locator(".action-tooltip:visible").count()).toBe(0);
    await dialog.screenshot({
        path: join(screenshotDirectory, "quota-mobile.png"),
    });

    //then
    expect(
        await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    expect(
        await page
            .locator(".account-profile")
            .evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    await checkQuotaLimits(page);
    await page.mouse.click(2, 2);
    await dialog.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("button", { name: "Русский", exact: true }).click();

    // A new quota day invalidates the prior reading even on a failed refresh.
    await page.route("**" + path, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        const nextResetAt = new Date(
            Date.parse(data.measuredAt) + 100,
        ).toISOString();

        await route.fulfill({ response, json: { ...data, nextResetAt } });
    });
    await shield.click();
    await dialog.getByText(/Начались новые сутки/).waitFor();
    expect(await dialog.locator("strong").count()).toBe(0);
    await page.unroute("**" + path);

    //when
    await page.route("**" + path, async (route) => {
        await route.fulfill({
            status: 503,
            json: { error: { code: "AUTH_UNAVAILABLE" } },
        });
    });
    await dialog.getByRole("button", { name: "Обновить показания" }).click();
    await dialog.getByText(/Не удалось получить показания/).waitFor();
    expect(await dialog.textContent()).not.toContain("26,32");
    await dialog
        .getByRole("button", { name: "Закрыть сведения о квоте" })
        .click();
    await page.unroute("**" + path);
    await page.getByRole("button", { name: "Выйти", exact: true }).click();
    await login.waitFor();
    expect(await shield.count()).toBe(0);
    await login.click();
    const pending = deferred<void>();
    const release = deferred<void>();
    const complete = deferred<void>();

    await page.route("**" + path, async (route) => {
        const response = await route.fetch();

        pending.resolve();
        await release.promise;
        await route.fulfill({ response });
        complete.resolve();
    });
    await shield.click();
    await pending.promise;

    try {
        auth.reset();
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await login.waitFor();
        await login.click();
        await page.locator(".platforms").waitFor();
    } finally {
        release.resolve();
    }

    await complete.promise;

    //then
    expect(await shield.count()).toBe(0);
    expect(await dialog.count()).toBe(0);
    expect(reads).toBe(11);
}
