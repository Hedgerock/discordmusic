# Changelog

## Unreleased

### Added

- YouTube extractor exits now carry bounded diagnostic categories for HTTP rejection, network timeout, closed connection, incomplete download, closed output, access confirmation, unavailable format, or process interruption. Raw stderr and media URLs are not retained or published. The long-pause repeat identified a closed connection; bounded HTTP continuation has separate acceptance checks.

- An opt-in pinned YouTube adapter feeds complete streams into the existing queue and shared voice session. Track, ordinary Playlist, and bounded Radio modes use session-bound frozen previews with immutable versioned cards, atomic admission, and command receipt replay. Offline audio, HTTP, and browser checks cover the new path. Live full-track, 30–75 second pause, continued-playback, and automatic-transition controls passed for the tested recordings; broader release compatibility remains pending.

- The import header separates Track / Playlist / Radio without restarting the player. Track mode accepts the seed from a radio link; Radio mode freezes up to 25 entries. Ordinary playlists retain explicit 50/100/150 windows. Saved playlists remain a future feature.

- Discord server icons appear in the room picker using a bounded public CDN URL and fixed-size initials fallback. Server access checks and OAuth scopes are unchanged.

- A separate pinned YouTube source probe inspects one public video or up to 25 radio entries and decodes a short seed sample without starting Discord. Metadata output excludes media URLs and credentials; cancellation, output budgets, and child cleanup are bounded. The live pilot passed for one video and a 25-entry radio slice, with five seconds of seed audio decoded in each run. The web queue integration has separate accepted full-track and recovery controls for the tested recordings; audio for every other radio entry is not implied by the pilot.

- Separate serial web and offline audio profiling commands record warmup-based repeated measurements, raw windows, environment fingerprints, and explicit metric scopes. Web profiles cover both views, three widths, queue updates, resize, and pause; audio profiles separate Node.js, analysis worker, and FFmpeg counters without changing playback settings.

- Opt-in correlated startup and HTTP/SSE diagnostics measure preparation stages, first input and Opus readiness, and cleanup. Browser attempt IDs pass through the existing proxy; records distinguish cancellation and stream closure without logging private headers, media URLs, or response bodies.

### Changed

- Playback snapshots allow 512 KiB for up to 171 distinct track cards. New frozen-source commands use a separate 32 KiB body budget; legacy playlist commands retain 16 KiB and ordinary commands retain 4 KiB.
- Source cancellation waits for pending metadata and audio child processes. FFmpeg and source cleanup run concurrently and both complete before the next track opens; original source failures survive cleanup cancellation.

- Recorded successful functional acceptance of the player workspace, playlist adding, and queue regression checks. Detailed release browser compatibility and production YouTube integration retain separate acceptance steps.

- The player workspace keeps the header and footer visible, uses an expandable server/channel list, and places playlist import below the queue. Reserved feedback regions prevent loading and command responses from shifting controls. SVG actions expose keyboard-accessible tooltips without intercepting the pointer. A fixed-size Discord avatar falls back to initials. Existing audio behavior and renderer budgets are preserved; Spotify remains deferred.

- Code formatting now uses four spaces, double quotes, LF, and an 80-column guide, with enforced control blocks, statement spacing, and React hook separation. Source imports use `@discordmusic/*` and `@discordmusic/web/*`; server builds rewrite aliases for native Node.js execution. Import sorting preserves local order, comments, side-effect barriers, and reexports.
- Added `lint:fix`, `style:fix`, and `style:check`; the main check retains style, type, build, and behavioral coverage.

- Selecting the next or previous track from pause now starts the selected track after preparation. Successful navigation cancels the old pause deadline; rejected navigation and future-queue editing retain pause.

### Fixed

- YouTube audio uses bounded 256 KiB HTTP chunks and at most two native HTTP recoveries per download. Fixed-size blocks, machine progress, and an explicit pinned resume-refusal guard prevent replacement bytes from reaching FFmpeg, including a short-prefix fallback. Continuation preserves the existing player and voice session; metadata/extraction retries, timeouts, and buffer limits are unchanged. Native fixture checks cover pauses, exact stream hashes, retry exhaustion, and HTTP rejection. Live recovery controls passed; the supplied backend trace contains five successful startups and cleanups with no playback failure. Transition-preparation latency is tracked separately and is unchanged by this acceptance update.

- YouTube input idle detection now respects downstream pause even below the buffer threshold and resets its interval when reading resumes. Input EOF disarms the network watch while process-exit and full-consumption checks remain required. A false idle failure was reproduced offline; the later live interruption was classified as a closed connection and addressed by bounded HTTP continuation.
- Opt-in diagnostics record a bounded `playback.failure` code and playback position without provider stderr, media URLs, or raw errors.

