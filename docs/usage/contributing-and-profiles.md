# Documentation

[Back to index][navigation]

## Documentation

- [Development workflow][doc-1] — internal documentation in Russian.
- [Local development][doc-2] — internal documentation in Russian.
- [Project roadmap][doc-3] — internal documentation in Russian.
- [Architecture decisions][doc-4] — internal documentation in Russian.
- [Web architecture and implementation status][doc-5], [API contract][doc-6],
  and [test plan][doc-7] — internal documentation in Russian; implementation
  status is recorded per stage.
- [Queue and history contract][doc-8], [architecture][doc-9], and [verification
  procedure][doc-10] — internal documentation in Russian; live web queue
  acceptance is pending.
- [First music-source evaluation][doc-11] — internal documentation in Russian.
- [Visualization event contract][doc-12], [delivery architecture][doc-13], and
  [verification procedure][doc-14] — internal documentation in Russian;
  server-stage acceptance is recorded in the [acceptance report][doc-15].
- [Audio-reactive player architecture][doc-16] and [renderer acceptance
  procedure][doc-17] — internal documentation in Russian; live rendering
  acceptance is pending.
- [Changelog][doc-18].

## Performance profiles

`npm.cmd run profile:web` and `npm.cmd run profile:audio` run explicit serial
measurements outside the correctness suite. They use isolated local fixtures and
an own synthetic audio signal, without reading `.env` or connecting to Discord
or a music provider. Results are written to the ignored `profiles/results/`
directory. See the [profiling guide][doc-19] (Russian) for setup, Chrome/Edge
selection, and measurement limits.

## Code style

Use `npm.cmd run style:fix` to apply ESLint fixes followed by Prettier, and
`npm.cmd run style:check` for validation without writes. The [code style
standard][doc-20] (Russian) covers imports, React hooks, and project source
aliases. Server builds rewrite source aliases to ordinary relative ESM imports;
no runtime alias loader is required.

[doc-1]: ../rules/development-workflow.md
[doc-2]: ../development.md
[doc-3]: ../roadmap/general-roadmap.md
[doc-4]: ../decisions/README.md
[doc-5]: ../architecture/web-control.md
[doc-6]: ../contracts/web-playback-api.md
[doc-7]: ../testing/web-control-testing.md
[doc-8]: ../contracts/playback-queue-api.md
[doc-9]: ../architecture/queue-playback.md
[doc-10]: ../testing/playback-queue-testing.md
[doc-11]: ../research/music-source-evaluation.md
[doc-12]: ../contracts/visualization-events.md
[doc-13]: ../architecture/visualization-sse.md
[doc-14]: ../testing/visualization-sse-testing.md
[doc-15]: ../testing/results/2026-12-05-visualization-sse-acceptance.md
[doc-16]: ../architecture/visualization-client.md
[doc-17]: ../testing/visualization-ui-testing.md
[doc-18]: ../CHANGELOG.md
[doc-19]: ../testing/player-profiling.md
[doc-20]: ../rules/code-style.md
[navigation]: ../../README.md
