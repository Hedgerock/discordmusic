import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  newerPlayback,
  parsePlayback,
  readPlayback,
  readCatalog,
  startPlayback,
  stopPlayback,
} from '../../apps/web/src/lib/playback.js';
import { sessionRequest, sessionTrack } from '../support/session-fixture.js';

const runtimeId = '43acdf53-47f8-43ce-978c-4f2251d5250a';
const sessionId = 'e6e562f2-98ca-4eb4-89e1-1c5cdd9502b1';
const idle = {
  runtimeId,
  guildId: sessionRequest.guildId,
  revision: 0,
  state: 'idle',
  sessionId: null,
  voiceChannelId: null,
  track: null,
  error: null,
  cleanupComplete: null,
};
const playing = {
  ...idle,
  revision: 2,
  state: 'playing',
  sessionId,
  voiceChannelId: sessionRequest.voiceChannelId,
  track: sessionTrack,
};
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
describe('browser playback contract and ordering', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('should_drop_private_fields_when_a_snapshot_is_decoded', () => {
    //given
    const incoming = {
      ...playing,
      cause: 'private-error',
      track: { ...sessionTrack, temporaryUrl: 'private-url' },
    };
    //when
    const result = parsePlayback(incoming);
    //then
    expect(result).toEqual(playing);
    expect(JSON.stringify(result)).not.toContain('private');
  });
  it.each([
    { ...idle, revision: -1 },
    { ...idle, runtimeId: 'bad' },
    { ...idle, state: 'unknown' },
    { ...playing, sessionId: null },
    { ...playing, cleanupComplete: true },
    {
      ...playing,
      state: 'failed',
      cleanupComplete: true,
      error: { code: 'RAW_ERROR', message: 'private' },
    },
  ])('should_reject_when_snapshot_invariants_are_broken', (value) => {
    //when & then
    expect(() => parsePlayback(value)).toThrow();
  });
  it('should_ignore_old_other_guild_and_previous_runtime_events_when_state_is_current', () => {
    //given
    const current = parsePlayback(playing);
    //when & then
    expect(newerPlayback(current, parsePlayback(idle))).toBe(current);
    expect(
      newerPlayback(
        current,
        parsePlayback({ ...playing, guildId: '678901234567890123', revision: 5 }),
      ),
    ).toBe(current);
    expect(
      newerPlayback(current, parsePlayback({ ...playing, runtimeId: sessionId, revision: 100 })),
    ).toBe(current);
    expect(
      newerPlayback(current, parsePlayback({ ...playing, revision: 3, state: 'stopping' }))?.state,
    ).toBe('stopping');
  });
  it('should_reject_a_substituted_guild_when_snapshot_response_is_received', async () => {
    //given
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ ...idle, guildId: '678901234567890123' })),
    );
    //when & then
    await expect(
      readPlayback(sessionRequest.guildId, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it('should_make_one_mutation_and_preserve_key_when_response_is_lost', async () => {
    //given
    const sending = vi.fn().mockRejectedValue(new TypeError('connection lost'));
    vi.stubGlobal('fetch', sending);
    //when & then
    await expect(
      startPlayback(
        sessionRequest.guildId,
        sessionRequest.voiceChannelId,
        sessionTrack.trackReference,
        sessionId,
        'csrf',
        new AbortController().signal,
      ),
    ).rejects.toThrow('connection lost');
    expect(sending).toHaveBeenCalledOnce();
    expect(JSON.parse(sending.mock.calls[0]![1].body as string)).toEqual({
      requestId: sessionId,
      voiceChannelId: sessionRequest.voiceChannelId,
      trackReference: sessionTrack.trackReference,
    });
    expect(sending.mock.calls[0]![1]).toMatchObject({
      credentials: 'same-origin',
      redirect: 'error',
      headers: { 'X-CSRF-Token': 'csrf' },
    });
  });
  it('should_use_structured_code_when_server_denies_command', async () => {
    //given
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          response({ error: { code: 'NOT_IN_VOICE_CHANNEL', message: 'untrusted text' } }, 403),
        ),
    );
    //when & then
    await expect(
      startPlayback(
        sessionRequest.guildId,
        sessionRequest.voiceChannelId,
        sessionTrack.trackReference,
        sessionId,
        'csrf',
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'NOT_IN_VOICE_CHANNEL' });
  });
  it('should_reject_stop_receipt_when_it_targets_a_different_session', async () => {
    //given
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ snapshot: { ...playing, state: 'stopping' } }, 202)),
    );
    //when & then
    await expect(
      stopPlayback(sessionRequest.guildId, runtimeId, 'csrf', new AbortController().signal),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it('should_preserve_complete_approved_attribution_when_catalog_is_read', async () => {
    //given
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(response({ tracks: [{ ...sessionTrack, accessToken: 'private' }] })),
    );
    //when
    const result = await readCatalog(new AbortController().signal);
    //then
    expect(result).toEqual(sessionTrack);
  });
});