- Visualization, playback, and action tooltips now share measured viewport-aware placement outside clipped panels. Hover, focus, Escape, scrolling, and resizing preserve pointer-transparent behavior.
- Room-tree guide lines now connect server and channel branches; compact return arrows replace reset crosses without changing selection semantics.

- The YouTube source probe now uses supported `--no-update` and validates common extractor options without a URL before metadata access. Early version output no longer serves as option validation; usage failures receive `SOURCE_ARGUMENTS_FAILED` without exposing provider stderr.

- Discord readiness now handles shard re-identification as well as resumed sessions and keeps admission closed while another shard is recovering. Cancelled playback still requires an explicit new start; invalidated sessions retain their restart requirement.
- Opt-in diagnostics expose readiness inputs and gateway transitions and split FFmpeg setup, resource creation, and the play gate. Parent cancellation before playback is classified as an aborted startup.

- Audio integration tests prepare the real analysis worker before exercising successful coverage, capture live state at native packet consumption, and report early adapter failures directly. Local test budgets now follow the existing phase limits, and cleanup always closes the analysis pool; runtime limits, test parallelism, and coverage thresholds are unchanged.

- Successful queue commands now confirm their receipt revision on the existing authorized SSE subscription, preserving visualization and avoiding a redundant snapshot request. Conflicting commands remain serialized until the matching state arrives; response loss, stream failure, and the existing deadline retain state recovery without command replay.

- The browser regression test for late visualization events waits for the actual open SSE subscription and confirms its replacement after queue navigation. A controlled snapshot-read gate covers the empty-subscription interval without fixed delays or retries.

- The tunnel now follows the approved organic concept with dense irregular filaments, inward surface motion, derivative-smoothed fine lines, and bounded highlights. Audio features, color preferences, and graphics cleanup retain their existing behavior.
- A native pixel test verifies visible audio/color response, motion, and deterministic frozen frames.

- Technical documentation now uses shorter sections and neutral verification language; the roadmap and latest queue review separate current state, evidence, and open checks.

- Page activation now rechecks only the local web session, coalesces overlapping activation events, and preserves the selected server/channel and player subscription for unchanged sessions.
- Failed channel lists offer a targeted retry; changed sessions trigger fresh catalog loading, and stale activation responses cannot restore a signed-out user.

- Access refresh loads channels only after the current session/server checks succeed and uses a separate 25-second deadline for each read instead of one five-second aggregate limit.
- Refreshing unchanged account access retains the active player subscription; session expiry remains enforced during pending reads, and controlled API error codes provide safe recovery guidance.

- The real FFmpeg packet-demux integration test now has bounded packet/exit waits and timeout-safe cleanup, with a dedicated 30-second test budget instead of the general 10-second limit.

- Completed audio resources detach from the shared player guard before local cancellation, so cleanup errors from an old resource cannot abort its successor.

- Late audio streams are destroyed and bounded during cleanup after cancellation; queue preparation failures keep the unplayed item's position at zero.

- FFmpeg checksum verification reads in 1 MiB chunks; its integration test uses the existing 20-second application budget instead of the general 10-second test limit.

- Music sessions now react to voice-channel permission changes, guild role changes, bot member updates, and server muting through existing Gateway intents.
- Voice access loss cancels playback through the existing cleanup lifecycle; secondary stream errors no longer replace the original cancellation cause.

### Added

- Recorded reported test/build success and manual acceptance of uninterrupted visualization during queue additions after the queue-confirmation and audio-test fixes. A live SSE capture retains the current item across three additions; slow initial playback and an incomplete HTTP response remain separate diagnostic work.

- Recorded reported target-environment checks and manual acceptance of the tunnel, spectrum, and local appearance controls after subscription-test stabilization. Queue additions still pause the visual panel for more than two seconds while Discord audio continues; command responsiveness and separate graphics/audio performance measurements remain follow-up work.

- An audio-reactive WebGL2 tunnel and Canvas 2D spectrum using the existing authorized playback SSE stream, with local view/color settings and no extra music requests.
- Bounded rendering with reduced-motion support, pause/visibility/freshness suspension, separate-Canvas fallback after WebGL loss, and preserved music controls.
- A responsive player/queue layout, accessible SVG view and palette controls, client protocol tests, native browser failure scenarios, and renderer-budget measurements.

- Confirmed target-environment acceptance of server-side visualization delivery: 626 passing tests, production build, offline analysis, validated live SSE captures, and reported playback, transition, stop, and sign-out scenarios. Renderer implementation remains the next stage.

- A shared bounded audio-analysis pool connected to persistent backend sessions, with one optional lease per track occurrence and independent cleanup.
- Authorized `visualization` events on the existing playback SSE stream, limited to 10 events per second and 1 KiB of public JSON, with fresh authorization after backpressure and no per-frame Discord calls.
- Regression coverage for item transitions, position binding, worker failure, subscription revocation, and preserved audio completion; a separate live SSE acceptance procedure precedes renderer implementation.

