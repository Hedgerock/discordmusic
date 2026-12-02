# Discord Music Bot

A Discord bot project for shared music listening in voice channels on public and private servers.

## Status

A development entry point, a TypeScript build, and automated development checks are available.
The core playback request boundary and its automated checks are implemented.
The entry point prints a diagnostic message and exits.
An explicit one-shot Discord voice smoke command is implemented with a bundled synthetic Ogg/Opus fixture.
Automated checks pass without a token or Discord connection.
The owner confirmed live audibility, automatic disconnection, and exit code 0 on a test server.
The owner also confirmed the permission-denial failure and successful playback after access was restored.
The [manual test report](docs/testing/results/2026-12-02-discord-voice-smoke.md) (Russian) records the observations and their limits.
Audius is selected for a limited first music-source pilot; its runtime integration is not implemented yet.
Interactive commands, playlists, and broader music service integrations remain planned.

## Planned capabilities

- Find and select tracks through Discord commands and interactive controls.
- Play tracks sequentially with a separate queue for each server.
- Pause, resume, skip, and stop playback.
- Save playlists and add them to the playback queue.
- Configure server-specific behavior.

YouTube and Spotify integrations require separate investigation of available APIs,
playback options, access conditions, and service limitations.

## Development requirements

- Node.js 24.23.0 or a newer release within Node.js 24.
- npm 11.21.3 or a newer release within npm 11.

The reference versions are recorded in `.nvmrc` and `package.json`.

## Install and verify

From the repository root:

```powershell
npm ci
npm run check
```

The check command verifies formatting, lint rules, types, the build, and tests.
The checks cover core request handling, dependency boundaries, compiled entry points, configuration,
controlled voice lifecycle failures, and real offline Opus packet reading / native DAVE initialization.

## Run the development entry point

```powershell
npm run build
npm start
```

## Run the voice smoke test

Follow the [voice test guide](docs/testing/discord-voice-smoke-testing.md) (Russian) to install the bot
on a private test server and populate a local `.env` from `.env.example`.
With a listener in the configured voice channel, run:

```powershell
npm run voice:smoke
```

This separate command connects once, plays a quiet two-second signal, and closes the client.
Confirm audibility with the listener; a successful exit alone is insufficient.
The [fixture documentation](fixtures/audio/README.md) records its origin and generation parameters.

## Documentation

- [Development workflow](docs/rules/development-workflow.md) — internal documentation in Russian.
- [Local development](docs/development.md) — internal documentation in Russian.
- [Project roadmap](docs/roadmap/general-roadmap.md) — internal documentation in Russian.
- [Architecture decisions](docs/decisions/README.md) — internal documentation in Russian.
- [First music-source evaluation](docs/research/music-source-evaluation.md) — internal documentation in Russian.
- [Changelog](docs/CHANGELOG.md).
