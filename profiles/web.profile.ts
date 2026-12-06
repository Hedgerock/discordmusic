import type { ChildProcess } from "node:child_process";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import type { Browser, BrowserContext, CDPSession, Page } from "playwright";
import { it } from "vitest";

import { createHttpServer } from "@discordmusic/app/create-http-server.js";
import { createBrowserOAuth } from "../tests/support/browser-oauth.js";
import {
    sessionRequest,
    sessionTrack,
} from "../tests/support/session-fixture.js";
import {
    installVisualMetrics,
    waitForDraws,
} from "../tests/support/visualization-browser.js";
import {
    browserDirectory,
    buildWebFixture,
    createWebFixture,
    isolatedEnvironment,
    removeWebFixture,
    startWebFixture,
    stopNode,
} from "../tests/support/web-fixture.js";
import {
    distribution,
    metadata,
    saveReport,
    setting,
} from "./support/report.js";

declare global {
    interface Window {
        profileTasks: { start: number; duration: number }[];
        profileTaskOverflow: boolean;
    }
}

async function rendererInfo(page: Page) {
    return page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>(
            ".visualization-canvas",
        );
        const gl = canvas?.getContext("webgl2");

        if (!gl) {
            return null;
        }

        const extension = gl.getExtension("WEBGL_debug_renderer_info");

        return {
            vendor: String(
                gl.getParameter(
                    extension ? extension.UNMASKED_VENDOR_WEBGL : gl.VENDOR,
                ),
            ),
            renderer: String(
                gl.getParameter(
                    extension ? extension.UNMASKED_RENDERER_WEBGL : gl.RENDERER,
                ),
            ),
        };
    });
}

async function windowSample(
    page: Page,
    client: CDPSession,
    milliseconds: number,
    action?: () => Promise<void>,
) {
    const before = (await client.send("Performance.getMetrics")).metrics;
    const start = await page.evaluate(() => {
        window.visualTest.draws = [];
        window.profileTasks = [];
        window.profileTaskOverflow = false;

        return performance.now();
    });
    const hostStarted = performance.now();

    await action?.();
    const actionMs = performance.now() - hostStarted;

    // The explicit fixed window is intentional in a profiler; no performance assertion uses a sleep.
    await page.waitForTimeout(Math.max(0, milliseconds - actionMs));
    const after = (await client.send("Performance.getMetrics")).metrics;
    const observation = await page.evaluate(
        (start) => ({
            elapsedMs: performance.now() - start,
            draws: window.visualTest.draws.filter((draw) => draw.at >= start),
            tasks: window.profileTasks.filter((task) => task.start >= start),
            taskOverflow: window.profileTaskOverflow,
            overflow: document.documentElement.scrollWidth > innerWidth,
        }),
        start,
    );
    const metric = (items: typeof before, name: string) => {
        const value = items.find((metric) => metric.name === name)?.value;

        if (value === undefined || !Number.isFinite(value)) {
            throw new Error(`Missing CDP metric ${name}.`);
        }

        return value;
    };
    const intervalMs = observation.draws
        .slice(1)
        .map((draw, index) => draw.at - observation.draws[index]!.at);
    const timestampSeconds =
        metric(after, "Timestamp") - metric(before, "Timestamp");
    const taskSeconds =
        metric(after, "TaskDuration") - metric(before, "TaskDuration");

    if (
        timestampSeconds <= 0 ||
        taskSeconds < 0 ||
        observation.taskOverflow ||
        observation.draws.length >= 1000 ||
        observation.overflow ||
        observation.draws.some((draw) => draw.width > 1280 || draw.height > 720)
    ) {
        throw new Error("Incomplete or invalid web profile window.");
    }

    return {
        elapsedMs: observation.elapsedMs,
        actionObservedMs: action ? actionMs : null,
        frameCount: observation.draws.length,
        observedModes: [...new Set(observation.draws.map((draw) => draw.mode))],
        drawCallsPerSecond:
            (observation.draws.length * 1000) / observation.elapsedMs,
        frameIntervalMs: distribution(intervalMs),
        rawFrameIntervalsMs: intervalMs,
        buffer: observation.draws.at(-1)
            ? {
                  width: observation.draws.at(-1)!.width,
                  height: observation.draws.at(-1)!.height,
              }
            : null,
        rendererTaskPercent: (taskSeconds / timestampSeconds) * 100,
        jsHeapEndpointMaximumBytes: Math.max(
            metric(before, "JSHeapUsedSize"),
            metric(after, "JSHeapUsedSize"),
        ),
        longTasks: {
            count: observation.tasks.length,
            totalMs: observation.tasks.reduce(
                (sum, task) => sum + task.duration,
                0,
            ),
            durationMs: distribution(
                observation.tasks.map((task) => task.duration),
            ),
        },
    };
}

