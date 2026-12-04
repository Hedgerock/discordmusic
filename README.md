# Discord Music Bot

A Discord bot project for shared music listening in voice channels on public and private servers.

## Status

A development entry point, a TypeScript build, and automated development checks are available.
The core playback request boundary and its automated checks are implemented.
The entry point prints a diagnostic message and exits.
An explicit one-shot Discord voice smoke command is implemented with a bundled synthetic Ogg/Opus fixture.
Automated checks pass without a token or Discord connection.
The owner confirmed live audibility, automatic disconnection, and exit code 0 on a test server.
The owner also confirmed the permission-denial failure and successful playback after access was restored.
The [manual test report](docs/testing/results/2026-12-02-discord-voice-smoke.md) (Russian) records the observations and their limits.
An explicit Audius music pilot is implemented for one approved track: Purrple Cat — “Secret of the Forest”.
The owner confirmed full-track audibility, attribution cleanup, and exit code 0 in Discord.
The owner also confirmed voice-access cancellation, continued playback after SendMessages revocation,
rejection of a new request without text permissions, and successful playback after access was restored.
The [music test report](docs/testing/results/2026-12-02-audius-live-smoke.md) (Russian) records the accepted pilot scenarios and evidence limits.
ADR-0006 selects a Next.js web panel as the primary control interface, backed by a persistent Node.js bot service.
A Next.js workspace and responsive connection-status page are implemented with a real Node.js `/api/health` adapter.
The production browser smoke test covers the proxy, readiness changes, connection loss, recovery, and private build markers.
A persistent Discord backend and per-server sessions now provide internal start, stop, and state use cases.
Offline tests cover concurrent admission, request deduplication, targeted cancellation, cleanup failures, and Gateway recovery.
The owner confirmed runtime readiness, shutdown, full first-track playback, a three-second second session, attribution cleanup, and exit code 0.
The [runtime acceptance report](docs/testing/results/2026-12-03-persistent-runtime-acceptance.md) (Russian) records these checks and the observed initial audio delay.
Discord OAuth sign-in, opaque cookie sessions, logout, and accessible server/channel lists are implemented.
Automated tests use a substitute provider; the owner confirmed live Discord OAuth acceptance and successful full checks and build.
The [OAuth acceptance report](docs/testing/results/2026-12-03-discord-oauth-acceptance.md) (Russian) records the confirmation and its evidence limits.
Browser play/stop controls and authenticated SSE snapshots are implemented for the approved track on a configured test server.
Automated HTTP and production browser tests use substitute services; the owner confirmed the expected live web-playback behavior and successful checks.
The [web playback acceptance report](docs/testing/results/2026-12-03-web-playback-acceptance.md) (Russian) records the confirmation and its limits.
A bounded per-server web queue and navigation history are implemented for repeated occurrences of the approved track.
Next/previous, remove, drag-and-drop, and keyboard reorder share the server order across tabs; live queue acceptance is pending.
Search, saved playlists, and broader music service integrations remain planned.
The [next player design](docs/design/player-experience.md) (Russian) defines the broader ordinary/tunnel player and mini-window concept; visualization and window features remain planned. Queue/history behavior is documented in the implemented queue contract.

## Planned capabilities

- Sign in with Discord and control playback from a dedicated web page.
- Select an available server and voice channel through the interface.
- Find and select tracks from a permitted catalog as source support expands.
- Play tracks sequentially with a separate queue for each server.
- Pause, resume, skip, and stop playback.
- Save playlists and add them to the playback queue.
- Configure server-specific behavior.

YouTube and Spotify integrations require separate investigation of available APIs,
playback options, access conditions, and service limitations.

## Development requirements

- Node.js 24.23.0 or a newer release within Node.js 24.
- npm 11.21.3 or a newer release within npm 11.

The reference versions are recorded in `.nvmrc` and `package.json`.

## Install and verify

From the repository root:

```powershell
npm ci
npm run setup:ffmpeg
npm run setup:web-tests
npm run check
```

