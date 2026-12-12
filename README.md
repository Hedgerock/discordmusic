# Discord Music Bot

A Discord bot project for shared music listening in voice channels on public and private servers.

## Status

The primary interface is a Next.js web panel backed by a persistent Node.js Discord service.
Playback retains the approved Audius control and adds an opt-in pinned YouTube adapter. Repeated queue entries have separate occurrence IDs.
Live full-track playback, 30–75 second pauses, continued playback, and automatic transitions passed for the tested recordings. The [recovery acceptance](docs/testing/results/2026-12-12-youtube-recovery-acceptance.md) records the reported controls and backend evidence (Russian).
The [implementation review](docs/testing/results/2026-12-08-youtube-web-playback.md) records the initial automated results and live acceptance boundary (Russian).
Audio uses bounded HTTP chunks and at most two recoveries per download. Confirmed byte progress and a resume guard reject replacement bytes; metadata and extraction retries remain disabled. The [acceptance procedure](docs/testing/youtube-web-playback-testing.md#приёмка-ограниченного-http-продолжения) remains available for regression checks.

Preparation delay is tracked separately. Shared-room testing with two accounts, the release browser/version matrix, and deployment remain pending.

| Capability                                            | State                                                          |
| ----------------------------------------------------- | -------------------------------------------------------------- |
| Discord OAuth and server/channel selection            | Implemented; live verification recorded                        |
| Start, stop, pause, resume, and playback position     | Implemented; live verification recorded                        |
| Per-server queue, history, next/previous, and reorder | Implemented; extended multi-client acceptance remains pending  |
| Tunnel, ordinary spectrum, and color controls         | Implemented; live verification recorded                        |
| YouTube track, playlist, and bounded radio import     | Implemented behind an opt-in flag; tested live controls passed |
| Spotify playlist links                                | Planned; source access and playback require verification       |
| Search, saved playlists, seeking, and mini-window     | Planned                                                        |

Automated HTTP/browser tests use substitute services; local FFmpeg tests exercise real audio conversion.
Live observations and their limits are recorded in the [music](docs/testing/results/2026-12-02-audius-live-smoke.md), [runtime](docs/testing/results/2026-12-03-persistent-runtime-acceptance.md), and [OAuth](docs/testing/results/2026-12-03-discord-oauth-acceptance.md) reports (Russian).

The [web playback acceptance](docs/testing/results/2026-12-03-web-playback-acceptance.md), [queue review](docs/testing/results/2026-12-04-web-queue-precommit-review.md), [navigation acceptance](docs/testing/results/2026-12-05-manual-navigation-acceptance.md), and [renderer acceptance](docs/testing/results/2026-12-05-visualization-ui-acceptance.md) distinguish passed checks from open scenarios.
The [player design](docs/design/player-experience.md) defines the tunnel as the primary view and retains the ordinary player as an alternative.

Audio analysis is connected to backend sessions through one bounded shared pool. Authorized `visualization` events use the existing playback SSE subscription.
The page consumes these features through the same subscription: a WebGL2 tunnel is the default view, and a Canvas 2D spectrum is the alternative and fallback.
Local view/color settings preserve music, while pause, reduced motion, hidden tabs, and stale data suspend animation.
See the [renderer architecture](docs/architecture/visualization-client.md), [live renderer procedure](docs/testing/visualization-ui-testing.md), and [accepted server-stage results](docs/testing/results/2026-12-05-visualization-sse-acceptance.md) (Russian).

## First release target

The immediate release now prioritizes YouTube video links, a bounded radio queue, and a presentable web player. Spotify work is deferred.
The room workspace now keeps the header and footer visible, uses an expandable room picker, and places playlist import below the queue. Reserved feedback areas keep loading and command messages from shifting the player. SVG actions include pointer-transparent keyboard-accessible tooltips, and the profile shows a fixed-size avatar with an initials fallback.
The import header separates **Track / Playlist / Radio**. Track mode uses the selected video even from a radio URL; Radio mode freezes up to 25 entries. Ordinary playlists retain explicit 50/100/150 windows.
The pinned YouTube adapter feeds the existing queue and shared voice connection; source metadata is admitted from a session-bound preview instead of browser-provided cards. Saved-playlist editing remains planned.

`youtube:probe` separately checks a pinned YouTube extractor, public radio metadata, and a short decoded seed sample. It does not start Discord or verify a complete track.

The [live source pilot](docs/testing/results/2026-12-07-youtube-source-live-acceptance.md) passed for one video and a bounded 25-entry radio slice; both runs decoded five seconds of the seed and exited with code 0. Audio for the remaining entries and full-track playback remain unverified by that pilot. The web integration now has separate offline coverage and accepted live recovery controls for the tested recordings.

The workspace includes fixed-size server icons, connected room-tree branches, and shared tooltips that stay inside the visible viewport. [Functional acceptance](docs/testing/results/2026-12-07-player-workspace-acceptance.md) records successful reported control checks, playlist adding, queue behavior, tests, and builds. A detailed browser/version matrix remains part of pre-release compatibility checks.
See the [source probe procedure](docs/testing/youtube-source-probe-testing.md) and [ADR-0027](docs/decisions/records/ADR-0027-youtube-source-pilot-and-player-workspace.md) (Russian) for setup and acceptance steps.

The first release focuses on the existing web player, YouTube links, and shared control by participants in the same Discord voice channel.
Bounded YouTube preview and selected-item appending are implemented; Spotify integration is deferred.
Set `YOUTUBE_PLAYBACK_ENABLED=1` in the local backend `.env` after `npm.cmd run setup:youtube-probe` to enable YouTube playback. The default is disabled and preserves the Audius control.
`YOUTUBE_API_KEY` is required for ordinary playlist metadata, not Track or Radio mode. Restart the backend after changing the flag.
See the [web YouTube procedure](docs/testing/youtube-web-playback-testing.md), [source architecture](docs/architecture/youtube-playback.md), and [API contract](docs/contracts/youtube-source-api.md) (Russian).

Source feasibility comes first: reading playlist metadata does not provide an audio stream for Discord.
New Spotify development-mode apps have restricted playlist access and a small authorized-user allowance.
Provider support and playback conditions must be verified before implementation is presented as complete.

The delivery order is source verification, playlist import into the existing queue, two-account shared-room acceptance, and a deployed beta.
General catalog search, a saved-playlist editor, seeking, and the mini-window follow the first beta.
The [release plan](docs/roadmap/first-release.md) and [ADR-0018](docs/decisions/records/ADR-0018-link-playlist-release-scope.md) record the scope and outstanding source checks (Russian).

## Inspect a playlist source

`playlist:probe` reads up to five items from a public or unlisted YouTube playlist and searches Audius for review candidates.
Add a YouTube Data API v3 key to the local `.env` as `YOUTUBE_API_KEY`, then run:

```powershell
$env:PLAYLIST_PROBE_URL = 'https://www.youtube.com/playlist?list=YOUR_PLAYLIST_ID'
npm.cmd run playlist:probe
```

Use `PLAYLIST_PROBE_URL` for npm execution, especially on Windows: the URL is inherited as data instead of being inserted into a shell command.
Direct Node.js execution still accepts one URL argument, which takes precedence over the environment variable.
YouTube Mix/radio links (`list=RD...`) are outside the current probe scope; use a separately created public or unlisted playlist.

This metadata-only diagnostic does not start Discord, download audio, or change the queue.
Every candidate requires review; `audioVerified` remains `false`, and `hasMore` identifies an incomplete playlist sample.
Missing candidates and provider failures have different statuses. An exit code of `0` reports a completed metadata probe, not verified playback.
Spotify access and importing beyond the bounded preview remain pending. See the [probe guide](docs/testing/playlist-source-probe-testing.md) and [ADR-0019](docs/decisions/records/ADR-0019-cross-catalog-source-probe.md) (Russian).

The [live metadata acceptance](docs/testing/results/2026-12-06-playlist-probe-acceptance.md) records five inspected YouTube items, candidates for two items, and no confirmed recording matches in the submitted sample.
This verifies the metadata probe; new-track audio playback and catalog coverage remain unverified.

Schema 2 adds YouTube duration, a Topic-channel artist hint, bounded fallback search, and ranked metadata assessments.
Every candidate still requires review, including `metadata_aligned`; the probe never selects or plays a recording automatically.
Up to two searches per item are allowed, with at most two active searches and five displayed candidates per item.
See [ADR-0020](docs/decisions/records/ADR-0020-recording-metadata-assessment.md) and the [comparison procedure](docs/testing/playlist-source-probe-testing.md#ручное-сравнение-версии-2) (Russian).

The [schema 2 live acceptance](docs/testing/results/2026-12-06-recording-metadata-live-review.md) covers nine candidates with metadata differences and a separate known-track control that returned `metadata_aligned`.
Both probes exited successfully; full checks and the build were confirmed.
This accepts metadata assessment only. The separate audio pilot below covers one approved mapping; new audio sources and Spotify remain pending.

## Run the playlist audio pilot

`playlist:smoke` takes a complete small YouTube playlist and plays explicitly admitted items through the existing Audius and Discord queue runtime.
The only reviewed binding is YouTube video `jE0zl_cQnQY` to `audius:B0aN9` (Purrple Cat — Secret of the Forest).
Search results and `metadata_aligned` do not authorize other recordings.

Stop `server:start` and other voice smoke processes using this bot first.
Join the configured voice channel as `DISCORD_TEST_USER_ID`, then run:

```powershell
$env:PLAYLIST_PROBE_URL = 'https://www.youtube.com/playlist?list=YOUR_CONTROL_PLAYLIST_ID'
npm.cmd run playlist:smoke
$LASTEXITCODE
```

The pilot requires the whole playlist to fit within five inspected items and at most two admitted occurrences.
Unmapped items are listed as unavailable; no admitted items means no Discord connection.
Repeated admitted items retain their order. Every admitted occurrence plays to completion; the pilot does not create a synthetic repeat or use the three-second stop from `queue:smoke`.

The command checks terminal queue state, cleanup, and one voice connection; complete audibility still requires manual confirmation.
The web player and HTTP queue are outside this standalone diagnostic.
See [ADR-0021](docs/decisions/records/ADR-0021-approved-playlist-audio-pilot.md) and the [live audio procedure](docs/testing/playlist-audio-pilot-testing.md) (Russian).

The [live pilot acceptance](docs/testing/results/2026-12-07-playlist-audio-acceptance.md) records a successful single-item run, full checks, and a production build.
Full-track audibility, attribution removal, voice disconnect, rejection without Speak, and a successful retry after restoring permissions were confirmed manually.
That acceptance covers the standalone single-item pilot.
Selected-item web appending is accepted separately below; complete playlist import and broader catalogue coverage remain pending.

## Preview a YouTube playlist

The web player also provides a bounded YouTube playlist preview when the backend has `YOUTUBE_API_KEY` configured.
The form initially reads up to 50 items. **Load more** explicitly expands the prefix to 100 and then 150 items, with at most three provider pages.
Reviewed matches, unavailable entries, source order, repeats, and the incomplete-list marker are preserved.
Reading the preview does not start playback. Selected available items can be appended together to an active queue with the explicit add button.
The server rechecks the playlist and access, preserves order and repeats, and rejects the whole batch if it cannot fit.
See the [preview procedure](docs/testing/web-playlist-preview-testing.md) and [ADR-0022](docs/decisions/records/ADR-0022-web-playlist-preview.md) (Russian).

The [preview acceptance](docs/testing/results/2026-12-07-web-playlist-preview-acceptance.md) records confirmation of manual checks, full checks, and the build, with no defects reported.
That report accepts the preview only. Selected-item appending has a separate [procedure](docs/testing/playlist-batch-import-testing.md), [API contract](docs/contracts/playlist-batch-api.md), and [ADR-0024](docs/decisions/records/ADR-0024-atomic-playlist-append.md) (Russian).

The [batch acceptance](docs/testing/results/2026-12-07-atomic-playlist-import-acceptance.md) records successful project checks and four confirmed manual scenarios: one explicit append, continuous sound and animation, preserved pause, and navigation followed by stop and restart.
The applied files match the reviewed implementation; no defects were reported.

Without an active session, the form now offers **Play selected**: the first item becomes current and the remaining selected items form one initial queue.
The legacy control path revalidates the source; the opt-in YouTube path uses the frozen preview. Both revalidate access, runtime, and observed revision before publishing the session. A lost response triggers state recovery without automatically repeating the command.
See the [start procedure](docs/testing/playlist-start-testing.md), [start API](docs/contracts/playlist-start-api.md), and [ADR-0025](docs/decisions/records/ADR-0025-playlist-start-without-active-session.md) (Russian).

The [initial-start acceptance](docs/testing/results/2026-12-07-playlist-initial-start-acceptance.md) records successful checks and build, complete audibility and cleanup, restart after stopping, preserved pause when appending, and rejection without Speak followed by recovery.
The applied files match the reviewed implementation; no defects were reported.

Selected loaded items can be started or appended as one batch, with at most 150 occurrences.
An unchanged prefix preserves earlier choices; a changed prefix clears the selection for review. A failed or cancelled expansion keeps the earlier preview.
Reaching the read budget keeps the list explicitly incomplete when more items exist.

The web preview uses schema 2; backend and frontend must be updated together. Legacy playlist bodies allow 16 KiB; opt-in `/source` bodies allow 32 KiB. Other commands retain 4 KiB. Preview responses and playback snapshots are bounded to 512 KiB.
See the [pagination contract](docs/contracts/playlist-pagination-api.md), [test procedure](docs/testing/playlist-pagination-testing.md), and [ADR-0026](docs/decisions/records/ADR-0026-bounded-playlist-pagination.md) (Russian).
The [pagination acceptance](docs/testing/results/2026-12-07-playlist-pagination-acceptance.md) records successful checks and build and confirmation of the proposed manual scenarios: additional windows, explicit read limits, controls during loading, and restart of the short control playlist.
The applied files match the reviewed implementation; no failed checks were reported.

Spotify, saved-playlist editing, and reading beyond three pages or 150 items remain pending. The sections above also retain the acceptance history of the earlier Audius control path.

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
Standard workspace installation, browser setup, the full check, and local page behavior passed verification.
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
The page displays this readiness and provides playback controls after Discord sign-in and access verification.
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

Tracks advance in one voice connection. Manual next/previous starts the selected track, including from pause; adding upcoming items preserves the current pause.
Stop clears upcoming items; failure retains unplayed items for display. History is held in memory, with at most 150 upcoming and 20 prior occurrences.
The current track is separate from the 150 upcoming slots. A full queue rejects another item; removing an item makes room again.
See [ADR-0023](docs/decisions/records/ADR-0023-queue-capacity-150.md) and the [queue test procedure](docs/testing/playback-queue-testing.md) (Russian).
The [capacity acceptance](docs/testing/results/2026-12-07-queue-capacity-150-acceptance.md) records confirmation of successful project checks and expected manual queue behavior.
Seeking, saved playlists, and a mini-player remain planned.

Current Google Chrome and Microsoft Edge are the primary browser targets.
Closing the page or signing out preserves music.
The [pause and position procedure](docs/testing/player-pause-testing.md) (Russian) defines live acceptance.
The [web playback procedure](docs/testing/web-playback-testing.md) (Russian) describes manual acceptance.

Without OAuth settings, backend health and existing smoke commands remain available; sign-in reports unavailable.
The [OAuth test guide](docs/testing/discord-oauth-testing.md) (Russian) defines setup and live acceptance.

## Run the offline audio analysis probe

The probe uses the bundled synthetic MP3, pinned FFmpeg, a Worker, and local SDK packet consumption. It does not produce speaker or Discord audio and needs no token or `.env`.

```powershell
npm.cmd run analysis:smoke
$LASTEXITCODE
```

Expect 20 feature frames, no dropped blocks, pause/resume verification, confirmed cleanup, and exit code 0.
The [analysis architecture](docs/architecture/audio-analysis.md) and [verification procedure](docs/testing/audio-analysis-smoke-testing.md) (Russian) describe limits and evidence.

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
- [Visualization event contract](docs/contracts/visualization-events.md), [delivery architecture](docs/architecture/visualization-sse.md), and [verification procedure](docs/testing/visualization-sse-testing.md) — internal documentation in Russian; server-stage acceptance is recorded in the [acceptance report](docs/testing/results/2026-12-05-visualization-sse-acceptance.md).
- [Audio-reactive player architecture](docs/architecture/visualization-client.md) and [renderer acceptance procedure](docs/testing/visualization-ui-testing.md) — internal documentation in Russian; live rendering acceptance is pending.
- [Changelog](docs/CHANGELOG.md).

## Performance profiles

`npm.cmd run profile:web` and `npm.cmd run profile:audio` run explicit serial measurements outside the correctness suite.
They use isolated local fixtures and an own synthetic audio signal, without reading `.env` or connecting to Discord or a music provider.
Results are written to the ignored `profiles/results/` directory.
See the [profiling guide](docs/testing/player-profiling.md) (Russian) for setup, Chrome/Edge selection, and measurement limits.

## Code style

Use `npm.cmd run style:fix` to apply ESLint fixes followed by Prettier, and `npm.cmd run style:check` for validation without writes.
The [code style standard](docs/rules/code-style.md) (Russian) covers imports, React hooks, and project source aliases.
Server builds rewrite source aliases to ordinary relative ESM imports; no runtime alias loader is required.