- Confirmed local acceptance of the audio-analysis architecture probe: full checks/build, 20 feature frames without drops, bounded position age, and successful CLI cleanup with exit code 0.

- An offline audio-analysis architecture probe with a real FFmpeg PCM branch, bounded Worker processing, RMS/peak/spectrum features, and a packed position-indexed timeline.
- `analysis:smoke` verifies local packet consumption, pause/resume, feature coverage, and cleanup without Discord or an external source.
- ADR-0013 expands the bounded PCM queue to 128 blocks after real decode-ahead measurements exposed gaps with the original two-block limit.
- Unit and integration coverage for worker faults, capacity, deadlines, cancellation, split PCM, and preserved audio completion.

- ADR-0012, a planned audio-feature SSE contract, and staged verification for real audio analysis, a WebGL2 tunnel, and a Canvas 2D spectrum.
- A local Windows/Node.js/FFmpeg probe confirmed simultaneous Opus and PCM outputs; analysis, delivery, and rendering remain unimplemented.

- Confirmed live page activation recovery, live permission revocation and explicit restart checks, Microsoft Edge interface verification, and successful full checks/build, recorded separately from pending queue navigation acceptance.

- Persistent per-server web queues with bounded history, distinct occurrence IDs, versioned add/remove/reorder/next/previous commands, and one shared start/queue receipt cache.
- Manual audio navigation in one voice connection, cleanup before each successor, pause-preserving resource preparation, and a continuous ten-minute queue pause deadline.
- Full bounded queue snapshots, item-specific clocks, and SSE backpressure handling with fresh authorization after drain and immediate revocation cleanup.
- Accessible SVG queue controls, pointer and keyboard reorder, long-metadata disclosure, shared-tab recovery, and offline HTTP/audio/browser regression coverage.
- A live web queue acceptance procedure; automated checks do not establish Discord audibility or live browser acceptance.

- Confirmed live queue architecture acceptance: one shared voice connection, successful two-item smoke execution, and the agreed verification procedure, recorded separately from the initial automated run.

- A pure bounded queue model, per-occurrence IDs, history navigation, independent queue/control versions, immutable snapshots, and a full-lifecycle diagnostic port.
- Shared connection/player ownership for sequential music resources, cleanup before the next source, and a separate `queue:smoke` diagnostic with two approved-track occurrences.
- Offline queue/model/application tests and a live architecture verification guide.

- ADR-0011 and a planned queue/history contract covering one shared voice connection, per-item cleanup, versioned mutations, previous/next behavior, and pause-preserving transitions.
- A staged queue verification plan, bounded SSE delivery requirements, and keyboard-accessible reorder design.

- Confirmed live pause/resume and playback-position acceptance, recorded separately from the initial automated run.

- Versioned, authenticated pause/resume commands that retain the active audio resource, voice connection, and attribution.
- A consumed-audio clock in snapshots and bounded SSE position frames without a Discord authorization request per tick.
- Pause-aware completion deadlines, a ten-minute continuous pause limit, and normal cleanup on stop, permission loss, or failure.
- Accessible SVG player controls, read-only time/progress, full wrapping of long titles/artists, hover/focus tooltips, and reduced motion support.
- ADR-0010, pause/clock concurrency and lifecycle tests, and browser scenarios for shared tabs, long metadata, keyboard control, and lost pause responses.
- Chrome/Edge test selection and a documented queue drag-and-drop plan with a keyboard alternative.

- ADR-0009 and a target player design covering ordinary/tunnel views, accessible SVG controls, color options, queue/history, and optional Document Picture-in-Picture.
- A design validation plan distinguishing the interactive demonstration from future backend and real window behavior.

- Confirmed live web playback acceptance and successful checks, recorded separately from the initial automated run.
- Authenticated approved-track catalog, playback snapshots, start/stop commands, and bounded SSE subscriptions over the existing persistent backend.
- Fresh action checks, a final session/cancellation guard before mutation, strict request validation, and per-user/per-server command limits.
- A web playback panel with attribution, preparation and cleanup states, shared tab updates, and state recovery without replaying uncertain commands.
- ADR-0008, HTTP/SSE and observer tests, and production browser scenarios for two-tab control, lost responses, source failure, and incomplete cleanup.

- Discord authorization-code sign-in with S256 PKCE, browser-bound single-use state, bounded opaque cookie sessions, CSRF-protected logout, and expiry without token refresh.
- Authenticated session, configured server, and accessible voice-channel APIs with fresh Discord membership and permission checks.
- A sign-in panel with account, server/channel selection, access refresh, consent failure, session expiry, and logout states.
- ADR-0007 selecting a guarded Next.js callback relay that keeps authorization codes out of proxy-failure and development request logs.
- Unit, HTTP, SDK, and real Next.js/Chromium coverage with a substitute provider.
- Confirmed live live Discord OAuth acceptance and successful full checks and build, recorded in a separate acceptance report.