The current music pilot uses a pinned Windows x64 FFmpeg 9.1 build installed locally by `setup:ffmpeg`.
That explicit setup command downloads and verifies the tool.
`setup:web-tests` explicitly installs the pinned Playwright headless Chromium and support files under `tools/browsers/`.
Normal checks use local HTTP and bundled audio fixtures; they do not connect to Discord or Audius.
The check command verifies formatting, lint rules, types, the build, and tests.
The checks cover core request handling, dependency boundaries, compiled entry points, configuration,
controlled voice lifecycle failures, real offline Opus packet reading / native DAVE initialization,
and a production Next.js page running in Chromium against the actual HTTP adapter.
The web test builds an isolated project without local `.env` files.
The owner confirmed standard workspace installation, browser setup, the full check, and local page behavior.
The [acceptance report](docs/testing/results/2026-12-03-web-architecture-acceptance.md) distinguishes those results from the earlier Codex environment limitations.

## Run the development entry point

```powershell
npm run build:server
npm start
```

## Run the web foundation

In one terminal at the repository root:

```powershell
npm.cmd run http:smoke
```

In another terminal:

```powershell
npm.cmd run web:dev
```

Open `http://127.0.0.1:3000`.
The page confirms the API connection and reports that the service is not ready: this HTTP smoke does not start Discord.
Stopping the API and rechecking shows a connection error; restarting it allows another check.
This HTTP smoke keeps sign-in unavailable. Real sign-in uses the persistent backend and OAuth settings described below.
The [web smoke guide](docs/testing/web-architecture-smoke-testing.md) (Russian) describes expected states and alternate ports.
`build` builds both applications; `build:server` and `build:web` build them independently.
A production web preview uses `build:web` followed by `web:start`; its API origin is selected at build time.

## Run the persistent backend

Populate the existing local `.env` with `DISCORD_TOKEN`, `DISCORD_GUILD_ID`, and `DISCORD_TEXT_CHANNEL_ID`.
`SERVER_PORT` defaults to `3001`; the backend binds to `127.0.0.1`.
Stop `http:smoke` before starting this service on the same port.

```powershell
npm.cmd run server:start
```

`/api/health` returns `200` while the Discord runtime is ready and `503` while unavailable.
The existing page can display this readiness. Playback routes and buttons are not implemented yet.
Ctrl+C requests session cleanup and closes the HTTP server and Discord client.

The explicit two-session diagnostic uses the same client for a complete track and a second playback stopped after three seconds.
Stop the persistent service first, set `DISCORD_TEST_USER_ID` to the listener's own Discord user ID,
and join `DISCORD_VOICE_CHANNEL_ID` with that account.

```powershell
npm.cmd run session:smoke
```

The [persistent runtime test guide](docs/testing/persistent-runtime-testing.md) (Russian) defines the live acceptance checks.
The diagnostic checks real membership and channel permissions; it is a local command, not an unauthenticated HTTP playback route.

## Run Discord sign-in

Use the existing bot application in the Discord Developer Portal and register this OAuth2 redirect:

```text
http://127.0.0.1:3000/auth/discord/callback
```

Add these backend settings to the root `.env`:

```dotenv
DISCORD_CLIENT_ID=<application client ID>
DISCORD_CLIENT_SECRET=<application client secret>
WEB_PUBLIC_ORIGIN=http://127.0.0.1:3000
WEB_ALLOW_INSECURE_HTTP=true
```

Run `server:start` and `web:dev` in separate terminals and open `http://127.0.0.1:3000`.
The page supports sign-in, server/channel selection, access refresh, and logout.
Access refresh confirms the session and server list before loading channels, with a separate bounded deadline for each read.
Refreshing the same session keeps the active player subscription; a backend restart requires signing in again.
Temporary access failures can be retried with the refresh control; playback commands are not replayed.
Returning to the page rechecks the local sign-in without reloading the same account's server/channel lists.
Use access refresh after moving voice channels in Discord; a failed channel list also offers a channel-only retry.


