# Discord Music

[Documentation][navigation] · [Get started](#get-started) · [Roadmap][roadmap]

**Your music room in Discord.**

Listen together, manage the queue, and watch the music move from one web player.
Audio plays in your Discord voice channel; the browser provides the controls.

**In preview:** ![Discord][discord-icon] Discord · ![YouTube][youtube-icon]
YouTube (opt-in).

**Planned:** ![YouTube Music][youtube-music-icon] YouTube Music ·
![YouTube Shorts][youtube-icon] YouTube Shorts · ![Spotify][spotify-icon]
Spotify.

<a id="discord-music-bot"></a> <a id="status"></a>

**Self-hosted preview.** YouTube playback is available through an opt-in
adapter. Two Discord accounts successfully shared playback control in Chrome and
Edge. [Acceptance results][shared-room-testing]

![Discord Music with listeners, the tunnel and a shared queue][player-preview]

_A sample room and queue in Russian. Select EN in the header for English._

## What you can do

- **Play from a link:** select a YouTube track, a public playlist, or a bounded
  radio queue of up to 25 entries. Recognized links show a compact label when
  you leave the field. Focus it again to edit or copy the full URL.
- **Control playback:** play, pause, resume, stop, and move to the next or
  previous track. The page shows the bot's confirmed playback position.
- **Build the queue:** keep up to 150 upcoming tracks, reorder with drag and
  drop or keyboard controls, and browse the last 20 history entries.
- **Add in one action:** search with automatic adding enabled and see which
  entries did not fit. Each queued occurrence shows who added it.
- **Choose the mood:** switch between the audio-reactive tunnel and spectrum,
  adjust colors, and use reduced motion.
- **Follow your room.** The player detects your Discord voice channel and
  follows room changes. Each server supports one active playback room. Long
  voice channel lists scroll independently, keeping the server name visible.
- **See who's listening.** Your avatar appears first, followed by up to three
  other listeners. A count shows how many more are in the room.
- **Keep listening.** Once the queue and any pending import finish, the bot
  waits up to two minutes for another track while listeners remain.
- **Choose where track information appears.** With server discovery enabled,
  members with Manage Server can [pick a text channel by name][channel-setup].
  Each server keeps its own selection across restarts.

## Platforms

### Available in the current preview

- **Discord** — sign-in, room selection, voice playback, and permission checks.
- **YouTube** — tracks, public playlists, and bounded radio queues through the
  opt-in adapter.

The Audius control path remains available for one explicitly reviewed recording.
It does not provide automatic playback of the complete Audius catalog. The
YouTube adapter is unofficial; source availability can change.

### Planned

- **YouTube Music** — dedicated support and acceptance for track and
  public-playlist links. See the [implementation plan][youtube-music-plan].
- **YouTube Shorts** — music from individual public Short links. See the
  [implementation plan][youtube-shorts-plan].
- **Spotify** — playlist-link integration; provider access and the audio path
  still require verification.

Chrome and Microsoft Edge are the target browsers. The detailed release matrix
remains part of beta acceptance. Current setup scripts target Windows x64.

## Get started

<a id="development-requirements"></a> <a id="install-and-verify"></a>

Use **Node.js 24.23.0** and **npm 11.21.3**, or newer versions within those
major releases. From the repository root in PowerShell:

```powershell
npm.cmd ci
npm.cmd run setup:ffmpeg
npm.cmd run setup:youtube-probe
```

Configure a local `.env` using the [environment template][environment] and
[Discord setup guide][discord-setup]. This includes the bot credentials,
server/text-channel settings, OAuth redirect, and YouTube configuration. Enable
`YOUTUBE_PLAYBACK_ENABLED=1` after installing the pinned extractor.

Terminal 1 — backend:

```powershell
npm.cmd run server:start
```

Terminal 2 — web player:

```powershell
npm.cmd run web:dev
```

Open [the local player](http://127.0.0.1:3000), sign in with Discord, select a
room, and join that voice channel. Paste a supported link and play the selected
tracks. The API runs separately on port `3001` by default.

**After a backend restart**, sign in again and select your room in the open tab.
The queue is kept in memory and starts empty. Playback resumes only when you
start a track. [Recovery checks][restart-testing]

**Backend logs.** The server writes startup, playback failure and shutdown
events to `logs/backend/`. The [monitoring guide][backend-log] explains how to
read the daily files and check service health. A local [metrics
snapshot][metrics] tracks active sessions, gateway connectivity, playback
failures and time to the first playing state for each track.

**Optional Telegram alerts.** Pair a dedicated bot with a private chat using
`npm.cmd run setup:telegram`. Follow the [delivery checks][telegram] to test
notifications and run the monitor independently of the backend.

## Next milestones

<a id="first-release-target"></a>

1. Add English alongside Russian and remember the selected language. Switching
   languages should preserve playback, the queue, and imports in progress.
2. Check readability in both languages and refine the existing layout with
   details inspired by the mascot.
3. Compare the backend's YouTube Data API estimate with Google Cloud. Keep
   project usage in private monitoring and show import availability in the room.
4. Review data handling and publish a Privacy Policy and Terms of Service in
   both languages.
5. Verify access controls and recovery under load, repeat the Chrome and Edge
   checks, and rehearse deployment and rollback before opening the limited beta.

The [beta checklist][beta-plan] tracks acceptance criteria and completed checks.
YouTube Music, YouTube Shorts, Spotify, saved playlists, seeking, and the
mini-player remain [longer-term plans][later]. Preparation latency and code
decomposition are tracked separately.

## Documentation

Detailed setup, diagnostics, and internal contracts live in the documentation.
Internal engineering guides are in Russian; public usage guides are in English.

<a id="inspect-a-playlist-source"></a>

- [Product status and source diagnostics][product-guide].

<a id="run-the-playlist-audio-pilot"></a>
<a id="preview-a-youtube-playlist"></a>
<a id="run-the-development-entry-point"></a> <a id="run-the-web-foundation"></a>

- [Installation, development, and playlist tools][development-guide].

<a id="run-the-persistent-backend"></a> <a id="run-discord-sign-in"></a>
<a id="run-the-offline-audio-analysis-probe"></a>
<a id="run-the-queue-architecture-smoke-test"></a>
<a id="run-the-voice-smoke-test"></a> <a id="run-the-music-pilot"></a>

- [Discord setup, runtime, and smoke checks][runtime-guide].

<a id="performance-profiles"></a> <a id="code-style"></a>

- [Contributing, code style, and performance profiles][contributing-guide].

<a id="audio-fixtures"></a>

- [Audio fixtures and attribution][audio-fixtures].
- [All documentation][navigation], [changelog][changelog], and [visual
  credits][asset-credits].

## Development checks

Install the local browser test tools once, then run the checks and build:

```powershell
npm.cmd run setup:web-tests
npm.cmd run check
npm.cmd run build
```

Documentation formatting and linting use `npm.cmd run format:docs` and
`npm.cmd run lint:docs`. See the [documentation standard][documentation-style].

## License

The project's own code and documentation are available under the [MIT
License][project-license].

Copyright (c) 2026 Dmitriy Vasyliev.

Separately identified third-party materials and tools retain their own licenses.
See the [third-party licensing notes][third-party-licenses] and [visual
credits][asset-credits].

[navigation]: docs/README.md
[roadmap]: docs/roadmap/first-release.md
[beta-plan]: docs/roadmap/first-release.md#до-запуска-беты
[later]: docs/roadmap/first-release/launch-and-follow-up.md#после-первой-беты
[backend-log]: docs/monitoring.md#журнал-backend
[metrics]: docs/monitoring.md#метрики-воспроизведения
[telegram]: docs/monitoring.md#оповещения-в-telegram
[channel-setup]:
  docs/development/sources-and-runtime.md#канал-сообщений-в-панели
[shared-room-testing]: docs/testing/shared-room-testing.md
[restart-testing]:
  docs/testing/persistent-runtime-testing.md#перезапуск-во-время-воспроизведения
[environment]: .env.example
[discord-setup]: docs/usage/runtime-and-smoke-tests.md#run-discord-sign-in
[youtube-music-plan]: docs/roadmap/youtube-music.md
[product-guide]: docs/usage/product-and-source-probe.md
[development-guide]: docs/usage/local-development.md
[runtime-guide]: docs/usage/runtime-and-smoke-tests.md
[contributing-guide]: docs/usage/contributing-and-profiles.md
[audio-fixtures]: fixtures/audio/README.md
[changelog]: docs/CHANGELOG.md
[asset-credits]: docs/assets/README.md
[documentation-style]: docs/rules/documentation-style.md
[player-preview]: docs/assets/player-preview.png
[discord-icon]: docs/assets/platforms/discord.svg
[youtube-icon]: docs/assets/platforms/youtube.svg
[youtube-music-icon]: docs/assets/platforms/youtubemusic.svg
[spotify-icon]: docs/assets/platforms/spotify.svg
[project-license]: LICENSE
[third-party-licenses]: docs/dependencies/licenses.md
[youtube-shorts-plan]: docs/roadmap/youtube-shorts.md
