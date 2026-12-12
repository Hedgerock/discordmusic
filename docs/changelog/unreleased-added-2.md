# Unreleased: Added (2)

[Back to index][navigation]

- Recorded reported test/build success and manual acceptance of uninterrupted
  visualization during queue additions after the queue-confirmation and
  audio-test fixes. A live SSE capture retains the current item across three
  additions; slow initial playback and an incomplete HTTP response remain
  separate diagnostic work.

- Recorded reported target-environment checks and manual acceptance of the
  tunnel, spectrum, and local appearance controls after subscription-test
  stabilization. Queue additions still pause the visual panel for more than two
  seconds while Discord audio continues; command responsiveness and separate
  graphics/audio performance measurements remain follow-up work.

- An audio-reactive WebGL2 tunnel and Canvas 2D spectrum using the existing
  authorized playback SSE stream, with local view/color settings and no extra
  music requests.

- Bounded rendering with reduced-motion support, pause/visibility/freshness
  suspension, separate-Canvas fallback after WebGL loss, and preserved music
  controls.

- A responsive player/queue layout, accessible SVG view and palette controls,
  client protocol tests, native browser failure scenarios, and renderer-budget
  measurements.

- Confirmed target-environment acceptance of server-side visualization delivery:
  626 passing tests, production build, offline analysis, validated live SSE
  captures, and reported playback, transition, stop, and sign-out scenarios.
  Renderer implementation remains the next stage.

- A shared bounded audio-analysis pool connected to persistent backend sessions,
  with one optional lease per track occurrence and independent cleanup.

- Authorized `visualization` events on the existing playback SSE stream, limited
  to 10 events per second and 1 KiB of public JSON, with fresh authorization
  after backpressure and no per-frame Discord calls.

- Regression coverage for item transitions, position binding, worker failure,
  subscription revocation, and preserved audio completion; a separate live SSE
  acceptance procedure precedes renderer implementation.

- Confirmed local acceptance of the audio-analysis architecture probe: full
  checks/build, 20 feature frames without drops, bounded position age, and
  successful CLI cleanup with exit code 0.

- An offline audio-analysis architecture probe with a real FFmpeg PCM branch,
  bounded Worker processing, RMS/peak/spectrum features, and a packed
  position-indexed timeline.

- `analysis:smoke` verifies local packet consumption, pause/resume, feature
  coverage, and cleanup without Discord or an external source.

- ADR-0013 expands the bounded PCM queue to 128 blocks after real decode-ahead
  measurements exposed gaps with the original two-block limit.

- Unit and integration coverage for worker faults, capacity, deadlines,
  cancellation, split PCM, and preserved audio completion.

- ADR-0012, a planned audio-feature SSE contract, and staged verification for
  real audio analysis, a WebGL2 tunnel, and a Canvas 2D spectrum.

- A local Windows/Node.js/FFmpeg probe confirmed simultaneous Opus and PCM
  outputs; analysis, delivery, and rendering remain unimplemented.

- Confirmed live page activation recovery, live permission revocation and
  explicit restart checks, Microsoft Edge interface verification, and successful
  full checks/build, recorded separately from pending queue navigation
  acceptance.

- Persistent per-server web queues with bounded history, distinct occurrence
  IDs, versioned add/remove/reorder/next/previous commands, and one shared
  start/queue receipt cache.

- Manual audio navigation in one voice connection, cleanup before each
  successor, pause-preserving resource preparation, and a continuous ten-minute
  queue pause deadline.

- Full bounded queue snapshots, item-specific clocks, and SSE backpressure
  handling with fresh authorization after drain and immediate revocation
  cleanup.

- Accessible SVG queue controls, pointer and keyboard reorder, long-metadata
  disclosure, shared-tab recovery, and offline HTTP/audio/browser regression
  coverage.

- A live web queue acceptance procedure; automated checks do not establish
  Discord audibility or live browser acceptance.

- Confirmed live queue architecture acceptance: one shared voice connection,
  successful two-item smoke execution, and the agreed verification procedure,
  recorded separately from the initial automated run.

- A pure bounded queue model, per-occurrence IDs, history navigation,
  independent queue/control versions, immutable snapshots, and a full-lifecycle
  diagnostic port.

- Shared connection/player lifecycle management for sequential music resources,
  cleanup before the next source, and a separate `queue:smoke` diagnostic with
  two approved-track occurrences.

- Offline queue/model/application tests and a live architecture verification
  guide.

- ADR-0011 and a planned queue/history contract covering one shared voice
  connection, per-item cleanup, versioned mutations, previous/next behavior, and
  pause-preserving transitions.

- A staged queue verification plan, bounded SSE delivery requirements, and
  keyboard-accessible reorder design.

- Confirmed live pause/resume and playback-position acceptance, recorded
  separately from the initial automated run.

- Versioned, authenticated pause/resume commands that retain the active audio
  resource, voice connection, and attribution.

- A consumed-audio clock in snapshots and bounded SSE position frames without a
  Discord authorization request per tick.

- Pause-aware completion deadlines, a ten-minute continuous pause limit, and
  normal cleanup on stop, permission loss, or failure.

- Accessible SVG player controls, read-only time/progress, full wrapping of long
  titles/artists, hover/focus tooltips, and reduced motion support.

- ADR-0010, pause/clock concurrency and lifecycle tests, and browser scenarios
  for shared tabs, long metadata, keyboard control, and lost pause responses.

- Chrome/Edge test selection and a documented queue drag-and-drop plan with a
  keyboard alternative.

- ADR-0009 and a target player design covering ordinary/tunnel views, accessible
  SVG controls, color options, queue/history, and optional Document
  Picture-in-Picture.

- A design validation plan distinguishing the interactive demonstration from
  future backend and real window behavior.

- Confirmed live web playback acceptance and successful checks, recorded
  separately from the initial automated run.

- Authenticated approved-track catalog, playback snapshots, start/stop commands,
  and bounded SSE subscriptions over the existing persistent backend.

- Fresh action checks, a final session/cancellation guard before mutation,
  strict request validation, and per-user/per-server command limits.

- A web playback panel with attribution, preparation and cleanup states, shared
  tab updates, and state recovery without replaying uncertain commands.

- ADR-0008, HTTP/SSE and observer tests, and production browser scenarios for
  two-tab control, lost responses, source failure, and incomplete cleanup.

- Discord authorization-code sign-in with S256 PKCE, browser-bound single-use
  state, bounded opaque cookie sessions, CSRF-protected logout, and expiry
  without token refresh.

- Authenticated session, configured server, and accessible voice-channel APIs
  with fresh Discord membership and permission checks.

- A sign-in panel with account, server/channel selection, access refresh,
  consent failure, session expiry, and logout states.

- ADR-0007 selecting a guarded Next.js callback relay that keeps authorization
  codes out of proxy-failure and development request logs.

- Unit, HTTP, SDK, and real Next.js/Chromium coverage with a substitute
  provider.

- Confirmed live live Discord OAuth acceptance and successful full checks and
  build, recorded in a separate acceptance report.

- A persistent Node.js backend with one Discord client, real runtime readiness,
  graceful shutdown, and a separate `server:start` command.

- Platform-independent start, stop, and read use cases with fresh Discord
  member, voice-channel, and permission checks.

- Bounded per-server playback sessions, immutable state snapshots, ten-minute
  request deduplication, and cleanup-aware admission.

[navigation]: ../CHANGELOG.md