Select a server and voice channel, join that channel in Discord, and use the play, pause/resume, and stop controls.
The page shows preparation, playback, cleanup, connection status, and the bot's last confirmed audio position.
Pause retains the current track and voice connection. A continuous pause is limited to ten minutes; source or permission failures may end it earlier.
The position bar is read-only. Use the add control to append occurrences, next/previous to navigate, and row controls to remove or reorder upcoming items.
A pointer drag previews placement; keyboard move uses arrows/Home/End, Enter to confirm, and Escape to cancel. The confirmed server order is shared across tabs.
Tracks advance in one voice connection. A transition made while paused sends no new music until explicit resume; it does not reset the continuous pause deadline.
Stop clears upcoming items; failure retains unplayed items for display. History is held in memory, with at most 50 upcoming and 20 prior occurrences.
Seeking, visualizations, saved playlists, and a mini-player remain planned.
The [queue acceptance procedure](docs/testing/playback-queue-testing.md) (Russian) defines the pending live scenarios.
Current Google Chrome and Microsoft Edge are the primary browser targets.
Closing the page or signing out preserves music.
The [pause and position procedure](docs/testing/player-pause-testing.md) (Russian) defines live acceptance.
The [web playback procedure](docs/testing/web-playback-testing.md) (Russian) describes manual acceptance.
Without OAuth settings, backend health and existing smoke commands remain available; sign-in reports unavailable.
The [OAuth test guide](docs/testing/discord-oauth-testing.md) (Russian) defines setup and live acceptance.

## Run the queue architecture smoke test

Follow the [queue architecture procedure](docs/testing/queue-architecture-testing.md) (Russian).
Stop other processes using the same bot and join the configured voice channel with the configured test user.

```powershell
npm.cmd run queue:smoke
```

This separate diagnostic plays two occurrences of the approved track in one voice connection.
The first plays completely; the second stops three seconds after playback starts, then attribution and the connection are cleaned up.
The console shows preparation and item transitions. Confirm audibility and connection continuity with a listener.
The diagnostic retains its two-item behavior alongside the implemented persistent web queue.
`session:smoke` still checks two independent single-track sessions. The [queue implementation report](docs/testing/results/2026-12-04-web-queue.md) (Russian) separates automated evidence from pending live acceptance.

## Run the voice smoke test

Follow the [voice test guide](docs/testing/discord-voice-smoke-testing.md) (Russian) to install the bot
on a private test server and populate a local `.env` from `.env.example`.
With a listener in the configured voice channel, run:

```powershell
npm run voice:smoke
```

This separate command connects once, plays a quiet two-second signal, and closes the client.
Confirm audibility with the listener; a successful exit alone is insufficient.
The [fixture documentation](fixtures/audio/README.md) records its origin and generation parameters.

## Run the music pilot

Follow the [Audius pilot guide](docs/testing/audius-source-pilot-testing.md) (Russian).
Keep the existing Discord values in `.env` and add `DISCORD_TEXT_CHANNEL_ID` and `AUDIUS_TRACK_ID=B0aN9`.
With a listener in the voice channel, run:

```powershell
npm run music:smoke
```

The bot publishes temporary attribution, plays the approved three-minute track, and removes the message on completion.
Loss of required voice permissions or server muting cancels playback and runs cleanup; the one-shot command exits with code 1.
Revoking only SendMessages after attribution was posted lets the current track finish; successful completion and cleanup exit with code 0.
Each new invocation checks permissions again; canceled sessions do not resume automatically.
The [source preflight report](docs/testing/results/2026-12-02-audius-source-preflight.md) records the track approval and conversion result.
The pilot supports one approved track; it does not provide general search or a queue.

## Documentation

- [Development workflow](docs/rules/development-workflow.md) — internal documentation in Russian.
- [Local development](docs/development.md) — internal documentation in Russian.
- [Project roadmap](docs/roadmap/general-roadmap.md) — internal documentation in Russian.
- [Architecture decisions](docs/decisions/README.md) — internal documentation in Russian.
- [Web architecture and implementation status](docs/architecture/web-control.md), [API contract](docs/contracts/web-playback-api.md), and [test plan](docs/testing/web-control-testing.md) — internal documentation in Russian; implementation status is recorded per stage.
- [Queue and history contract](docs/contracts/playback-queue-api.md), [architecture](docs/architecture/queue-playback.md), and [verification procedure](docs/testing/playback-queue-testing.md) — internal documentation in Russian; live web queue acceptance is pending.
- [First music-source evaluation](docs/research/music-source-evaluation.md) — internal documentation in Russian.
- [Changelog](docs/CHANGELOG.md).
