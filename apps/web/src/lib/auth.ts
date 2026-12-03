export interface BrowserSession {
  readonly user: { readonly id: string; readonly displayName: string };
  readonly csrfToken: string;
  readonly expiresAt: number;
}
export interface BrowserGuild {
  readonly id: string;
  readonly name: string;
}
export interface BrowserChannel extends BrowserGuild {
  readonly isCurrent: boolean;
}
export class ApiFailure extends Error {
  constructor(readonly status: number) {
    super('The request could not be completed.');
  }
}
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const id = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value) && BigInt(value) <= 2n ** 64n - 1n;
const named = (value: unknown): value is BrowserGuild =>
  object(value) &&
  id(value.id) &&
  typeof value.name === 'string' &&
  value.name.length > 0 &&
  Array.from(value.name).length <= 100;
async function json(path: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(path, {
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
  });
  if (!response.ok) throw new ApiFailure(response.status);
  return response.json() as Promise<unknown>;
}
export async function readSession(signal: AbortSignal): Promise<BrowserSession | null> {
  let value: unknown;
  try {
    value = await json('/api/session', signal);
  } catch (cause: unknown) {
    if (cause instanceof ApiFailure && cause.status === 401) return null;
    throw cause;
  }
  if (
    !object(value) ||
    !object(value.user) ||
    !id(value.user.id) ||
    typeof value.user.displayName !== 'string' ||
    !value.user.displayName.length ||
    value.user.displayName.length > 100 ||
    typeof value.csrfToken !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(value.csrfToken) ||
    typeof value.expiresAt !== 'number' ||
    !Number.isSafeInteger(value.expiresAt) ||
    value.expiresAt <= 0
  )
    throw new ApiFailure(503);
  return {
    user: { id: value.user.id, displayName: value.user.displayName },
    csrfToken: value.csrfToken,
    expiresAt: value.expiresAt,
  };
}
export async function readGuilds(signal: AbortSignal): Promise<readonly BrowserGuild[]> {
  const value = await json('/api/guilds', signal);
  if (
    !object(value) ||
    !Array.isArray(value.guilds) ||
    value.guilds.length > 1000 ||
    !value.guilds.every(named)
  )
    throw new ApiFailure(503);
  return value.guilds.map(({ id, name }: BrowserGuild) => ({ id, name }));
}
export async function readChannels(
  guildId: string,
  signal: AbortSignal,
): Promise<readonly BrowserChannel[]> {
  if (!id(guildId)) throw new ApiFailure(400);
  const value = await json(`/api/guilds/${guildId}/voice-channels`, signal);
  if (
    !object(value) ||
    !Array.isArray(value.channels) ||
    value.channels.length > 1000 ||
    !value.channels.every(
      (channel: unknown) =>
        named(channel) && 'isCurrent' in channel && typeof channel.isCurrent === 'boolean',
    )
  )
    throw new ApiFailure(503);
  return value.channels.map(({ id, name, isCurrent }: BrowserChannel) => ({ id, name, isCurrent }));
}
export async function logoutSession(csrfToken: string, signal: AbortSignal): Promise<void> {
  const response = await fetch('/auth/logout', {
    method: 'POST',
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    headers: { 'X-CSRF-Token': csrfToken },
  });
  if (response.status !== 204 && response.status !== 401) throw new ApiFailure(response.status);
}
