import type { ChildProcess } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Browser, BrowserContext } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHttpServer } from '../../src/app/create-http-server.js';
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
} from '../support/web-fixture.js';

describe('production web page through the actual HTTP adapter', () => {
  let backend: Server;
  let browser: Browser;
  let context: BrowserContext;
  let frontend: ChildProcess | undefined;
  let fixture: string | undefined;
  let origin = '';
  let ready = true;
  let calls = 0;
  let backendPort = 0;
  const externalRequests: string[] = [];

  beforeAll(async () => {
    backend = createHttpServer({
      isReady: () => {
        calls++;
        return ready;
      },
    });
    await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', resolve));
    backendPort = (backend.address() as AddressInfo).port;
    const environment = isolatedEnvironment(`http://127.0.0.1:${backendPort}`);
    fixture = await createWebFixture();
    await buildWebFixture(fixture, environment);
    const web = await startWebFixture(fixture, environment);
    frontend = web.child;
    origin = web.origin;
    process.env.PLAYWRIGHT_BROWSERS_PATH = browserDirectory;
    const { chromium } = await import('playwright');
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.route('**/*', async (route) => {
      if (new URL(route.request().url()).hostname === '127.0.0.1') await route.continue();
      else {
        externalRequests.push(route.request().url());
        await route.abort();
      }
    });
  }, 120_000);

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await stopNode(frontend);
    if (backend?.listening) {
      backend.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        backend.close((error) => (error ? reject(error) : resolve())),
      );
    }
    if (fixture) await removeWebFixture(fixture);
  }, 20_000);

  it('should_follow_actual_backend_readiness_when_user_rechecks_connection', async () => {
    //given
    ready = true;
    const page = await context.newPage();
    //when
    await page.goto(origin);
    await page.getByRole('status').getByText('Сервис готов', { exact: true }).waitFor();
    const before = calls;
    ready = false;
    await page.getByRole('button', { name: 'Проверить снова' }).click();
    //then
    await page.getByRole('status').getByText('Сервис пока не готов', { exact: true }).waitFor();
    expect(calls).toBeGreaterThan(before);
    expect(await page.getByRole('button', { name: 'Проверить снова' }).isEnabled()).toBe(true);
    await mkdir(screenshotDirectory, { recursive: true });
    await page.screenshot({ path: join(screenshotDirectory, 'desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(screenshotDirectory, 'mobile.png'), fullPage: true });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.setViewportSize({ width: 320, height: 740 });
    await page.screenshot({ path: join(screenshotDirectory, 'narrow.png'), fullPage: true });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    expect(externalRequests).toEqual([]);
    await page.close();
  });

  it('should_show_recoverable_failure_when_backend_connection_is_lost', async () => {
    //given
    ready = true;
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByRole('status').getByText('Сервис готов', { exact: true }).waitFor();
    backend.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      backend.close((error) => (error ? reject(error) : resolve())),
    );
    try {
      //when
      await page.getByRole('button', { name: 'Проверить снова' }).click();
      //then
      await page
        .getByRole('status')
        .getByText('Не удалось подключиться', { exact: true })
        .waitFor();
      expect(await page.getByRole('button', { name: 'Проверить снова' }).isEnabled()).toBe(true);
    } finally {
      await new Promise<void>((resolve) => backend.listen(backendPort, '127.0.0.1', resolve));
    }
    await page.getByRole('button', { name: 'Проверить снова' }).click();
    await page.getByRole('status').getByText('Сервис готов', { exact: true }).waitFor();
    await page.close();
  });

  it('should_keep_private_values_out_when_browser_assets_are_built', async () => {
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
    }
    expect(externalRequests).toEqual([]);
  });
});
