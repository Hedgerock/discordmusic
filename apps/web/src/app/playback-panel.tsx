'use client';

import { useEffect, useRef, useState } from 'react';
import type { BrowserSession } from '../lib/auth';
import {
  applyPosition,
  formatPlaybackTime,
  setPlaybackPaused,
  newerPlayback,
  parsePlayback,
  playbackError,
  PlaybackApiFailure,
  readCatalog,
  readPlayback,
  startPlayback,
  stopPlayback,
} from '../lib/playback';
import type { BrowserPlayback, BrowserTrack, PlaybackState } from '../lib/playback';

const uncertain = 'Ответ команды не получен. Повторная отправка не выполняется.';
const recovered = 'Состояние обновлено после потери ответа. Повторная команда не отправлялась.';
const labels: Record<PlaybackState, string> = {
  idle: 'Музыка пока не играет',
  starting: 'Готовим трек к воспроизведению…',
  playing: 'Трек воспроизводится',
  paused: 'Воспроизведение на паузе',
  stopping: 'Останавливаем и освобождаем ресурсы…',
  completed: 'Трек завершён',
  stopped: 'Воспроизведение остановлено',
  failed: 'Сеанс завершился с ошибкой',
};
function ControlIcon({ kind }: { readonly kind: 'play' | 'pause' | 'stop' }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="currentColor"
    >
      {kind === 'play' ? (
        <path d="M8 5v14l11-7z" />
      ) : kind === 'pause' ? (
        <>
          <rect x="6" y="5" width="4" height="14" rx="1" />
          <rect x="14" y="5" width="4" height="14" rx="1" />
        </>
      ) : (
        <rect x="5" y="5" width="14" height="14" rx="2" />
      )}
    </svg>
  );
}
export default function PlaybackPanel({
  session,
  guildId,
  channelId,
  onAuthRequired,
}: {
  readonly session: BrowserSession;
  readonly guildId: string;
  readonly channelId: string;
  readonly onAuthRequired: () => void;
}) {
  const [snapshot, setSnapshot] = useState<BrowserPlayback | null>(null);
  const [catalog, setCatalog] = useState<BrowserTrack | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [connection, setConnection] = useState<'loading' | 'live' | 'offline'>('loading');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const latest = useRef<BrowserPlayback | null>(null);
  const auth = useRef(onAuthRequired);
  const command = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const synchronize = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    auth.current = onAuthRequired;
  }, [onAuthRequired]);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    let generation = 0;
    let source: EventSource | undefined;
    let reading: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const catalogRequest = new AbortController();
    const catalogDeadline = setTimeout(() => {
      catalogRequest.abort();
      if (active) setCatalogFailed(true);
    }, 8_000);
    void readCatalog(catalogRequest.signal)
      .then((track) => {
        if (active && !catalogRequest.signal.aborted) setCatalog(track);
      })
      .catch((cause: unknown) => {
        if (active && !catalogRequest.signal.aborted) {
          if (cause instanceof PlaybackApiFailure && cause.status === 401) auth.current();
          else setCatalogFailed(true);
        }
      })
      .finally(() => clearTimeout(catalogDeadline));
    const reconnect = () => {
      if (!active) return;
      clearTimeout(retry);
      source?.close();
      setConnection('offline');
      retry = setTimeout(() => {
        void connect();
      }, 2_000);
    };
    const connect = async () => {
      const ticket = ++generation;
      clearTimeout(retry);
      source?.close();
      reading?.abort();
      reading = new AbortController();
      const controller = reading;
      const deadline = setTimeout(() => controller.abort(), 8_000);
      setConnection('loading');
      try {
        const initial = await readPlayback(guildId, controller.signal);
        if (!active || ticket !== generation || controller.signal.aborted) return;
        latest.current = initial;
        setSnapshot(initial);
        const events = new EventSource(`/api/guilds/${guildId}/playback/events`);
        source = events;
        events.addEventListener('playback', (event: MessageEvent<string>) => {
          if (!active || ticket !== generation || events !== source) return;
          try {
            const incoming = parsePlayback(JSON.parse(event.data) as unknown);
            if (incoming.guildId !== guildId || incoming.runtimeId !== initial.runtimeId) {
              reconnect();
              return;
            }
            latest.current = newerPlayback(latest.current, incoming);
            setSnapshot(latest.current);
            setConnection('live');
            setMessage((current) => (current === uncertain ? recovered : current));
          } catch {
            reconnect();
          }
        });
        events.addEventListener('position', (event: MessageEvent<string>) => {
          if (!active || ticket !== generation || events !== source) return;
          try {
            latest.current = applyPosition(latest.current, JSON.parse(event.data) as unknown);
            setSnapshot(latest.current);
          } catch {
            reconnect();
          }
        });
        events.onerror = () => {
          if (active && ticket === generation && events === source) reconnect();
        };
      } catch (cause: unknown) {
        if (!active || ticket !== generation) return;
        if (cause instanceof PlaybackApiFailure && cause.status === 401) auth.current();
        else if (cause instanceof PlaybackApiFailure && [403, 404].includes(cause.status)) {
          setConnection('offline');
          setMessage(playbackError(cause.code));
        } else reconnect();
      } finally {
        clearTimeout(deadline);
      }
    };
    synchronize.current = connect;
    void connect();
    return () => {
      active = false;
      mounted.current = false;
      generation++;
      source?.close();
      reading?.abort();
      catalogRequest.abort();
      command.current?.abort();
      clearTimeout(catalogDeadline);
      clearTimeout(retry);
    };
  }, [guildId, session.csrfToken]);
  const run = async (action: 'start' | 'stop' | 'pause' | 'resume') => {
    if (command.current || connection !== 'live') return;
    const current = latest.current;
    if (
      !current ||
      (action === 'start' && (!catalog || !channelId)) ||
      (action !== 'start' && !current.sessionId)
    )
      return;
    const controller = new AbortController();
    command.current = controller;
    setPending(true);
    setMessage('Отправляем команду…');
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 8_000);
    try {
      if (action === 'start')
        await startPlayback(
          guildId,
          channelId,
          catalog!.trackReference,
          crypto.randomUUID(),
          session.csrfToken,
          controller.signal,
        );
      else if (action === 'stop')
        await stopPlayback(guildId, current.sessionId!, session.csrfToken, controller.signal);
      else
        await setPlaybackPaused(
          guildId,
          current.sessionId!,
          action === 'pause',
          current.controlVersion,
          session.csrfToken,
          controller.signal,
        );
      if (mounted.current)
        setMessage(
          action === 'start'
            ? 'Запрос на воспроизведение принят.'
            : action === 'stop'
              ? 'Запрос на остановку принят.'
              : action === 'pause'
                ? 'Пауза подтверждена.'
                : 'Продолжение подтверждено.',
        );
    } catch (cause: unknown) {
      if (!mounted.current) return;
      if (cause instanceof PlaybackApiFailure && cause.status === 401) auth.current();
      else
        setMessage(
          cause instanceof PlaybackApiFailure && cause.code !== 'INVALID_RESPONSE'
            ? playbackError(cause.code)
            : uncertain,
        );
    } finally {
      clearTimeout(deadline);
      if (mounted.current && (!controller.signal.aborted || timedOut)) await synchronize.current();
      if (command.current === controller) command.current = null;
      if (mounted.current) setPending(false);
    }
  };
  const busy =
    snapshot !== null && ['starting', 'playing', 'paused', 'stopping'].includes(snapshot.state);
  const confirmed = connection === 'live';
  const selected = snapshot?.track ?? catalog;
  return (
    <section className="playback-card" aria-labelledby="playback-heading">
      <h3 id="playback-heading">Музыка на сервере</h3>
      {selected && (
        <>
          <p className="track-title">{selected.title}</p>
          <p className="track-artist">{selected.artist}</p>
          <details className="track-attribution">
            <summary>Источник и атрибуция</summary>
            <p>{selected.attribution}</p>
          </details>
        </>
      )}
      {catalogFailed && (
        <p>Каталог временно недоступен. Обновите доступ, чтобы попробовать снова.</p>
      )}
      <div
        className="playback-status"
        role="status"
        aria-live="polite"
        data-playback-state={snapshot?.state ?? 'unknown'}
      >
        <p>
          {connection === 'loading'
            ? 'Проверяем состояние воспроизведения…'
            : connection === 'offline'
              ? 'Связь потеряна. Состояние не подтверждено; музыка на сервере может продолжаться.'
              : snapshot
                ? labels[snapshot.state]
                : 'Получаем состояние…'}
        </p>
        {snapshot?.error && <p>{playbackError(snapshot.error.code)}</p>}
        {snapshot?.cleanupComplete === false && (
          <p>Новый запуск заблокирован до проверки очистки и перезапуска backend.</p>
        )}
      </div>
      {selected && (
        <div className="playback-progress" data-moving={confirmed && snapshot?.state === 'playing'}>
          <progress
            aria-label="Позиция воспроизведения"
            aria-valuetext={
              formatPlaybackTime(snapshot?.positionMs ?? 0) +
              ' из ' +
              formatPlaybackTime(selected.durationSeconds * 1000)
            }
            value={snapshot?.positionMs ?? 0}
            max={selected.durationSeconds * 1000}
          />
          <p className="playback-time">
            <span data-testid="playback-position">
              {formatPlaybackTime(snapshot?.positionMs ?? 0)}
            </span>
            <span>{formatPlaybackTime(selected.durationSeconds * 1000)}</span>
          </p>
          <p className="clock-note">
            {confirmed ? 'Последняя подтверждённая позиция бота' : 'Позиция не подтверждена'}
          </p>
        </div>
      )}
      {!channelId && <p>Выберите голосовой канал и войдите в него в Discord.</p>}
      <div className="playback-actions">
        <button
          className="player-button"
          aria-label="Включить трек"
          disabled={
            !confirmed ||
            pending ||
            busy ||
            !channelId ||
            !catalog ||
            snapshot?.cleanupComplete === false
          }
          onClick={() => {
            void run('start');
          }}
        >
          <ControlIcon kind="play" />
          <span className="control-tooltip" aria-hidden="true">
            Включить трек
          </span>
        </button>
        <button
          className="player-button"
          aria-label={snapshot?.state === 'paused' ? 'Продолжить' : 'Пауза'}
          disabled={
            !confirmed || pending || !snapshot || !['playing', 'paused'].includes(snapshot.state)
          }
          onClick={() => {
            void run(snapshot?.state === 'paused' ? 'resume' : 'pause');
          }}
        >
          <ControlIcon kind={snapshot?.state === 'paused' ? 'play' : 'pause'} />
          <span className="control-tooltip" aria-hidden="true">
            {snapshot?.state === 'paused' ? 'Продолжить' : 'Пауза'}
          </span>
        </button>
        <button
          className="player-button"
          aria-label="Остановить"
          disabled={!confirmed || pending || !busy || snapshot?.state === 'stopping'}
          onClick={() => {
            void run('stop');
          }}
        >
          <ControlIcon kind="stop" />
          <span className="control-tooltip" aria-hidden="true">
            Остановить
          </span>
        </button>
      </div>
      {message && (
        <p className="account-message" aria-live="polite">
          {message}
        </p>
      )}
    </section>
  );
}