it("records_serial_production_web_profiles_after_warmup", async () => {
    const repeats = setting("PROFILE_REPEATS", 3, 2, 5);
    const milliseconds = setting("PROFILE_SAMPLE_MS", 3000, 2000, 5000);
    const warmupMs = 1500;
    const channel = process.env.WEB_TEST_BROWSER;

    if (channel && channel !== "chrome" && channel !== "msedge") {
        throw new Error("Unsupported WEB_TEST_BROWSER.");
    }

    const headed = process.env.PROFILE_HEADED === "1";
    const environment = await metadata();
    let backend: Server | undefined;
    let fixture: string | undefined;
    let frontend: ChildProcess | undefined;
    let browser: Browser | undefined;
    let context: BrowserContext | undefined;
    let auth: Awaited<ReturnType<typeof createBrowserOAuth>> | undefined;
    const cases = [];
    let report: Record<string, unknown> | undefined;
    let externalRequests = 0;

    try {
        backend = createHttpServer(
            { isReady: () => true },
            {
                handle: (request, response) =>
                    auth?.handle(request, response) ?? false,
            },
        );
        await new Promise<void>((resolve) =>
            backend!.listen(0, "127.0.0.1", resolve),
        );
        const env = isolatedEnvironment(
            `http://127.0.0.1:${(backend.address() as AddressInfo).port}`,
        );

        fixture = await createWebFixture();
        await buildWebFixture(fixture, env);
        const web = await startWebFixture(fixture, env);

        frontend = web.child;
        auth = await createBrowserOAuth(web.origin);
        process.env.PLAYWRIGHT_BROWSERS_PATH = browserDirectory;
        const { chromium } = await import("playwright");

        browser = await chromium.launch({
            headless: !headed,
            ...(channel ? { channel } : {}),
        });
        const browserVersion = browser.version();
        const browserClient = await browser.newBrowserCDPSession();
        const gpu = (await browserClient.send("SystemInfo.getInfo")).gpu;
        const gpuInfo = {
            devices: gpu.devices.map((device) => ({
                vendorId: device.vendorId,
                deviceId: device.deviceId,
                vendorString: device.vendorString,
                deviceString: device.deviceString,
            })),
            featureStatus: gpu.featureStatus ?? null,
        };

        await browserClient.detach();

        for (const width of [1440, 400, 320]) {
            // Alternate view order across widths; each pair uses the same deterministic input sequence.
            for (const view of width === 400
                ? ["ordinary", "tunnel"]
                : ["tunnel", "ordinary"]) {
                context = await browser.newContext({
                    viewport: { width, height: 1000 },
                    deviceScaleFactor: 3,
                });
                await context.route("**/*", async (route) => {
                    if (
                        new URL(route.request().url()).hostname === "127.0.0.1"
                    ) {
                        await route.continue();
                    } else {
                        externalRequests++;
                        await route.abort();
                    }
                });
                auth.reset(sessionTrack, { visualization: true });
                auth.playback.controls.autoPlaying = true;
                const page = await context.newPage();
                const errors: string[] = [];

                page.on("pageerror", (error) => errors.push(error.name));
                await installVisualMetrics(page);
                await page.addInitScript(() => {
                    window.profileTasks = [];
                    window.profileTaskOverflow = false;
                    new PerformanceObserver((list) => {
                        for (const entry of list.getEntries()) {
                            if (window.profileTasks.length >= 4000) {
                                window.profileTaskOverflow = true;
                            } else {
                                window.profileTasks.push({
                                    start: entry.startTime,
                                    duration: entry.duration,
                                });
                            }
                        }
                    }).observe({ type: "longtask", buffered: false });
                });
                await page.goto(web.origin);
                await page
                    .getByRole("link", { name: "Войти через Discord" })
                    .click();
                await page
                    .getByLabel("Сервер", { exact: true })
                    .selectOption(sessionRequest.guildId);
                await page
                    .getByLabel("Голосовой канал", { exact: true })
                    .selectOption(sessionRequest.voiceChannelId);
                await page
                    .getByRole("button", { name: "Включить трек", exact: true })
                    .click();
                await page.locator('[data-visual-status="ready"]').waitFor();
                await page
                    .getByRole("button", {
                        name: view === "tunnel" ? "Туннель" : "Обычный плеер",
                        exact: true,
                    })
                    .click();
                await waitForDraws(page);
                const renderer = await rendererInfo(page);
                const client = await context.newCDPSession(page);

                await client.send("Performance.enable");
                const runs = [];

                for (let repeat = 0; repeat < repeats; repeat++) {
                    await page.waitForTimeout(warmupMs);
                    const steady = await windowSample(
                        page,
                        client,
                        milliseconds,
                    );

                    if (steady.frameCount < 2) {
                        throw new Error("Web profile has no animated frames.");
                    }

                    const queuedBefore = await page
                        .locator('[aria-label="Следующие треки"] > li')
                        .count();
                    const enqueue = await windowSample(
                        page,
                        client,
                        milliseconds,
                        async () => {
                            await page
                                .getByRole("button", {
                                    name: "Добавить в очередь",
                                    exact: true,
                                })
                                .click();
                            await page.waitForFunction(
                                (expected) =>
                                    document.querySelectorAll(
                                        '[aria-label="Следующие треки"] > li',
                                    ).length === expected,
                                queuedBefore + 1,
                            );
                        },
                    );
                    const resizedWidth = width === 1440 ? 400 : 1440;
                    const resize = await windowSample(
                        page,
                        client,
                        milliseconds,
                        async () => {
                            await page.setViewportSize({
                                width: resizedWidth,
                                height: 1000,
                            });
                        },
                    );

                    if (
                        [steady, enqueue, resize].some(
                            (sample) =>
                                sample.observedModes.length !== 1 ||
                                sample.observedModes[0] !== view,
                        )
                    ) {
                        throw new Error(
                            "Web profile renderer changed or fell back during an active window.",
                        );
                    }

                    await page.setViewportSize({ width, height: 1000 });
                    await page
                        .getByRole("button", { name: "Пауза", exact: true })
                        .click();
                    await page
                        .getByText("Воспроизведение на паузе", { exact: true })
                        .waitFor();
                    await page.waitForTimeout(300);
                    const paused = await windowSample(
                        page,
                        client,
                        milliseconds,
                    );

                    await page
                        .getByRole("button", {
                            name: "Продолжить",
                            exact: true,
                        })
                        .click();
                    await page
                        .getByText("Трек воспроизводится", { exact: true })
                        .waitFor();
                    runs.push({
                        repeat: repeat + 1,
                        steady,
                        enqueue,
                        resize,
                        paused,
                    });
                    console.log(
                        `Web profile ${view} ${width}px ${repeat + 1}/${repeats}.`,
                    );
                }

                if (errors.length || externalRequests) {
                    throw new Error(
                        "Web profile encountered page errors or external requests.",
                    );
                }

                cases.push({
                    view,
                    width,
                    requestedDpr: 3,
                    resizedWidth: width === 1440 ? 400 : 1440,
                    renderer,
                    summary: {
                        steadyRendererTaskPercent: distribution(
                            runs.map((run) => run.steady.rendererTaskPercent),
                        ),
                        steadyFrameP95Ms: distribution(
                            runs.map((run) => run.steady.frameIntervalMs.p95!),
                        ),
                        enqueueObservedMs: distribution(
                            runs.map((run) => run.enqueue.actionObservedMs!),
                        ),
                    },
                    runs,
                });
                await client.detach();
                await context.close();
                context = undefined;
            }
        }

        report = {
            schema: 1,
            kind: "web",
            environment,
            parameters: {
                repeats,
                milliseconds,
                warmupMs,
                browserVersion,
                channel: channel ?? "bundled-chromium",
                headed,
            },
            scope: {
                application:
                    "actual production Next.js and HTTP adapter; fake loopback OAuth/audio feature source",
                frames: "instrumented native draw call intervals; no GPU completion or presented-frame measurement",
                cpu: "CDP renderer task time/window; excludes compositor, GPU, browser and backend process CPU",
                memory: "larger of two CDP JS heap endpoints, not process RSS or a continuous peak",
                gpuLoadMeasured: false,
                longTasks:
                    "Long Tasks API duration >=50 ms; observer and automation add overhead",
                order: "serial view/width cases; repeated steady, enqueue, resize, paused windows; queue grows per repeat",
            },
            gpuInfo,
            cases,
        };
    } finally {
        await context?.close();
        await browser?.close();
        await auth?.close();
        await stopNode(frontend);

        if (backend?.listening) {
            backend.closeAllConnections();
            await new Promise<void>((resolve, reject) =>
                backend!.close((error) => (error ? reject(error) : resolve())),
            );
        }

        if (fixture) {
            await removeWebFixture(fixture);
        }
    }

    if (!report) {
        throw new Error("Web profile incomplete.");
    }

    await saveReport("web", report);
});
