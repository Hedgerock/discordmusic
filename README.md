# Discord Music Bot

A Discord bot project for shared music listening in voice channels on public and private servers.

## Status

A development entry point, a TypeScript build, and automated development checks are available.
The core playback request boundary and its automated checks are implemented.
The entry point prints a diagnostic message and exits.
Discord connectivity, audio playback, and music service integrations are planned.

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
The checks cover core request handling, dependency boundaries, and execution of the compiled entry point.

## Run the development entry point

```powershell
npm run build
npm start
```

## Documentation

- [Development workflow](docs/rules/development-workflow.md) — internal documentation in Russian.
- [Local development](docs/development.md) — internal documentation in Russian.
- [Project roadmap](docs/roadmap/general-roadmap.md) — internal documentation in Russian.
- [Architecture decisions](docs/decisions/README.md) — internal documentation in Russian.
- [Changelog](docs/CHANGELOG.md).
