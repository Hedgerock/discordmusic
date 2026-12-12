# Unreleased: Changed (1)

[Back to index][navigation]

- Playback snapshots allow 512 KiB for up to 171 distinct track cards. New
  frozen-source commands use a separate 32 KiB body budget; legacy playlist
  commands retain 16 KiB and ordinary commands retain 4 KiB.

- Source cancellation waits for pending metadata and audio child processes.
  FFmpeg and source cleanup run concurrently and both complete before the next
  track opens; original source failures survive cleanup cancellation.

- Recorded successful functional acceptance of the player workspace, playlist
  adding, and queue regression checks. Detailed release browser compatibility
  and production YouTube integration retain separate acceptance steps.

- The player workspace keeps the header and footer visible, uses an expandable
  server/channel list, and places playlist import below the queue. Reserved
  feedback regions prevent loading and command responses from shifting controls.
  SVG actions expose keyboard-accessible tooltips without intercepting the
  pointer. A fixed-size Discord avatar falls back to initials. Existing audio
  behavior and renderer budgets are preserved; Spotify remains deferred.

- Code formatting now uses four spaces, double quotes, LF, and an 80-column
  guide, with enforced control blocks, statement spacing, and React hook
  separation. Source imports use `@discordmusic/*` and `@discordmusic/web/*`;
  server builds rewrite aliases for native Node.js execution. Import sorting
  preserves local order, comments, side-effect barriers, and reexports.

- Added `lint:fix`, `style:fix`, and `style:check`; the main check retains
  style, type, build, and behavioral coverage.

- Selecting the next or previous track from pause now starts the selected track
  after preparation. Successful navigation cancels the old pause deadline;
  rejected navigation and future-queue editing retain pause.

[navigation]: ../CHANGELOG.md
