# Changelog

[Back to index][navigation]

## Unreleased

Documentation now uses wrapped prose, bounded files and paragraphs,
bidirectional navigation, and one Markdown linter in the main check. Existing
accepted decisions and recorded results retain their factual content; editorial
revisions are tracked through checksum history.

### Added

- The room panel shows Discord sign-in status and YouTube availability. Before
  import, the player explains how public radio can differ from a personal mix.
  This notice also appears when pasting a mix link in Playlist mode with
  automatic import enabled.

- The current voice channel shows the signed-in listener first, followed by up
  to three other listeners and a count of those hidden. Membership changes
  update the avatar row without interrupting playback or refreshing the server
  list.

- The header now offers Russian and English before and after sign-in. The
  browser's language preferences set the default until a manual selection. The
  header, footer, welcome screens, account actions, room selection, message
  channel settings, playback controls and visualizer follow that preference. The
  queue, history and import reports also switch languages, including keyboard
  instructions, verification progress and reasons for skipped tracks. Switching
  languages preserves the link and selection during import. Manual checks in
  Chrome and Edge covered the queue, history and import reports in both
  languages.

- The standalone monitor can alert a private Telegram chat after three
  consecutive failures. It groups backend and web outages and sends a recovery
  message once all monitored targets are ready again. Delivery is opt-in.

- Local metrics track sessions, Discord status, failures and startup times.
  `npm run monitor:youtube` reads the backend's YouTube Data API estimate from
  disk. The player explains import failures without exposing usage or limits.

- The backend writes local JSON Lines events for startup, shutdown, Discord
  connectivity, source failures and cleanup. The log keeps seven UTC dates with
  up to two 1 MiB files per date. Each record contains only a schema version,
  timestamp, level and event name. Detailed diagnostics remain opt-in.

- Members with Manage Server can choose a message channel by name in the web
  player. Saving updates open panels and persists the choice for that server.
  Active sessions and explicit channel IDs prevent changes. The panel reports
  deleted channels and missing bot permissions.

- A local monitor checks the backend and optional web proxy. It records response
  times, alerts after three consecutive failures and reports recovery. The log
  rotates at 1 MiB and keeps one previous file.

- Optional Discord server discovery updates open players after installation,
  removal and reconnect. New servers show a setup notice. Eligible members can
  open a Discord invitation for a specific server. Existing explicit lists
  remain the default.

- The backend saves verified text channels per Discord server in local SQLite.
  Existing environment settings remain valid. Queue, history and login sessions
  still expire on restart.

- Concurrent directory reads for one server share a pending channel request.
  Each listener keeps independent access checks. Playback admission reuses the
  voice channel fetched for that command.

- Open players follow the signed-in listener across Discord voice channels.
  Leaving the active room disables playback and queue controls. Returning
  restores them after a fresh access check. Other listeners keep their music.

- Empty history tabs show the music mascot. Loading and import indicators
  respect the system motion preference.

- A local music mascot greets guests and illustrates room selection, an empty
  queue and empty playlist results. Each state keeps a readable text message.

- The player selects the current Discord voice room on sign-in, page reload and
  access refresh. Manual selection remains available when the room cannot be
  identified. Selecting a room sends no playback command.

- The bot stays in voice for two minutes after the queue and any active import
  finish. The player shows the remaining time. Adding a track or replaying one
  from history reuses the connection. An empty room closes after 15 seconds
  unless a listener returns.

- Server-owned progressive imports start and append verified source batches
  before the full playlist finishes checking. Jobs survive page closure, expose
  bounded progress and exclusion reports, and support explicit cancellation.
- Queue cards can activate a selected occurrence, resume from pause, and show a
  whole-card drag preview with a marked insertion slot and keyboard fallback.
- Completed tracks can be replayed from history. Replay during an active session
  keeps the remaining queue in order.

- Queue occurrences now retain the adding Discord account ID and nickname,
  including the current track and playback history. Confirmed row changes use
  bounded animations with reduced-motion support.
- The enabled-by-default automatic import option adds a track or the fitting
  available portion of a playlist or radio preview on search. Capacity
  exclusions are listed explicitly; manual selection remains available.

