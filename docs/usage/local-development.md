# Run the playlist audio pilot

[Back to index][navigation]

## Run the playlist audio pilot

`playlist:smoke` takes a complete small YouTube playlist and plays explicitly
admitted items through the existing Audius and Discord queue runtime. The only
reviewed binding is YouTube video `jE0zl_cQnQY` to `audius:B0aN9` (Purrple Cat —
Secret of the Forest). Search results and `metadata_aligned` do not authorize
other recordings.

Stop `server:start` and other voice smoke processes using this bot first. Join
the configured voice channel as `DISCORD_TEST_USER_ID`, then run:

```powershell
$env:PLAYLIST_PROBE_URL = 'https://www.youtube.com/playlist?list=YOUR_CONTROL_PLAYLIST_ID'
npm.cmd run playlist:smoke
$LASTEXITCODE
```

The pilot requires the whole playlist to fit within five inspected items and at
most two admitted occurrences. Unmapped items are listed as unavailable; no
admitted items means no Discord connection. Repeated admitted items retain their
order. Every admitted occurrence plays to completion; the pilot does not create
a synthetic repeat or use the three-second stop from `queue:smoke`.

The command checks terminal queue state, cleanup, and one voice connection;
complete audibility still requires manual confirmation. The web player and HTTP
queue are outside this standalone diagnostic. See [ADR-0021][doc-1] and the
[live audio procedure][doc-2] (Russian).

The [live pilot acceptance][doc-3] records a successful single-item run, full
checks, and a production build. Full-track audibility, attribution removal,
voice disconnect, rejection without Speak, and a successful retry after
restoring permissions were confirmed manually. That acceptance covers the
standalone single-item pilot. Selected-item web appending is accepted separately
below; complete playlist import and broader catalogue coverage remain pending.

## Preview a YouTube playlist

The web player also provides a bounded YouTube playlist preview when the backend
has `YOUTUBE_API_KEY` configured. The form initially reads up to 50 items.
**Load more** explicitly expands the prefix to 100 and then 150 items, with at
most three provider pages. Reviewed matches, unavailable entries, source order,
repeats, and the incomplete-list marker are preserved. Reading the preview does
not start playback. Selected available items can be appended together to an
active queue with the explicit add button. The server rechecks the playlist and
access, preserves order and repeats, and rejects the whole batch if it cannot
fit. See the [preview procedure][doc-4] and [ADR-0022][doc-5] (Russian).

The [preview acceptance][doc-6] records confirmation of manual checks, full
checks, and the build, with no defects reported. That report accepts the preview
only. Selected-item appending has a separate [procedure][doc-7], [API
contract][doc-8], and [ADR-0024][doc-9] (Russian).

The [batch acceptance][doc-10] records successful project checks and four
confirmed manual scenarios: one explicit append, continuous sound and animation,
preserved pause, and navigation followed by stop and restart. The applied files
match the reviewed implementation; no defects were reported.

Without an active session, the form now offers **Play selected**: the first item
becomes current and the remaining selected items form one initial queue. The
legacy control path revalidates the source; the opt-in YouTube path uses the
frozen preview. Both revalidate access, runtime, and observed revision before
publishing the session. A lost response triggers state recovery without
automatically repeating the command. See the [start procedure][doc-11], [start
API][doc-12], and [ADR-0025][doc-13] (Russian).

The [initial-start acceptance][doc-14] records successful checks and build,
complete audibility and cleanup, restart after stopping, preserved pause when
appending, and rejection without Speak followed by recovery. The applied files
match the reviewed implementation; no defects were reported.

Selected loaded items can be started or appended as one batch, with at most 150
occurrences. An unchanged prefix preserves earlier choices; a changed prefix
clears the selection for review. A failed or cancelled expansion keeps the
earlier preview. Reaching the read budget keeps the list explicitly incomplete
when more items exist.

The web preview uses schema 2; backend and frontend must be updated together.
Legacy playlist bodies allow 16 KiB; opt-in `/source` bodies allow 32 KiB. Other
commands retain 4 KiB. Preview responses and playback snapshots are bounded to
512 KiB. See the [pagination contract][doc-15], [test procedure][doc-16], and
[ADR-0026][doc-17] (Russian). The [pagination acceptance][doc-18] records
successful checks and build and confirmation of the proposed manual scenarios:
additional windows, explicit read limits, controls during loading, and restart
of the short control playlist. The applied files match the reviewed
implementation; no failed checks were reported.

Spotify, saved-playlist editing, and reading beyond three pages or 150 items
remain pending. The sections above also retain the acceptance history of the
earlier Audius control path.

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

The current music pilot uses a pinned Windows x64 FFmpeg 9.1 build installed
locally by `setup:ffmpeg`. That explicit setup command downloads and verifies
the tool. `setup:web-tests` explicitly installs the pinned Playwright headless
Chromium and support files under `tools/browsers/`. Normal checks use local HTTP
and bundled audio fixtures; they do not connect to Discord or Audius. The check
command verifies formatting, lint rules, types, the build, and tests.

The checks cover core request handling, dependency boundaries, compiled entry
points, configuration, controlled voice lifecycle failures, real offline Opus
packet reading / native DAVE initialization, and a production Next.js page
running in Chromium against the actual HTTP adapter. The web test builds an
isolated project without local `.env` files. Standard workspace installation,
browser setup, the full check, and local page behavior passed verification. The
[acceptance report][doc-19] distinguishes those results from the earlier Codex
environment limitations.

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

Open `http://127.0.0.1:3000`. The page confirms the API connection and reports
that the service is not ready: this HTTP smoke does not start Discord. Stopping
the API and rechecking shows a connection error; restarting it allows another
check. This HTTP smoke keeps sign-in unavailable. Real sign-in uses the
persistent backend and OAuth settings described below. The [web smoke
guide][doc-20] (Russian) describes expected states and alternate ports. `build`
builds both applications; `build:server` and `build:web` build them
independently. A production web preview uses `build:web` followed by
`web:start`; its API origin is selected at build time.

[doc-1]: ../decisions/records/ADR-0021-approved-playlist-audio-pilot.md
[doc-2]: ../testing/playlist-audio-pilot-testing.md
[doc-3]: ../testing/results/2026-12-07-playlist-audio-acceptance.md
[doc-4]: ../testing/web-playlist-preview-testing.md
[doc-5]: ../decisions/records/ADR-0022-web-playlist-preview.md
[doc-6]: ../testing/results/2026-12-07-web-playlist-preview-acceptance.md
[doc-7]: ../testing/playlist-batch-import-testing.md
[doc-8]: ../contracts/playlist-batch-api.md
[doc-9]: ../decisions/records/ADR-0024-atomic-playlist-append.md
[doc-10]: ../testing/results/2026-12-07-atomic-playlist-import-acceptance.md
[doc-11]: ../testing/playlist-start-testing.md
[doc-12]: ../contracts/playlist-start-api.md
[doc-13]: ../decisions/records/ADR-0025-playlist-start-without-active-session.md
[doc-14]: ../testing/results/2026-12-07-playlist-initial-start-acceptance.md
[doc-15]: ../contracts/playlist-pagination-api.md
[doc-16]: ../testing/playlist-pagination-testing.md
[doc-17]: ../decisions/records/ADR-0026-bounded-playlist-pagination.md
[doc-18]: ../testing/results/2026-12-07-playlist-pagination-acceptance.md
[doc-19]: ../testing/results/2026-12-03-web-architecture-acceptance.md
[doc-20]: ../testing/web-architecture-smoke-testing.md
[navigation]: ../../README.md
