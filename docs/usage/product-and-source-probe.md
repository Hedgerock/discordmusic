# Status

[Back to index][navigation]

## Status

The primary interface is a Next.js web panel backed by a persistent Node.js
Discord service. Playback retains the approved Audius control and adds an opt-in
pinned YouTube adapter. Repeated queue entries have separate occurrence IDs.
Live full-track playback, 30–75 second pauses, continued playback, and automatic
transitions passed for the tested recordings. The [recovery acceptance][doc-1]
records the reported controls and backend evidence (Russian). The
[implementation review][doc-2] records the initial automated results and live
acceptance boundary (Russian).

Audio uses bounded HTTP chunks and at most two recoveries per download.
Confirmed byte progress and a resume guard reject replacement bytes; metadata
and extraction retries remain disabled. The [acceptance procedure][doc-3]
remains available for regression checks.

Two Discord accounts passed the [shared-room checks][shared-room] in Chrome and
Edge. After a [backend restart][restart], sign in again in the open tab, select
the room, and start playback explicitly. The queue starts empty.

Live checks covered the two-minute wait after the queue ends, automatic voice
channel selection, and per-server text channel setup.

Long voice channel lists scroll within the expanded server. When you leave the
link field, a compact label identifies the source and import mode. A verified
single track also shows its title. Focus the field to edit or copy the full URL.

Next on the [beta checklist][beta] is English alongside Russian. The remaining
checks cover readability, visual refinements, a public Privacy Policy and Terms
of Service, security, load, and final acceptance in Chrome and Edge before
deployment. Preparation delay is tracked separately.

The planned sidebar will show connected platforms and the project's YouTube Data
API quota usage. Ordinary playlist imports use the project's API key. The
current radio preview uses up to 25 entries without signing in to YouTube. It
can differ from a personal Mix. Importing personal Mixes depends on confirmed
API support and permission to use the results in a shared room.

- **Capability:** Discord OAuth and server/channel selection **State:**
  Implemented; live verification recorded

- **Capability:** Start, stop, pause, resume, and playback position **State:**
  Implemented; live verification recorded

- **Capability:** Per-server queue, history, next/previous, and reorder
  **State:** Shared control passed. Cross-tab reordering still needs a manual
  check.

- **Capability:** Tunnel, ordinary spectrum, and color controls **State:**
  Implemented; live verification recorded

- **Capability:** YouTube track, playlist, and bounded radio import **State:**
  Implemented behind an opt-in flag; tested live controls passed

- **Capability:** YouTube Music track and public-playlist links **State:**
  Planned as a dedicated [acceptance and completion iteration][youtube-music];
  existing URL parsing does not establish end-to-end support

- **Capability:** Spotify playlist links **State:** Planned; source access and
  playback require verification

- **Capability:** Search, saved playlists, seeking, and mini-window **State:**
  Planned

Automated HTTP/browser tests use substitute services; local FFmpeg tests
exercise real audio conversion. Live observations and their limits are recorded
in the [music][doc-4], [runtime][doc-5], and [OAuth][doc-6] reports (Russian).

The [web playback acceptance][doc-7], [queue review][doc-8], [navigation
acceptance][doc-9], and [renderer acceptance][doc-10] distinguish passed checks
from open scenarios. The [player design][doc-11] defines the tunnel as the
primary view and retains the ordinary player as an alternative.

Audio analysis is connected to backend sessions through one bounded shared pool.
Authorized `visualization` events use the existing playback SSE subscription.
The page consumes these features through the same subscription: a WebGL2 tunnel
is the default view, and a Canvas 2D spectrum is the alternative and fallback.
Local view/color settings preserve music, while pause, reduced motion, hidden
tabs, and stale data suspend animation. See the [renderer architecture][doc-12],
[live renderer procedure][doc-13], and [accepted server-stage results][doc-14]
(Russian).

## First release target

