import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AuthFailure } from '../../src/adapters/auth/auth-types.js';
import { WebAuthRoutes } from '../../src/adapters/http/web-auth-handler.js';
import { WebSessions } from '../../src/adapters/auth/web-sessions.js';
import type { OAuthProvider } from '../../src/adapters/auth/auth-types.js';
import { sessionTrack, sessionRequest as request } from './session-fixture.js';
import { createWebPlayback } from './web-playback.js';

export async function createBrowserOAuth(publicOrigin: string) {
  const codes = new Map<string, string>();
  let issued = 0;
  let routes: WebAuthRoutes | undefined;
  let playback: ReturnType<typeof createWebPlayback> | undefined;
  const controls = {
    member: true,
    voiceAccess: true,
    decline: false,
    failExchange: false,
    failDirectory: false,
    clockOffset: 0,
    exchanges: 0,
    guildReads: 0,
    failGuildReadAt: 0,
  };
  const providerServer = createServer((incoming, response) => {
    const url = new URL(incoming.url ?? '/', 'http://127.0.0.1');
    const target = new URL('/auth/discord/callback', publicOrigin);
    const code = `oauth-private-browser-code-${++issued}`;
    codes.set(code, url.searchParams.get('code_challenge') ?? '');
    target.searchParams.set('state', url.searchParams.get('state') ?? '');
    target.searchParams.set('iss', 'https://discord.com');
    target.searchParams.set(
      controls.decline ? 'error' : 'code',
      controls.decline ? 'access_denied' : code,
    );
    response.writeHead(303, { Location: target.href, 'Cache-Control': 'no-store' }).end();
  });
  await new Promise<void>((resolve) => providerServer.listen(0, '127.0.0.1', resolve));
  const providerOrigin = `http://127.0.0.1:${(providerServer.address() as AddressInfo).port}`;
  const provider: OAuthProvider = {
    authorizationUrl: (state, challenge) =>
      `${providerOrigin}/authorize?state=${state}&code_challenge=${challenge}`,
    exchange: async (code, verifier) => {
      controls.exchanges++;
      const challenge = codes.get(code);
      codes.delete(code);
      if (
        controls.failExchange ||
        challenge !== createHash('sha256').update(verifier).digest('base64url')
      )
        throw new Error('oauth-private-exchange-detail');
      return {
        user: { id: request.actorId, displayName: 'Test listener' },
        accessToken: 'oauth-private-browser-access',
        expiresAt: Date.now() + 3_600_000,
      };
    },
    guildIds: async () => {
      controls.guildReads++;
      if (controls.guildReads === controls.failGuildReadAt)
        throw new AuthFailure('AUTH_UNAVAILABLE', 503);
      return [request.guildId];
    },
  };
  const reset = (track = sessionTrack) => {
    void routes?.close();
    void playback?.sessions.close();
    playback = createWebPlayback(track);
    controls.member = true;
    controls.voiceAccess = true;
    controls.decline = false;
    controls.failExchange = false;
    controls.failDirectory = false;
    controls.clockOffset = 0;
    controls.exchanges = 0;
    controls.guildReads = 0;
    controls.failGuildReadAt = 0;
    routes = new WebAuthRoutes({
      config: {
        publicOrigin,
        clientId: '567890123456789012',
        clientSecret: 'oauth-private-browser-secret',
        secureCookies: false,
      },
      provider,
      playback: playback.options,
      configuredGuildIds: [request.guildId],
      store: new WebSessions({ now: () => Date.now() + controls.clockOffset }),
      directory: () => ({
        listGuilds: async () => {
          if (controls.failDirectory) throw new Error('private-directory-error');
          return {
            status: 'available',
            guilds: controls.member ? [{ id: request.guildId, name: 'Test guild' }] : [],
          };
        },
        listVoiceChannels: async () =>
          controls.member
            ? {
                status: 'available',
                channels: controls.voiceAccess
                  ? [{ id: request.voiceChannelId, name: 'Main voice', isCurrent: true }]
                  : [],
              }
            : { status: 'rejected', code: 'FORBIDDEN' },
      }),
    });
    return routes;
  };
  reset();
  return {
    controls,
    get playback() {
      return playback!;
    },
    reset,
    handle: (
      incoming: Parameters<WebAuthRoutes['handle']>[0],
      response: Parameters<WebAuthRoutes['handle']>[1],
    ) => routes!.handle(incoming, response),
    close: async () => {
      const closed = routes?.close();
      providerServer.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        providerServer.close((error) => (error ? reject(error) : resolve())),
      );
      await closed;
      await playback?.sessions.close();
    },
  };
}
