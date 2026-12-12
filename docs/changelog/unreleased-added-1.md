# Unreleased: Added (1)

[Back to index][navigation]

- YouTube extractor exits now carry bounded diagnostic categories for HTTP
  rejection, network timeout, closed connection, incomplete download, closed
  output, access confirmation, unavailable format, or process interruption. Raw
  stderr and media URLs are not retained or published. The long-pause repeat
  identified a closed connection; bounded HTTP continuation has separate
  acceptance checks.

- An opt-in pinned YouTube adapter feeds complete streams into the existing
  queue and shared voice session. Track, ordinary Playlist, and bounded Radio
  modes use session-bound frozen previews with immutable versioned cards, atomic
  admission, and command receipt replay. Offline audio, HTTP, and browser checks
  cover the new path. Live full-track, 30–75 second pause, continued-playback,
  and automatic-transition controls passed for the tested recordings; broader
  release compatibility remains pending.

- The import header separates Track / Playlist / Radio without restarting the
  player. Track mode accepts the seed from a radio link; Radio mode freezes up
  to 25 entries. Ordinary playlists retain explicit 50/100/150 windows. Saved
  playlists remain a future feature.

- Discord server icons appear in the room picker using a bounded public CDN URL
  and fixed-size initials fallback. Server access checks and OAuth scopes are
  unchanged.

- A separate pinned YouTube source probe inspects one public video or up to 25
  radio entries and decodes a short seed sample without starting Discord.
  Metadata output excludes media URLs and credentials; cancellation, output
  budgets, and child cleanup are bounded. The live pilot passed for one video
  and a 25-entry radio slice, with five seconds of seed audio decoded in each
  run. The web queue integration has separate accepted full-track and recovery
  controls for the tested recordings; audio for every other radio entry is not
  implied by the pilot.

- Separate serial web and offline audio profiling commands record warmup-based
  repeated measurements, raw windows, environment fingerprints, and explicit
  metric scopes. Web profiles cover both views, three widths, queue updates,
  resize, and pause; audio profiles separate Node.js, analysis worker, and
  FFmpeg counters without changing playback settings.

- Opt-in correlated startup and HTTP/SSE diagnostics measure preparation stages,
  first input and Opus readiness, and cleanup. Browser attempt IDs pass through
  the existing proxy; records distinguish cancellation and stream closure
  without logging private headers, media URLs, or response bodies.

[navigation]: ../CHANGELOG.md