The immediate release now prioritizes YouTube video links, a bounded radio
queue, and a presentable web player. Spotify work is deferred. The room
workspace now keeps the header and footer visible, uses an expandable room
picker, and places the import form above the queue. Reserved feedback areas keep
loading and command messages from shifting the player. SVG actions include
pointer-transparent keyboard-accessible tooltips, and the profile shows a
fixed-size avatar with an initials fallback. The import header separates **Track
/ Playlist / Radio**.

The **Add immediately** option is enabled when the panel opens. Search adds a
track to the queue or starts it in the selected room if playback is idle. For
playlists and radio, the server checks up to three entries at a time and appends
verified tracks in order as space allows. Closing the tab leaves the
[import][imports] running. Open history to see which entries were skipped and
why. Ordinary playlists read up to 150 positions, and radio reads up to 25.
Disable automatic adding to preview and select entries manually.

The queue and history show who added each track. Hover over the nickname or
focus it with the keyboard to see the participant's avatar or initials. The
tooltip omits the Discord account ID.

Track mode uses the selected video even from a radio URL; Radio mode freezes up
to 25 entries. Ordinary playlists retain explicit 50/100/150 windows. The pinned
YouTube adapter feeds the existing queue and shared voice connection; source
metadata is admitted from a session-bound preview instead of browser-provided
cards. Saved-playlist editing remains planned.

`youtube:probe` separately checks a pinned YouTube extractor, public radio
metadata, and a short decoded seed sample. It does not start Discord or verify a
complete track.

The [live source pilot][doc-15] passed for one video and a bounded 25-entry
radio slice; both runs decoded five seconds of the seed and exited with code 0.
Audio for the remaining entries and full-track playback remain unverified by
that pilot. The web integration now has separate offline coverage and accepted
live recovery controls for the tested recordings.

The workspace includes fixed-size server icons, connected room-tree branches,
and shared tooltips that stay inside the visible viewport. [Functional
acceptance][doc-16] records successful reported control checks, playlist adding,
queue behavior, tests, and builds. A detailed browser/version matrix remains
part of pre-release compatibility checks. See the [source probe
procedure][doc-17] and [ADR-0027][doc-18] (Russian) for setup and acceptance
steps.

The first release focuses on the existing web player, YouTube links, and shared
control by participants in the same Discord voice channel. Bounded YouTube
preview and selected-item appending are implemented; Spotify integration is
deferred. Set `YOUTUBE_PLAYBACK_ENABLED=1` in the local backend `.env` after
`npm.cmd run setup:youtube-probe` to enable YouTube playback. The default is
disabled and preserves the Audius control. `YOUTUBE_API_KEY` is required for
ordinary playlist metadata, not Track or Radio mode. Restart the backend after
changing the flag. See the [web YouTube procedure][doc-19], [source
architecture][doc-20], and [API contract][doc-21] (Russian).

Source feasibility comes first: reading playlist metadata does not provide an
audio stream for Discord. New Spotify development-mode apps have restricted
playlist access and a small authorized-user allowance. Provider support and
playback conditions must be verified before implementation is presented as
complete.

General catalog search, a saved-playlist editor, seeking, and the mini-window
follow the first beta. See the [release plan][doc-22] for current priorities and
[ADR-0018][doc-23] for the original scope (Russian).

## Inspect a playlist source

`playlist:probe` reads up to five items from a public or unlisted YouTube
playlist and searches Audius for review candidates. Add a YouTube Data API v3
key to the local `.env` as `YOUTUBE_API_KEY`, then run:

```powershell
$env:PLAYLIST_PROBE_URL = 'https://www.youtube.com/playlist?list=YOUR_PLAYLIST_ID'
npm.cmd run playlist:probe
```

Use `PLAYLIST_PROBE_URL` for npm execution, especially on Windows: the URL is
inherited as data instead of being inserted into a shell command. Direct Node.js
execution still accepts one URL argument, which takes precedence over the
environment variable. YouTube Mix/radio links (`list=RD...`) are outside the
current probe scope; use a separately created public or unlisted playlist.

