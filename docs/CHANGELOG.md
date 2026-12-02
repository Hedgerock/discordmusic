# Changelog

## Unreleased

### Added

- ADR-0004 selecting the official Audius API for a bounded first music-source pilot, with track access, attribution, session caching, and audio pipeline boundaries.
- A dated source comparison, public API preflight findings, and planned unit, integration, and live music acceptance scenarios; full music playback remains unimplemented.

- An explicit one-shot Discord voice smoke command using pinned discord.js and voice SDK dependencies with DAVE support.
- A project-generated stereo Ogg/Opus fixture, generation provenance, and a fixed application source mapping.
- Local environment validation, voice-channel permission checks, bounded lifecycle waits, cancellation, and cleanup with preserved primary failures.
- Unit and integration checks for configuration, controlled SDK transitions and failures, compiled startup, real Opus demuxing, and native DAVE initialization.
- Local configuration example and live voice test instructions.
- An owner-confirmed live voice smoke report covering audibility, automatic disconnection, successful exit code 0, permission-denial failure, and successful playback after permissions were restored.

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
