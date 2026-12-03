import type { ChildProcess } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import type { Browser, BrowserContext } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHttpServer } from '../../src/app/create-http-server.js';
import { createBrowserOAuth } from '../support/browser-oauth.js';
import { sessionTrack, sessionRequest } from '../support/session-fixture.js';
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
  let auth: Awaited<ReturnType<typeof createBrowserOAuth>> | undefined;
  let frontendOutput = () => '';
  const externalRequests: string[] = [];

  beforeAll(async () => {
    backend = createHttpServer(
      {
        isReady: () => {
          calls++;
          return ready;
        },
      },
      { handle: (request, response) => auth?.handle(request, response) ?? false },
    );
    await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', resolve));
    backendPort = (backend.address() as AddressInfo).port;
    const environment = isolatedEnvironment(`http://127.0.0.1:${backendPort}`);
    fixture = await createWebFixture();
    await buildWebFixture(fixture, environment);
    const web = await startWebFixture(fixture, environment);
    frontend = web.child;
    origin = web.origin;
    frontendOutput = web.output;
    auth = await createBrowserOAuth(origin);
    process.env.PLAYWRIGHT_BROWSERS_PATH = browserDirectory;
    const { chromium } = await import('playwright');
    const channel = process.env.WEB_TEST_BROWSER;
    if (channel && !['chrome', 'msedge'].includes(channel))
      throw new Error('Unsupported WEB_TEST_BROWSER.');
    browser = await chromium.launch({ headless: true, ...(channel ? { channel } : {}) });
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
    await auth?.close();
    await stopNode(frontend);
    if (backend?.listening) {
      backend.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        backend.close((error) => (error ? reject(error) : resolve())),
      );
    }
    if (fixture) await removeWebFixture(fixture);
  }, 20_000);

  it('should_start_and_stop_shared_playback_when_two_tabs_control_the_same_server', async () => {
    //given
    auth!.reset();
    const first = await context.newPage();
    await first.goto(origin);
    await first.getByRole('link', { name: 'Войти через Discord' }).click();
    await first.getByLabel('Сервер', { exact: true }).selectOption(sessionRequest.guildId);
    await first
      .getByLabel('Голосовой канал', { exact: true })
      .selectOption(sessionRequest.voiceChannelId);
    //when
    await first.getByRole('button', { name: 'Включить трек', exact: true }).click();
    await first.getByText('Готовим трек к воспроизведению…', { exact: true }).waitFor();
    const second = await context.newPage();
    await second.goto(origin);
    await second.getByLabel('Сервер', { exact: true }).selectOption(sessionRequest.guildId);
    await second
      .getByLabel('Голосовой канал', { exact: true })
      .selectOption(sessionRequest.voiceChannelId);
    await second.getByText('Готовим трек к воспроизведению…', { exact: true }).waitFor();
    auth!.playback.runs[0]!.state('playing');
    //then
    await first.getByText('Трек воспроизводится', { exact: true }).waitFor();
    await second.getByText('Трек воспроизводится', { exact: true }).waitFor();
    expect(auth!.playback.controls.starts).toBe(1);
    auth!.playback.controls.positionMs = 26_000;
    await first.locator('[data-testid=playback-position]', { hasText: /^0:26$/ }).waitFor();
    const pauseButton = first.getByRole('button', { name: 'Пауза', exact: true });
    await pauseButton.focus();
    await first.keyboard.press('Space');
    await first.getByText('Воспроизведение на паузе', { exact: true }).waitFor();
    await second.getByText('Воспроизведение на паузе', { exact: true }).waitFor();
    auth!.playback.controls.positionMs = 50_000;
    await second.reload();
    await second.getByLabel('Сервер', { exact: true }).selectOption(sessionRequest.guildId);
    await second
      .getByLabel('Голосовой канал', { exact: true })
      .selectOption(sessionRequest.voiceChannelId);
    await second.getByText('Воспроизведение на паузе', { exact: true }).waitFor();
    expect(await second.getByTestId('playback-position').textContent()).toBe('0:26');
    expect(
      await second
        .getByRole('progressbar', { name: 'Позиция воспроизведения' })
        .getAttribute('value'),
    ).toBe('26000');
    await second.getByRole('button', { name: 'Продолжить', exact: true }).click();
    await first.getByText('Трек воспроизводится', { exact: true }).waitFor();
    await second.getByText('Трек воспроизводится', { exact: true }).waitFor();
    await first.locator('[data-testid=playback-position]', { hasText: /^0:50$/ }).waitFor();
    expect(auth!.playback.controls).toMatchObject({ starts: 1, stops: 0, pauses: 1, resumes: 1 });
    await mkdir(screenshotDirectory, { recursive: true });
    await first.screenshot({
      path: join(screenshotDirectory, 'playback-desktop.png'),
      fullPage: true,
    });
    await first.setViewportSize({ width: 320, height: 740 });
    await first.getByText('Источник и атрибуция', { exact: true }).click();
    await first.screenshot({
      path: join(screenshotDirectory, 'playback-narrow.png'),
      fullPage: true,
    });
    expect(
      await first.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await second.getByRole('button', { name: 'Остановить', exact: true }).click();
    await first.getByText('Воспроизведение остановлено', { exact: true }).waitFor();
    await second.getByText('Воспроизведение остановлено', { exact: true }).waitFor();
    expect(auth!.playback.controls.stops).toBe(1);
    expect(externalRequests).toEqual([]);
    await first.close();
    await second.close();
  }, 20_000);

  it('should_keep_full_long_metadata_and_accessible_controls_when_viewport_is_narrow', async () => {
    //given
    const title = 'Длинное название '.repeat(16).slice(0, 256);
    const artist = 'ОченьДлинныйИсполнительБезПробелов'.repeat(10).slice(0, 256);
    auth!.reset({ ...sessionTrack, title, artist });
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByRole('link', { name: 'Войти через Discord' }).click();
    await page.getByLabel('Сервер', { exact: true }).selectOption(sessionRequest.guildId);
    await page
      .getByLabel('Голосовой канал', { exact: true })
      .selectOption(sessionRequest.voiceChannelId);
    const play = page.getByRole('button', { name: 'Включить трек', exact: true });
    await play.waitFor();
    //when & then
    for (const width of [1440, 400, 320]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.locator('.track-title').textContent()).toBe(title);
      expect(await page.locator('.track-artist').textContent()).toBe(artist);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
    }
    await play.focus();
    expect(await play.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('solid');
    expect(await play.locator('svg').getAttribute('aria-hidden')).toBe('true');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await play.hover();
    expect(await play.evaluate((element) => getComputedStyle(element).transform)).toBe('none');
    await mkdir(screenshotDirectory, { recursive: true });
    await page.screenshot({
      path: join(screenshotDirectory, 'player-long-metadata.png'),
      fullPage: true,
    });
    await page.close();
  }, 20_000);

  it('should_recover_confirmed_pause_without_repeating_command_when_response_is_lost', async () => {
    //given
    auth!.reset();
    auth!.playback.controls.autoPlaying = true;
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByRole('link', { name: 'Войти через Discord' }).click();
    await page.getByLabel('Сервер', { exact: true }).selectOption(sessionRequest.guildId);
    await page
      .getByLabel('Голосовой канал', { exact: true })
      .selectOption(sessionRequest.voiceChannelId);
    await page.getByRole('button', { name: 'Включить трек', exact: true }).click();
    await page.getByText('Трек воспроизводится', { exact: true }).waitFor();
    let commands = 0;
    await page.route('**/playback/*/pause', async (route) => {
      commands++;
      await route.fetch();
      await route.abort();
    });
    //when
    await page.getByRole('button', { name: 'Пауза', exact: true }).click();
    //then
    await page.getByText('Воспроизведение на паузе', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Продолжить', exact: true }).waitFor();
    expect(commands).toBe(1);
    expect(auth!.playback.controls.pauses).toBe(1);
    await page.getByRole('button', { name: 'Остановить', exact: true }).click();
    await page.getByText('Воспроизведение остановлено', { exact: true }).waitFor();
    await page.close();
  }, 20_000);

  it('should_read_state_without_replaying_command_when_start_response_is_lost', async () => {
    //given
    auth!.reset();
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByRole('link', { name: 'Войти через Discord' }).click();
    await page.getByLabel('Сервер', { exact: true }).selectOption(sessionRequest.guildId);
    await page
      .getByLabel('Голосовой канал', { exact: true })
      .selectOption(sessionRequest.voiceChannelId);
    let commands = 0;
    await page.route(`**/api/guilds/${sessionRequest.guildId}/playback`, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      commands++;
      await route.fetch();
      await route.abort();
    });
    //when
    await page.getByRole('button', { name: 'Включить трек', exact: true }).click();
    //then
    await page
      .getByText('Состояние обновлено после потери ответа. Повторная команда не отправлялась.', {
        exact: true,
      })
      .waitFor();
    await page.getByText('Готовим трек к воспроизведению…', { exact: true }).waitFor();
    expect(commands).toBe(1);
    expect(auth!.playback.controls.starts).toBe(1);
    expect(
      await page.getByRole('button', { name: 'Включить трек', exact: true }).isDisabled(),
    ).toBe(true);
    await page.close();
  }, 15_000);

  it('should_show_source_error_and_block_restart_when_cleanup_is_unconfirmed', async () => {
    //given
    auth!.reset();
    auth!.playback.controls.sourceFailure = true;
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByRole('link', { name: 'Войти через Discord' }).click();
    await page.getByLabel('Сервер', { exact: true }).selectOption(sessionRequest.guildId);
    await page
      .getByLabel('Голосовой канал', { exact: true })
      .selectOption(sessionRequest.voiceChannelId);
    //when
    await page.getByRole('button', { name: 'Включить трек', exact: true }).click();
    //then
    await page.getByText('Источник трека временно недоступен.', { exact: true }).waitFor();
    expect(auth!.playback.sessions.read(sessionRequest.guildId)?.cleanupComplete).toBe(true);
    auth!.playback.controls.sourceFailure = false;
    auth!.playback.controls.cleanupComplete = false;
    await page.getByRole('button', { name: 'Включить трек', exact: true }).click();
    await page.getByText('Готовим трек к воспроизведению…', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Остановить', exact: true }).click();
    await page
      .getByText('Новый запуск заблокирован до проверки очистки и перезапуска backend.', {
        exact: true,
      })
      .waitFor();
    expect(
      await page.getByRole('button', { name: 'Включить трек', exact: true }).isDisabled(),
    ).toBe(true);
    await page.close();
  }, 15_000);

  it('should_explain_revoked_read_access_without_stopping_music', async () => {
    //given
    auth!.reset();
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByRole('link', { name: 'Войти через Discord' }).click();
    await page.getByLabel('Сервер', { exact: true }).selectOption(sessionRequest.guildId);
    await page
      .getByLabel('Голосовой канал', { exact: true })
      .selectOption(sessionRequest.voiceChannelId);
    await page.getByRole('button', { name: 'Включить трек', exact: true }).click();
    await page.getByText('Готовим трек к воспроизведению…', { exact: true }).waitFor();
    //when
    auth!.playback.controls.read = false;
    auth!.playback.runs[0]!.state('playing');
    //then
    await page
      .getByText('Доступ к этому каналу больше не подтверждён. Обновите доступ.', { exact: true })
      .waitFor();
    expect(await page.getByRole('button', { name: 'Остановить', exact: true }).isDisabled()).toBe(
      true,
    );
    expect(auth!.playback.controls.starts).toBe(1);
    expect(auth!.playback.controls.stops).toBe(0);
    expect(auth!.playback.sessions.read(sessionRequest.guildId)?.state).toBe('playing');
    await page.close();
  }, 15_000);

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
      const callback = await fetch(
        `${origin}/auth/discord/callback?code=private-callback-on-failed-proxy&state=invalid&iss=https%3A%2F%2Fdiscord.com`,
        { redirect: 'manual' },
      );
      expect(callback.status).toBe(303);
      expect(callback.headers.get('location')).toBe('/?auth=unavailable');
      expect(frontendOutput()).not.toContain('private-callback-on-failed-proxy');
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
  it('should_sign_in_browse_fresh_access_and_log_out_across_tabs_when_browser_uses_real_routes', async () => {
    //given
    auth!.reset();
    await context.clearCookies();
    const page = await context.newPage();
    await page.goto(origin);
    //when
    await page.getByRole('link', { name: 'Войти через Discord' }).click();
    await page.getByText('Test listener', { exact: true }).waitFor();
    await page.getByLabel('Сервер', { exact: true }).selectOption(sessionRequest.guildId);
    await page
      .getByLabel('Голосовой канал', { exact: true })
      .selectOption(sessionRequest.voiceChannelId);
    //then
    expect(page.url()).toBe(`${origin}/`);
    expect(await page.evaluate(() => document.cookie)).not.toContain('dm_session');
    expect(
      (await context.cookies(origin)).find((cookie) => cookie.name === 'dm_session'),
    ).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(await page.getByLabel('Голосовой канал', { exact: true }).inputValue()).toBe(
      sessionRequest.voiceChannelId,
    );
    await mkdir(screenshotDirectory, { recursive: true });
    await page.screenshot({ path: join(screenshotDirectory, 'auth-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(screenshotDirectory, 'auth-mobile.png'), fullPage: true });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    auth!.controls.voiceAccess = false;
    await page.getByRole('button', { name: 'Обновить доступ' }).click();
    await page.getByLabel('Сервер', { exact: true }).selectOption(sessionRequest.guildId);
    await page.getByText('Доступных голосовых каналов нет.', { exact: true }).waitFor();
    const second = await context.newPage();
    await second.goto(origin);
    await second.getByText('Test listener', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Выйти', exact: true }).click();
    await page.getByRole('link', { name: 'Войти через Discord' }).waitFor();
    await second.getByRole('button', { name: 'Обновить доступ' }).click();
    await second.getByRole('link', { name: 'Войти через Discord' }).waitFor();
    expect(await page.getByText('Test listener', { exact: true }).count()).toBe(0);
    expect(externalRequests).toEqual([]);
    await page.close();
    await second.close();
  });
  it('should_show_empty_access_and_expired_session_when_server_authorization_changes', async () => {
    //given
    auth!.reset();
    await context.clearCookies();
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByRole('link', { name: 'Войти через Discord' }).click();
    await page.getByText('Test listener', { exact: true }).waitFor();
    //when
    auth!.controls.member = false;
    await page.getByRole('button', { name: 'Обновить доступ' }).click();
    //then
    await page.getByText('Доступных серверов пока нет.', { exact: true }).waitFor();
    auth!.controls.clockOffset = 3_600_001;
    await page.getByRole('button', { name: 'Обновить доступ' }).click();
    await page.getByRole('link', { name: 'Войти через Discord' }).waitFor();
    await page.close();
  });
  it('should_recover_from_consent_denial_and_failed_exchange_without_private_values', async () => {
    //given
    auth!.reset();
    await context.clearCookies();
    auth!.controls.decline = true;
    const page = await context.newPage();
    await page.goto(origin);
    //when
    await page.getByRole('link', { name: 'Войти через Discord' }).click();
    //then
    await page.getByText('Вход отменён. Его можно начать снова.', { exact: true }).waitFor();
    expect(auth!.controls.exchanges).toBe(0);
    auth!.controls.decline = false;
    auth!.controls.failExchange = true;
    await page.getByRole('link', { name: 'Войти через Discord' }).click();
    await page
      .getByText('Не удалось завершить вход. Попробуйте ещё раз.', { exact: true })
      .waitFor();
    expect(frontendOutput()).not.toContain('oauth-private');
    expect(await page.content()).not.toContain('oauth-private');
    await page.close();
  });
  it('should_keep_logout_available_when_discord_directory_cannot_be_read', async () => {
    //given
    auth!.reset();
    await context.clearCookies();
    auth!.controls.failDirectory = true;
    const page = await context.newPage();
    await page.goto(origin);
    //when
    await page.getByRole('link', { name: 'Войти через Discord' }).click();
    await page
      .getByText('Не удалось обновить доступ. Попробуйте ещё раз.', { exact: true })
      .waitFor();
    //then
    expect(await page.getByText('Test listener', { exact: true }).isVisible()).toBe(true);
    await page.getByRole('button', { name: 'Выйти', exact: true }).click();
    await page.getByRole('link', { name: 'Войти через Discord' }).waitFor();
    await page.close();
  });
  it('should_hide_callback_code_from_development_logs_when_backend_is_unreachable', async () => {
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
        { ...isolatedEnvironment(`http://127.0.0.1:${backendPort}`), NODE_ENV: 'development' },
        'dev',
      );
      //when
      const response = await fetch(
        `${dev.origin}/auth/discord/callback?code=private-development-callback&state=invalid&iss=https%3A%2F%2Fdiscord.com`,
        { redirect: 'manual' },
      );
      //then
      expect(response.status).toBe(303);
      expect(response.headers.get('location')).toBe('/?auth=unavailable');
      expect(dev.output()).not.toContain('private-development-callback');
    } finally {
      try {
        await stopNode(dev?.child, true);
        if (dev) {
          const address = new URL(dev.origin);
          const listening = await new Promise<boolean>((resolve) => {
            const socket = createConnection({ host: address.hostname, port: Number(address.port) });
            socket.once('connect', () => {
              socket.destroy();
              resolve(true);
            });
            socket.once('error', () => {
              socket.destroy();
              resolve(false);
            });
          });
          expect(listening).toBe(false);
        }
      } finally {
        await removeWebFixture(devFixture);
        await new Promise<void>((resolve) => backend.listen(backendPort, '127.0.0.1', resolve));
      }
    }
  }, 60_000);
});