- A persistent Node.js backend with one Discord client, real runtime readiness, graceful shutdown, and a separate `server:start` command.
- Platform-independent start, stop, and read use cases with fresh Discord member, voice-channel, and permission checks.
- Bounded per-server playback sessions, immutable state snapshots, ten-minute request deduplication, and cleanup-aware admission.
- Session-specific cancellation, Gateway loss handling, independent guild failures, and explicit playback starts after recovery without automatic replay.
- A two-session `session:smoke` diagnostic and offline unit/integration coverage.
- Confirmed live persistent runtime acceptance: readiness, shutdown, complete first playback, targeted second-session stop, attribution cleanup, successful full checks and build.
- An acceptance report recording the observed initial audio delay and keeping startup timing diagnostics as a separate follow-up.

- A pinned Next.js 16.5 / React 19.3 workspace with a responsive connection-status page and same-origin API proxy.
- A real Node.js HTTP readiness adapter and a separate local `http:smoke` entry point without Discord startup.
- Independent server/web builds and type checks, frontend import boundary checks, and production Chromium tests using isolated builds without local environment files.
- Explicit project-local browser setup, dependency documentation, and verification reports separating Codex environment limitations from verified standard workspace installation.
- Confirmed live acceptance of browser setup, the full check, local readiness behavior, and pre-commit review of the web architecture foundation.

- ADR-0006 selecting a Next.js control panel, Discord OAuth sign-in, and a persistent Node.js backend with one playback session per server.
- Planned HTTP and SSE contracts, user authorization rules, scoped command deduplication, and Given/When/Then acceptance scenarios for the first web-controlled track.
- A staged roadmap for architecture verification, persistent playback, sign-in, and browser controls; browser playback controls remain planned.

- ADR-0005 defining runtime permission behavior, unit and integration regression tests, and manual revocation acceptance scenarios.
- A live-verified music smoke report covering full-track audibility, attribution cleanup, voice-access cancellation with exit code 1, successful completion with exit code 0, and successful playback after permissions were restored.

- An explicit Audius music smoke command for the approved Purrple Cat track “Secret of the Forest”.
- Fresh track admission checks, bounded HTTPS streaming, temporary Discord attribution, and a piped MP3-to-Ogg/Opus FFmpeg process.
- A local Windows x64 FFmpeg 9.1 installer with pinned archive and executable checksums; no global installation or new npm dependencies.
- Unit and integration coverage for source access, redirects, limits, process failures, full-track consumption, cancellation, late events, and session cleanup.
- A synthetic MP3 test fixture, actual source conversion preflight report, and manual Discord music acceptance instructions.

- ADR-0004 selecting the official Audius API for a bounded first music-source pilot, with track access, attribution, session caching, and audio pipeline boundaries.
- A dated source comparison, public API preflight findings, and unit, integration, and live music acceptance scenarios.

- An explicit one-shot Discord voice smoke command using pinned discord.js and voice SDK dependencies with DAVE support.
- A project-generated stereo Ogg/Opus fixture, generation provenance, and a fixed application source mapping.
- Local environment validation, voice-channel permission checks, bounded lifecycle waits, cancellation, and cleanup with preserved primary failures.
- Unit and integration checks for configuration, controlled SDK transitions and failures, compiled startup, real Opus demuxing, and native DAVE initialization.
- Local configuration example and live voice test instructions.
- A live-verified live voice smoke report covering audibility, automatic disconnection, successful exit code 0, permission-denial failure, and successful playback after permissions were restored.

- Initial project README and a summary of planned capabilities.
- Development workflow covering collaboration, patches, architecture decisions, documentation, testing, and commits.
- Initial roadmap separating the current foundation work, integration research, and deferred features.
- Ignore rules for local IDE files, dependencies, generated output, environment values, and runtime logs.
- A pinned Node.js 24 and npm 11 development baseline with an npm lockfile.
- A strict TypeScript ESM build, ESLint, Prettier, and a combined development check command.
- A development entry point and an integration smoke test that runs its compiled JavaScript with Node.js.
- ADR-0001, an architecture decision index, and local development and test documentation.
- ADR-0002 defining minimal core, application assembly, and adapter boundaries, with planned architecture smoke scenarios.
- A core playback request boundary and application assembly with accepted and failed outcomes and preserved failure causes.
- Unit and integration coverage for port completion, request forwarding, and failure handling without automatic retries.
- Core dependency checks and an isolated TypeScript check without Node.js or test framework globals.
- Current module boundary documentation and implemented architecture smoke scenarios.
- ADR-0003 selecting a controlled Ogg/Opus source for the first voice smoke test, with planned automated and manual acceptance scenarios.
