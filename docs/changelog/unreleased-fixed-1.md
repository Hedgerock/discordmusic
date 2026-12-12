# Unreleased: Fixed (1)

[Back to index][navigation]

- YouTube audio uses bounded 256 KiB HTTP chunks and at most two native HTTP
  recoveries per download. Fixed-size blocks, machine progress, and an explicit
  pinned resume-refusal guard prevent replacement bytes from reaching FFmpeg,
  including a short-prefix fallback. Continuation preserves the existing player
  and voice session; metadata/extraction retries, timeouts, and buffer limits
  are unchanged. Native fixture checks cover pauses, exact stream hashes, retry
  exhaustion, and HTTP rejection. Live recovery controls passed; the supplied
  backend trace contains five successful startups and cleanups with no playback
  failure. Transition-preparation latency is tracked separately and is unchanged
  by this acceptance update.

- YouTube input idle detection now respects downstream pause even below the
  buffer threshold and resets its interval when reading resumes. Input EOF
  disarms the network watch while process-exit and full-consumption checks
  remain required. A false idle failure was reproduced offline; the later live
  interruption was classified as a closed connection and addressed by bounded
  HTTP continuation.

- Opt-in diagnostics record a bounded `playback.failure` code and playback
  position without provider stderr, media URLs, or raw errors.

- Visualization, playback, and action tooltips now share measured viewport-aware
  placement outside clipped panels. Hover, focus, Escape, scrolling, and
  resizing preserve pointer-transparent behavior.

- Room-tree guide lines now connect server and channel branches; compact return
  arrows replace reset crosses without changing selection semantics.

- The YouTube source probe now uses supported `--no-update` and validates common
  extractor options without a URL before metadata access. Early version output
  no longer serves as option validation; usage failures receive
  `SOURCE_ARGUMENTS_FAILED` without exposing provider stderr.

- Discord readiness now handles shard re-identification as well as resumed
  sessions and keeps admission closed while another shard is recovering.
  Cancelled playback still requires an explicit new start; invalidated sessions
  retain their restart requirement.

- Opt-in diagnostics expose readiness inputs and gateway transitions and split
  FFmpeg setup, resource creation, and the play gate. Parent cancellation before
  playback is classified as an aborted startup.

- Audio integration tests prepare the real analysis worker before exercising
  successful coverage, capture live state at native packet consumption, and
  report early adapter failures directly. Local test budgets now follow the
  existing phase limits, and cleanup always closes the analysis pool; runtime
  limits, test parallelism, and coverage thresholds are unchanged.

- Successful queue commands now confirm their receipt revision on the existing
  authorized SSE subscription, preserving visualization and avoiding a redundant
  snapshot request. Conflicting commands remain serialized until the matching
  state arrives; response loss, stream failure, and the existing deadline retain
  state recovery without command replay.

- The browser regression test for late visualization events waits for the actual
  open SSE subscription and confirms its replacement after queue navigation. A
  controlled snapshot-read gate covers the empty-subscription interval without
  fixed delays or retries.

- The tunnel now follows the approved organic concept with dense irregular
  filaments, inward surface motion, derivative-smoothed fine lines, and bounded
  highlights. Audio features, color preferences, and graphics cleanup retain
  their existing behavior.

- A native pixel test verifies visible audio/color response, motion, and
  deterministic frozen frames.

- Technical documentation now uses shorter sections and neutral verification
  language; the roadmap and latest queue review separate current state,
  evidence, and open checks.

- Page activation now rechecks only the local web session, coalesces overlapping
  activation events, and preserves the selected server/channel and player
  subscription for unchanged sessions.

- Failed channel lists offer a targeted retry; changed sessions trigger fresh
  catalog loading, and stale activation responses cannot restore a signed-out
  user.

- Access refresh loads channels only after the current session/server checks
  succeed and uses a separate 25-second deadline for each read instead of one
  five-second aggregate limit.

- Refreshing unchanged account access retains the active player subscription;
  session expiry remains enforced during pending reads, and controlled API error
  codes provide safe recovery guidance.

- The real FFmpeg packet-demux integration test now has bounded packet/exit
  waits and timeout-safe cleanup, with a dedicated 30-second test budget instead
  of the general 10-second limit.

- Completed audio resources detach from the shared player guard before local
  cancellation, so cleanup errors from an old resource cannot abort its
  successor.

- Late audio streams are destroyed and bounded during cleanup after
  cancellation; queue preparation failures keep the unplayed item's position at
  zero.

- FFmpeg checksum verification reads in 1 MiB chunks; its integration test uses
  the existing 20-second application budget instead of the general 10-second
  test limit.

- Music sessions now react to voice-channel permission changes, guild role
  changes, bot member updates, and server muting through existing Gateway
  intents.

- Voice access loss cancels playback through the existing cleanup lifecycle;
  secondary stream errors no longer replace the original cancellation cause.

[navigation]: ../CHANGELOG.md
