# Unreleased: Added (3)

[Back to index][navigation]

- Session-specific cancellation, Gateway loss handling, independent guild
  failures, and explicit playback starts after recovery without automatic
  replay.

- A two-session `session:smoke` diagnostic and offline unit/integration
  coverage.

- Confirmed live persistent runtime acceptance: readiness, shutdown, complete
  first playback, targeted second-session stop, attribution cleanup, successful
  full checks and build.

- An acceptance report recording the observed initial audio delay and keeping
  startup timing diagnostics as a separate follow-up.

- A pinned Next.js 16.5 / React 19.3 workspace with a responsive
  connection-status page and same-origin API proxy.

- A real Node.js HTTP readiness adapter and a separate local `http:smoke` entry
  point without Discord startup.

- Independent server/web builds and type checks, frontend import boundary
  checks, and production Chromium tests using isolated builds without local
  environment files.

- Explicit project-local browser setup, dependency documentation, and
  verification reports separating Codex environment limitations from verified
  standard workspace installation.

- Confirmed live acceptance of browser setup, the full check, local readiness
  behavior, and pre-commit review of the web architecture foundation.

- ADR-0006 selecting a Next.js control panel, Discord OAuth sign-in, and a
  persistent Node.js backend with one playback session per server.

- Planned HTTP and SSE contracts, user authorization rules, scoped command
  deduplication, and Given/When/Then acceptance scenarios for the first
  web-controlled track.

- A staged roadmap for architecture verification, persistent playback, sign-in,
  and browser controls; browser playback controls remain planned.

- ADR-0005 defining runtime permission behavior, unit and integration regression
  tests, and manual revocation acceptance scenarios.

- A live-verified music smoke report covering full-track audibility, attribution
  cleanup, voice-access cancellation with exit code 1, successful completion
  with exit code 0, and successful playback after permissions were restored.

- An explicit Audius music smoke command for the approved Purrple Cat track
  “Secret of the Forest”.

- Fresh track admission checks, bounded HTTPS streaming, temporary Discord
  attribution, and a piped MP3-to-Ogg/Opus FFmpeg process.

- A local Windows x64 FFmpeg 9.1 installer with pinned archive and executable
  checksums; no global installation or new npm dependencies.

- Unit and integration coverage for source access, redirects, limits, process
  failures, full-track consumption, cancellation, late events, and session
  cleanup.

- A synthetic MP3 test fixture, actual source conversion preflight report, and
  manual Discord music acceptance instructions.

- ADR-0004 selecting the official Audius API for a bounded first music-source
  pilot, with track access, attribution, session caching, and audio pipeline
  boundaries.

- A dated source comparison, public API preflight findings, and unit,
  integration, and live music acceptance scenarios.

- An explicit one-shot Discord voice smoke command using pinned discord.js and
  voice SDK dependencies with DAVE support.

- A project-generated stereo Ogg/Opus fixture, generation provenance, and a
  fixed application source mapping.

- Local environment validation, voice-channel permission checks, bounded
  lifecycle waits, cancellation, and cleanup with preserved primary failures.

- Unit and integration checks for configuration, controlled SDK transitions and
  failures, compiled startup, real Opus demuxing, and native DAVE
  initialization.

- Local configuration example and live voice test instructions.

- A live-verified live voice smoke report covering audibility, automatic
  disconnection, successful exit code 0, permission-denial failure, and
  successful playback after permissions were restored.

- Initial project README and a summary of planned capabilities.

- Development workflow covering collaboration, iterations, architecture
  decisions, documentation, testing, and commits.

- Initial roadmap separating the current foundation work, integration research,
  and deferred features.

- Ignore rules for local IDE files, dependencies, generated output, environment
  values, and runtime logs.

- A pinned Node.js 24 and npm 11 development baseline with an npm lockfile.

- A strict TypeScript ESM build, ESLint, Prettier, and a combined development
  check command.

- A development entry point and an integration smoke test that runs its compiled
  JavaScript with Node.js.

- ADR-0001, an architecture decision index, and local development and test
  documentation.

- ADR-0002 defining minimal core, application assembly, and adapter boundaries,
  with planned architecture smoke scenarios.

- A core playback request boundary and application assembly with accepted and
  failed outcomes and preserved failure causes.

- Unit and integration coverage for port completion, request forwarding, and
  failure handling without automatic retries.

- Core dependency checks and an isolated TypeScript check without Node.js or
  test framework globals.

- Current module boundary documentation and implemented architecture smoke
  scenarios.

- ADR-0003 selecting a controlled Ogg/Opus source for the first voice smoke
  test, with planned automated and manual acceptance scenarios.

[navigation]: ../CHANGELOG.md
