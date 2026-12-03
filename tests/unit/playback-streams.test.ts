import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlaybackStreams } from '../../src/adapters/http/playback-streams.js';
import { WebSessions } from '../../src/adapters/auth/web-sessions.js';
import { createWebPlayback } from '../support/web-playback.js';
import { deferred, sessionRequest } from '../support/session-fixture.js';

function signedIn() {
  const store = new WebSessions();
  const pending = store.begin();
  store.claim(pending.attempt.state, pending.browser);
  const created = store.finish(pending.attempt, {
    user: { id: sessionRequest.actorId, displayName: 'Listener' },
    accessToken: 'private',
    expiresAt: Date.now() + 60_000,
  });
  return { store, created };
}
describe('bounded playback observers', () => {
  afterEach(() => vi.useRealTimers());
  it('should_notify_rotation_and_logout_when_another_observer_throws', () => {
    //given
    const { store, created } = signedIn();
    const observed = vi.fn();
    store.onInvalidated(() => {
      throw new Error('observer failure');
    });
    const unsubscribe = store.onInvalidated(observed);
    const pending = store.begin(undefined, created.token);
    store.claim(pending.attempt.state, pending.browser);
    //when
    const next = store.finish(
      pending.attempt,
      { user: created.session.user, accessToken: 'new', expiresAt: Date.now() + 60_000 },
      created.token,
    );
    store.logout(next.session);
    unsubscribe();
    store.close();
    //then
    expect(observed.mock.calls).toEqual([[created.session.key], [next.session.key]]);
  });
  it('should_notify_on_expiry_when_store_prunes_session', () => {
    //given
    vi.useFakeTimers();
    const { store, created } = signedIn();
    const observed = vi.fn();
    store.onInvalidated(observed);
    //when
    vi.advanceTimersByTime(60_000);
    expect(store.get(created.token)).toBeUndefined();
    //then
    expect(observed).toHaveBeenCalledWith(created.session.key);
    store.close();
  });
  it('should_isolate_observers_and_release_subscription_when_listener_is_removed', async () => {
    //given
    const playback = createWebPlayback();
    const observed = vi.fn();
    playback.sessions.subscribe(sessionRequest.guildId, () => {
      throw new Error('observer failed');
    });
    const unsubscribe = playback.sessions.subscribe(sessionRequest.guildId, observed);
    //when
    playback.sessions.start(sessionRequest);
    await vi.waitFor(() => expect(playback.runs).toHaveLength(1));
    playback.runs[0]!.state('playing');
    unsubscribe();
    await playback.sessions.close();
    //then
    expect(observed).toHaveBeenCalledTimes(2);
    expect(playback.sessions.read(sessionRequest.guildId)?.state).toBe('stopped');
  });
  it('should_drop_slow_stream_and_release_slot_when_socket_buffer_is_full', async () => {
    //given
    const { store, created } = signedIn();
    const playback = createWebPlayback();
    const unsubscribe = vi.fn();
    const subscriptions = new PlaybackStreams({ subscribe: () => unsubscribe, maxStreams: 1 });
    const request = new EventEmitter() as IncomingMessage;
    const response = Object.assign(new EventEmitter(), {
      destroyed: false,
      writeHead: vi.fn(),
      flushHeaders: vi.fn(),
      write: vi.fn().mockReturnValue(false),
      end: vi.fn(),
      destroy: vi.fn(),
    });
    //when
    await subscriptions.open(
      request,
      response as unknown as ServerResponse,
      sessionRequest.guildId,
      {
        session: created.session,
        signal: new AbortController().signal,
        assertCurrent: () => {},
        read: async () => playback.sessions.read(sessionRequest.guildId)!,
      },
    );
    //then
    expect(response.destroy).toHaveBeenCalledOnce();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(subscriptions.hasCapacity(created.session.key)).toBe(true);
    subscriptions.close();
    store.close();
    await playback.sessions.close();
  });
  it('should_check_intervening_revision_when_state_changes_during_initial_authorization', async () => {
    //given
    const { store, created } = signedIn();
    const playback = createWebPlayback();
    const initial = playback.sessions.read(sessionRequest.guildId)!;
    const access = deferred<typeof initial>();
    const read = vi
      .fn()
      .mockReturnValueOnce(access.promise)
      .mockImplementation(async () => playback.sessions.read(sessionRequest.guildId)!);
    const subscriptions = new PlaybackStreams({ subscribe: playback.options.subscribe });
    const response = Object.assign(new EventEmitter(), {
      destroyed: false,
      writeHead: vi.fn(),
      flushHeaders: vi.fn(),
      write: vi.fn().mockReturnValue(true),
      end: vi.fn(),
    });
    const opening = subscriptions.open(
      new EventEmitter() as IncomingMessage,
      response as unknown as ServerResponse,
      sessionRequest.guildId,
      {
        session: created.session,
        signal: new AbortController().signal,
        assertCurrent: () => {},
        read,
      },
    );
    //when
    playback.sessions.start(sessionRequest);
    access.resolve(initial);
    await opening;
    //then
    expect(response.write).toHaveBeenCalledTimes(2);
    expect(response.write.mock.calls[1]![0]).toContain('"state":"starting"');
    subscriptions.close();
    store.close();
    await playback.sessions.close();
  });
});