- Added the project MIT license with the supplied 2026 copyright notice,
  consistent package metadata, and third-party licensing notes.

- [Added: part 1][doc-1]

### Changed

- The player uses blue and mint accents on dark green. The header and browser
  tab share a headphone mascot. The page title, description and social preview
  text follow the interface language and contain only public product details.
  The README now shows the updated player, voice channel avatars and queue.

- When the queue sits below the player in a second column, the room panel stays
  visible as the page scrolls. On short screens, account controls share a row
  with the profile.
- Confirming or cancelling a move briefly highlights the affected queue entry
  when it comes into view, even if the same track appears more than once.
- A pencil on each queued track opens the position controls. Space on the handle
  still works. New tracks appended during editing preserve the chosen position.
  A removal, reorder or session change cancels the pending move. Clicking Cancel
  keeps focus on the list without reopening the pencil hint. Keyboard
  cancellation returns focus to the original control.
- Opening history focuses its heading. Closing it restores focus without
  reopening the tooltip. Names and titles have text hints only when clipped. The
  palette highlights only its clickable labels and controls.
- Escape cancels a pending move even outside the queue, after any open dialog or
  palette closes. Space on the list keeps its scroll position while a track
  starts.

- Queue moves now have six compact SVG buttons with keyboard hints. Music
  sources, history and the empty player use icons with localized tooltips.
  History counts and the message channel label stay visible.
- The visualizer palette stays highlighted while open. Escape returns focus to
  the palette button. Clicking outside closes it and leaves focus at the click.
- Keyboard moves keep the selected queue card in view. Playing a card moves
  focus to a neighbour or the empty queue. Wheel input during a drag reverses
  direction immediately and stops automatic scrolling at the current edge.

- YouTube queue cards link directly to the video below the drag handle. On
  narrow cards the handle separates the link from Remove. Audius credits still
  expand in place.

- The link button now shows whether it will preview, play or queue music. Its
  icon and tooltip follow the source and the automatic import setting. Pasting a
  YouTube Mix into Playlist shows the Radio preference before submission.

- An idle room shows the mascot and an Add music button that focuses the YouTube
  link field. No pilot recording is requested or selected on entry. Track titles
  have extra room below the baseline for descending letters.

- The server tree keeps room for the selected channel at high zoom. YouTube
  video and channel links open separately from playback. Queue title tooltips
  explain that selecting a title starts the track in Discord.
- A compact YouTube icon opens the video. Its tooltip appears on hover and
  keyboard focus. The player shows available video views and likes from the
  existing import check. Changes to these counts do not block repeat imports.

- The web player scales track text with the browser font size. The header,
  source selector and queue cards reflow on narrow screens. The selected source
  has an underline, and long contributor names keep a visible prefix.

- Grouped web components and hooks by feature. The route tree, shared UI,
  browser API and translations have separate directories. ESLint checks shared
  imports and applies hook size limits inside each feature.

- Recognized YouTube links show a compact label when the field loses focus.
  Verified single tracks also show their title. Focus the field to edit or copy
  the original URL, including all playlist and radio parameters.

- Long voice lists scroll inside the expanded server. Its header and message
  channel action stay visible. The server list scrolls separately when needed.
  Access checks in the same room preserve both positions and keyboard focus.
  Switching rooms reveals the selection and respects reduced motion. Hover,
  focus or tap a shortened name to read it in full. The queue, history and
  import results use the same slim scrollbar.

- Playback position updates now refresh only the progress display. The queue,
  history, import form and visualization panel stay mounted without rendering
  again for each position event. Room access, player commands, playlist
  selection and queue movement have separate hooks.

- Playback controls sit lower so the expanded track details have more room.
  Command feedback appears beside the controls on wide screens and above them on
  narrow screens.

- The player workspace combines source input and queue, moves history into a
  separate drawer, increases readable card text, and preserves the existing
  tunnel renderer. Compact nickname tooltips show validated Discord avatars or
  initials without exposing account IDs or intercepting the pointer.

- Recorded successful manual acceptance of contributor presentation. The next
  interface iteration preserves the existing layout and tunnel proportions, with
  secondary information revealed on request.

