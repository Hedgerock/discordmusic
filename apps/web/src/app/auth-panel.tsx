'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiFailure, logoutSession, readChannels, readGuilds, readSession } from '../lib/auth';
import type { BrowserChannel, BrowserGuild, BrowserSession } from '../lib/auth';
import PlaybackPanel from './playback-panel';
type View =
  | { readonly kind: 'loading' | 'anonymous' | 'unavailable' }
  | { readonly kind: 'authenticated' | 'ending'; readonly session: BrowserSession };
export default function AuthPanel() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [refresh, setRefresh] = useState(0);
  const [guilds, setGuilds] = useState<readonly BrowserGuild[]>([]);
  const [guildsState, setGuildsState] = useState<'loading' | 'ready' | 'failed'>('ready');
  const [guildId, setGuildId] = useState('');
  const [channels, setChannels] = useState<readonly BrowserChannel[]>([]);
  const [channelsState, setChannelsState] = useState<'idle' | 'loading' | 'ready' | 'failed'>(
    'idle',
  );
  const [channelId, setChannelId] = useState('');
  const [message, setMessage] = useState('');
  const active = useRef<AbortController | null>(null);
  const logout = useRef<AbortController | null>(null);
  const ending = useRef(false);
  useEffect(() => {
    const reason = new URL(window.location.href).searchParams.get('auth');
    if (reason) {
      setMessage(
        reason === 'denied'
          ? 'Вход отменён. Его можно начать снова.'
          : reason === 'failed'
            ? 'Не удалось завершить вход. Попробуйте ещё раз.'
            : 'Вход временно недоступен. Попробуйте позже.',
      );
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
    const focus = () => {
      if (!ending.current) setRefresh((value) => value + 1);
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) focus();
    };
    window.addEventListener('focus', focus);
    window.addEventListener('pageshow', restored);
    return () => {
      window.removeEventListener('focus', focus);
      window.removeEventListener('pageshow', restored);
      logout.current?.abort();
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    let current = true;
    let signedIn = false;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const deadline = setTimeout(() => {
      controller.abort();
      if (current) {
        if (signedIn) setGuildsState('failed');
        else setView({ kind: 'unavailable' });
      }
    }, 5_000);
    setView({ kind: 'loading' });
    void (async () => {
      const session = await readSession(controller.signal);
      if (controller.signal.aborted) return;
      if (!session || session.expiresAt <= Date.now()) {
        setGuilds([]);
        setGuildId('');
        setChannels([]);
        setChannelId('');
        setView({ kind: 'anonymous' });
        return;
      }
      setView({ kind: 'authenticated', session });
      signedIn = true;
      setGuildsState('loading');
      expiry = setTimeout(() => {
        if (!current) return;
        controller.abort();
        setGuilds([]);
        setGuildId('');
        setChannels([]);
        setChannelId('');
        setView({ kind: 'anonymous' });
        setMessage('Срок входа истёк. Войдите снова.');
      }, session.expiresAt - Date.now());
      const available = await readGuilds(controller.signal);
      if (!controller.signal.aborted) {
        setGuilds(available);
        setGuildId((current) => (available.some((guild) => guild.id === current) ? current : ''));
        setGuildsState('ready');
      }
    })()
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          if (cause instanceof ApiFailure && cause.status === 401) setView({ kind: 'anonymous' });
          else if (signedIn) setGuildsState('failed');
          else setView({ kind: 'unavailable' });
        }
      })
      .finally(() => clearTimeout(deadline));
    return () => {
      current = false;
      clearTimeout(deadline);
      clearTimeout(expiry);
      controller.abort();
    };
  }, [refresh]);
  useEffect(() => {
    setChannels([]);
    if (!guildId) {
      setChannelId('');
      setChannelsState('idle');
      return;
    }
    const controller = new AbortController();
    let current = true;
    const deadline = setTimeout(() => {
      controller.abort();
      if (current) setChannelsState('failed');
    }, 5_000);
    setChannelsState('loading');
    void readChannels(guildId, controller.signal)
      .then((available) => {
        if (!controller.signal.aborted) {
          setChannels(available);
          setChannelId((current) =>
            available.some((channel) => channel.id === current) ? current : '',
          );
          setChannelsState('ready');
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          if (cause instanceof ApiFailure && cause.status === 401) setRefresh((value) => value + 1);
          else setChannelsState('failed');
        }
      })
      .finally(() => clearTimeout(deadline));
    return () => {
      current = false;
      clearTimeout(deadline);
      controller.abort();
    };
  }, [guildId, refresh]);
  const leave = async () => {
    if (view.kind !== 'authenticated' || ending.current) return;
    ending.current = true;
    active.current?.abort();
    setGuildId('');
    setChannels([]);
    setChannelId('');
    const controller = new AbortController();
    logout.current = controller;
    const deadline = setTimeout(() => {
      controller.abort();
      ending.current = false;
      setMessage('Проверяем результат выхода.');
      setRefresh((value) => value + 1);
    }, 5_000);
    setView({ kind: 'ending', session: view.session });
    try {
      await logoutSession(view.session.csrfToken, controller.signal);
      setMessage('Вы вышли из аккаунта.');
    } catch {
      if (!controller.signal.aborted)
        setMessage('Не удалось выйти. Проверьте соединение и попробуйте снова.');
    } finally {
      clearTimeout(deadline);
      ending.current = false;
      if (!controller.signal.aborted) setRefresh((value) => value + 1);
    }
  };
  return (
    <section className="connection-card auth-card" aria-labelledby="account-heading">
      <h2 id="account-heading">Ваш Discord</h2>
      {message && (
        <p className="account-message" aria-live="polite">
          {message}
        </p>
      )}
      {view.kind === 'loading' && <p aria-live="polite">Проверяем вход…</p>}
      {view.kind === 'unavailable' && (
        <>
          <p>Вход временно недоступен. Попробуйте позже.</p>
          <button onClick={() => setRefresh((value) => value + 1)}>Повторить проверку входа</button>
        </>
      )}
      {view.kind === 'anonymous' && (
        <>
          <p>Войдите, чтобы увидеть доступные серверы и голосовые каналы.</p>
          <a className="account-link" href="/auth/discord">
            Войти через Discord <span aria-hidden="true">↗</span>
          </a>
        </>
      )}
      {(view.kind === 'authenticated' || view.kind === 'ending') && (
        <>
          <p className="account-name">{view.session.user.displayName}</p>
          {guildsState === 'loading' ? (
            <p aria-live="polite">Получаем доступные серверы…</p>
          ) : guildsState === 'failed' ? (
            <p aria-live="polite">Не удалось обновить доступ. Попробуйте ещё раз.</p>
          ) : guilds.length === 0 ? (
            <p>Доступных серверов пока нет.</p>
          ) : (
            <>
              <label className="account-label" htmlFor="guild">
                Сервер
              </label>
              <select
                id="guild"
                value={guildId}
                disabled={view.kind === 'ending'}
                onChange={(event) => setGuildId(event.target.value)}
              >
                <option value="">Выберите сервер</option>
                {guilds.map((guild) => (
                  <option key={guild.id} value={guild.id}>
                    {guild.name}
                  </option>
                ))}
              </select>
              {channelsState === 'loading' && <p aria-live="polite">Получаем голосовые каналы…</p>}
              {channelsState === 'failed' && (
                <p aria-live="polite">Не удалось получить каналы. Обновите доступ.</p>
              )}
              {channelsState === 'ready' &&
                (channels.length === 0 ? (
                  <p>Доступных голосовых каналов нет.</p>
                ) : (
                  <>
                    <label className="account-label" htmlFor="channel">
                      Голосовой канал
                    </label>
                    <select
                      id="channel"
                      value={channelId}
                      disabled={view.kind === 'ending'}
                      onChange={(event) => setChannelId(event.target.value)}
                    >
                      <option value="">Выберите канал</option>
                      {channels.map((channel) => (
                        <option key={channel.id} value={channel.id}>
                          {channel.name}
                          {channel.isCurrent ? ' (вы здесь)' : ''}
                        </option>
                      ))}
                    </select>
                  </>
                ))}
            </>
          )}
          {view.kind === 'authenticated' && guildId && (
            <PlaybackPanel
              key={`${view.session.csrfToken}:${guildId}`}
              session={view.session}
              guildId={guildId}
              channelId={channelsState === 'ready' ? channelId : ''}
              onAuthRequired={() => setRefresh((value) => value + 1)}
            />
          )}
          <button
            disabled={view.kind === 'ending'}
            onClick={() => setRefresh((value) => value + 1)}
          >
            Обновить доступ
          </button>
          <button
            disabled={view.kind === 'ending'}
            onClick={() => {
              void leave();
            }}
          >
            {view.kind === 'ending' ? 'Выходим…' : 'Выйти'}
          </button>
        </>
      )}
    </section>
  );
}
