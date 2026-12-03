import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  logoutSession,
  readChannels,
  readGuilds,
  readSession,
} from '../../apps/web/src/lib/auth.js';
const id = '456789012345678901';
const csrf = 'x'.repeat(43);
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
describe('browser authentication response boundary', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('should_select_public_fields_when_session_response_contains_additional_data', async () => {
    //given
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      response({
        user: { id, displayName: 'Listener', email: 'private' },
        csrfToken: csrf,
        expiresAt: 3600000,
        accessToken: 'private',
      }),
    );
    vi.stubGlobal('fetch', request);
    //when
    const session = await readSession(new AbortController().signal);
    //then
    expect(session).toEqual({
      user: { id, displayName: 'Listener' },
      csrfToken: csrf,
      expiresAt: 3600000,
    });
    expect(request.mock.calls[0]?.[1]).toMatchObject({
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
    });
  });
  it('should_return_anonymous_when_session_has_expired', async () => {
    //given
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ error: 'private' }, 401)));
    //when
    const result = await readSession(new AbortController().signal);
    //then
    expect(result).toBeNull();
  });
  it.each([
    { user: { id: 'invalid', displayName: 'Listener' }, csrfToken: csrf, expiresAt: 1 },
    { user: { id, displayName: 'Listener' }, csrfToken: 'bad', expiresAt: 1 },
    { user: { id, displayName: 'Listener' }, csrfToken: csrf, expiresAt: -1 },
  ])('should_reject_when_session_shape_does_not_match_contract', async (value) => {
    //given
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(value)));
    //when & then
    await expect(readSession(new AbortController().signal)).rejects.toMatchObject({ status: 503 });
  });
  it('should_reject_substituted_channel_id_before_fetch', async () => {
    //given
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    //when & then
    await expect(readChannels('../../private', new AbortController().signal)).rejects.toMatchObject(
      { status: 400 },
    );
    expect(request).not.toHaveBeenCalled();
  });
  it('should_drop_extra_fields_when_guilds_are_decoded', async () => {
    //given
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ guilds: [{ id, name: 'Guild', private: 'data' }] })),
    );
    //when
    const result = await readGuilds(new AbortController().signal);
    //then
    expect(result).toEqual([{ id, name: 'Guild' }]);
  });
  it('should_accept_unicode_guild_name_when_it_has_one_hundred_characters', async () => {
    //given
    const name = '🎵'.repeat(100);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ guilds: [{ id, name }] })));
    //when
    const result = await readGuilds(new AbortController().signal);
    //then
    expect(result).toEqual([{ id, name }]);
  });
  it('should_require_boolean_voice_presence_when_channels_are_decoded', async () => {
    //given
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ channels: [{ id, name: 'Voice', isCurrent: 'yes' }] })),
    );
    //when & then
    await expect(readChannels(id, new AbortController().signal)).rejects.toMatchObject({
      status: 503,
    });
  });
  it.each([204, 401])(
    'should_send_csrf_and_accept_idempotent_logout_when_status_is_%s',
    async (status) => {
      //given
      const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
      vi.stubGlobal('fetch', request);
      //when
      await logoutSession(csrf, new AbortController().signal);
      //then
      expect(request.mock.calls[0]?.[0]).toBe('/auth/logout');
      expect(request.mock.calls[0]?.[1]).toMatchObject({
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-CSRF-Token': csrf },
      });
    },
  );
});