This metadata-only diagnostic does not start Discord, download audio, or change
the queue. Every candidate requires review; `audioVerified` remains `false`, and
`hasMore` identifies an incomplete playlist sample. Missing candidates and
provider failures have different statuses. An exit code of `0` reports a
completed metadata probe, not verified playback. Spotify access and importing
beyond the bounded preview remain pending. See the [probe guide][doc-24] and
[ADR-0019][doc-25] (Russian).

The [live metadata acceptance][doc-26] records five inspected YouTube items,
candidates for two items, and no confirmed recording matches in the submitted
sample. This verifies the metadata probe; new-track audio playback and catalog
coverage remain unverified.

Schema 2 adds YouTube duration, a Topic-channel artist hint, bounded fallback
search, and ranked metadata assessments. Every candidate still requires review,
including `metadata_aligned`; the probe never selects or plays a recording
automatically. Up to two searches per item are allowed, with at most two active
searches and five displayed candidates per item. See [ADR-0020][doc-27] and the
[comparison procedure][doc-28] (Russian).

The [schema 2 live acceptance][doc-29] covers nine candidates with metadata
differences and a separate known-track control that returned `metadata_aligned`.
Both probes exited successfully; full checks and the build were confirmed. This
accepts metadata assessment only. The separate audio pilot below covers one
approved Audius mapping. The opt-in YouTube playback adapter is verified
separately. Spotify remains planned.

[doc-1]: ../testing/results/2026-12-12-youtube-recovery-acceptance.md
[doc-2]: ../testing/results/2026-12-08-youtube-web-playback.md
[doc-3]:
  ../testing/youtube-web-playback-testing.md#приёмка-ограниченного-http-продолжения
[doc-4]: ../testing/results/2026-12-02-audius-live-smoke.md
[doc-5]: ../testing/results/2026-12-03-persistent-runtime-acceptance.md
[doc-6]: ../testing/results/2026-12-03-discord-oauth-acceptance.md
[doc-7]: ../testing/results/2026-12-03-web-playback-acceptance.md
[doc-8]: ../testing/results/2026-12-04-web-queue-precommit-review.md
[doc-9]: ../testing/results/2026-12-05-manual-navigation-acceptance.md
[doc-10]: ../testing/results/2026-12-05-visualization-ui-acceptance.md
[doc-11]: ../design/player-experience.md
[doc-12]: ../architecture/visualization-client.md
[doc-13]: ../testing/visualization-ui-testing.md
[doc-14]: ../testing/results/2026-12-05-visualization-sse-acceptance.md
[doc-15]: ../testing/results/2026-12-07-youtube-source-live-acceptance.md
[doc-16]: ../testing/results/2026-12-07-player-workspace-acceptance.md
[doc-17]: ../testing/youtube-source-probe-testing.md
[doc-18]:
  ../decisions/records/ADR-0027-youtube-source-pilot-and-player-workspace.md
[doc-19]: ../testing/youtube-web-playback-testing.md
[doc-20]: ../architecture/youtube-playback.md
[doc-21]: ../contracts/youtube-source-api.md
[doc-22]: ../roadmap/first-release.md
[doc-23]: ../decisions/records/ADR-0018-link-playlist-release-scope.md
[doc-24]: ../testing/playlist-source-probe-testing.md
[doc-25]: ../decisions/records/ADR-0019-cross-catalog-source-probe.md
[doc-26]: ../testing/results/2026-12-06-playlist-probe-acceptance.md
[doc-27]: ../decisions/records/ADR-0020-recording-metadata-assessment.md
[doc-28]: ../testing/playlist-source-probe-testing.md#ручное-сравнение-версии-2
[doc-29]: ../testing/results/2026-12-06-recording-metadata-live-review.md
[navigation]: ../../README.md
[youtube-music]: ../roadmap/youtube-music.md
[shared-room]: ../testing/shared-room-testing.md
[beta]: ../roadmap/first-release.md#до-запуска-беты
[restart]:
  ../testing/persistent-runtime-testing.md#перезапуск-во-время-воспроизведения
[imports]: ../contracts/progressive-playlist-import.md