- Contributor tooltips and track details now show names without technical
  Discord identifiers. Missing display names use a neutral label while account
  identity remains in queue data. Readability improvements and YouTube Shorts
  support have dedicated plans; the broader page redesign remains a proposal.

- Documentation now uses impersonal, evidence-focused reporting and describes
  development through iterations and component changes. Historical wording is
  revised with an explicit checksum history while preserving recorded results.

- The project README now introduces the player with a preview, local platform
  icons, explicit integration states, and a concise setup flow. Existing entry
  links remain available through preserved anchors.
- YouTube Music track and public-playlist completion is tracked as a planned
  iteration; existing URL parsing is distinguished from live acceptance.

- [Changed: part 1][doc-2]

### Fixed

- The queue stays in place while the header shows that playback is reconnecting.

- A delayed cleanup can now release the affected server for a new playback
  request without a backend restart. The player updates as soon as all resources
  confirm closure. Playback still requires an explicit command. If a resource
  fails to close, the server stays blocked.

- The queue retries a transient Discord message deletion once. Playback
  diagnostics identify the cleanup step that failed. Long error messages wrap in
  the player without a separate scrollbar.

- YouTube imports now report explicit age restrictions separately from sign-in
  requirements. Playback skips age-restricted videos in the queue.

- At double text size, the room picker reserves enough space for the selected
  voice channel. A shorter playlist link error keeps the queue in place on
  narrow screens in both Russian and English.

- The backend loads SQLite when opening the guild settings database. A missing
  `DISCORD_TOKEN` now triggers the configuration error before Node.js can emit a
  SQLite warning.

- A new playlist check replaces the previous result in the status row. Import
  progress and room access notices wrap without a separate scrollbar.

- Reloading a playing room shows one loading screen until the first playback
  snapshot arrives. Sign-in and room selection appear only when needed.

- Automatic room selection uses one Discord membership list per page load. A
  short Discord rate limit can delay a single retry within the original request
  deadline. Manual channel reads still verify access independently.

- The web app rejects unexpected query parameters before forwarding requests and
  reports malformed backend settings without printing their values. Optional
  browser diagnostics omit guild and playback identifiers.

- The service indicator now rechecks backend readiness when the player loses its
  connection and again on recovery. The open tab prompts for a fresh sign-in
  after a restart and waits for an explicit playback command.

- YouTube Mix links from the Share menu open in Radio mode from the playlist
  tab. Radio previews the server's selection before adding by default.
- Radio links copied from later positions load the original mix from its seed.
  Playlist and radio imports keep source order as verification progresses.
- Queue scrolling follows the wheel and accelerates gradually near the edges
  during dragging. Collapsed track details fit below the visualization.
- The player and history dialog keep their geometry as feedback changes. Drag
  previews stay inside the queue, and dropping outside cancels the move.
- Queue contributor tooltips show available Discord avatars and fall back to
  initials when an image is unavailable.

- YouTube playlist and radio imports now verify source access in cancellable
  batches before adding entries. Excluded records retain explicit reasons and
  the player keeps running while verification progresses. Confirmed unavailable
  queued records are marked in history and skipped after successful cleanup; an
  exhausted playable remainder receives an actionable error. Unknown source
  failures and Discord access failures still stop the session.

- YouTube metadata marked as requiring authentication now produces an explicit
  source-access message. Bounded metadata diagnostics identify the video,
  availability and duration checks, separating source admission from transition
  timing without weakening playback validation.

- [Fixed: part 1][doc-3]

## Earlier unreleased entries

### Added

- Server-owned progressive imports start and append verified source batches
  before the full playlist finishes checking. Jobs survive page closure, expose
  bounded progress and exclusion reports, and support explicit cancellation.
- Queue cards can activate a selected occurrence, resume from pause, and show a
  whole-card drag preview with a marked insertion slot and keyboard fallback.

- [Added: part 2][doc-4]

- [Added: part 3][doc-5]

[doc-1]: changelog/unreleased-added-1.md
[doc-2]: changelog/unreleased-changed-1.md
[doc-3]: changelog/unreleased-fixed-1.md
[doc-4]: changelog/unreleased-added-2.md
[doc-5]: changelog/unreleased-added-3.md
[navigation]: README.md
