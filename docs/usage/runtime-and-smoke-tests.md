# Run the persistent backend

[Back to index][navigation]

## Run the persistent backend

Populate the existing local `.env` with `DISCORD_TOKEN`, `DISCORD_GUILD_ID`, and
`DISCORD_TEXT_CHANNEL_ID` for the first start. `SERVER_PORT` defaults to `3001`.
The backend binds to `127.0.0.1`. Stop `http:smoke` before using the same port.

```powershell
npm.cmd run server:start
```

After a successful start, the backend stores the verified text channel in
`data/guild-settings.sqlite`. Keep the guild ID set. Leave the text channel
empty to reuse the saved value or set a new one and restart to change it. Smoke
commands still require an explicit channel. See the [multi-server
example][settings] for `DISCORD_ADDITIONAL_GUILDS`.

To discover installations automatically, set `DISCORD_GUILD_DISCOVERY=1` and
clear `DISCORD_GUILD_ID`, `DISCORD_TEXT_CHANNEL_ID` and
`DISCORD_ADDITIONAL_GUILDS`. This enables **all** installed servers with saved
bindings. New servers show a setup notice until you configure a text channel
using the explicit mode above. Keep the default for a restricted server list.

`/api/health` returns `200` while the Discord runtime is ready and `503` while
unavailable. The page displays this readiness and provides playback controls
after Discord sign-in and access verification. Ctrl+C requests session cleanup
and closes the HTTP server and Discord client.

The explicit two-session diagnostic uses the same client for a complete track
and a second playback stopped after three seconds. Stop the persistent service
first, set `DISCORD_TEST_USER_ID` to the listener's own Discord user ID, and
join `DISCORD_VOICE_CHANNEL_ID` with that account.

```powershell
npm.cmd run session:smoke
```

The [persistent runtime test guide][doc-1] (Russian) defines the live acceptance
checks. The diagnostic checks real membership and channel permissions; it is a
local command, not an unauthenticated HTTP playback route.

## Run Discord sign-in

Use the existing bot application in the Discord Developer Portal and register
this OAuth2 redirect:

```text
http://127.0.0.1:3000/auth/discord/callback
```

Add these backend settings to the root `.env`:

```dotenv
DISCORD_CLIENT_ID=<application client ID>
DISCORD_CLIENT_SECRET=<application client secret>
WEB_PUBLIC_ORIGIN=http://127.0.0.1:3000
WEB_ALLOW_INSECURE_HTTP=true
```

Run `server:start` and `web:dev` in separate terminals and open
`http://127.0.0.1:3000`. The page supports sign-in, server/channel selection,
access refresh, and logout. Access refresh confirms the session and server list
before loading channels, with a separate bounded deadline for each read.
Refreshing the same session keeps the active player subscription; a backend
restart requires signing in again. Temporary access failures can be retried with
the refresh control; playback commands are not replayed. Returning to the page
rechecks the local sign-in without reloading the same account's server/channel
lists. Use access refresh after moving voice channels in Discord; a failed
channel list also offers a channel-only retry.

Select a server and voice channel, join that channel in Discord, and use the
play, pause/resume, and stop controls. The page shows preparation, playback,
cleanup, connection status, and the bot's last confirmed audio position.

Pause retains the current track and voice connection. A continuous pause is
limited to ten minutes; source or permission failures may end it earlier. The
position bar is read-only. Use the add control to append occurrences,
next/previous to navigate, and row controls to remove or reorder upcoming items.
A pointer drag previews placement; keyboard move uses arrows/Home/End, Enter to
confirm, and Escape to cancel. The confirmed server order is shared across tabs.

Tracks advance in one voice connection. Manual next/previous starts the selected
track, including from pause; adding upcoming items preserves the current pause.
Stop clears upcoming items; failure retains unplayed items for display. History
is held in memory, with at most 150 upcoming and 20 prior occurrences. The
current track is separate from the 150 upcoming slots. A full queue rejects
another item; removing an item makes room again. See [ADR-0023][doc-2] and the
[queue test procedure][doc-3] (Russian). The [capacity acceptance][doc-4]
records confirmation of successful project checks and expected manual queue
behavior. Seeking, saved playlists, and a mini-player remain planned.

Current Google Chrome and Microsoft Edge are the primary browser targets.
Closing the page or signing out preserves music. The [pause and position
procedure][doc-5] (Russian) defines live acceptance. The [web playback
procedure][doc-6] (Russian) describes manual acceptance.

Without OAuth settings, backend health and existing smoke commands remain
available; sign-in reports unavailable. The [OAuth test guide][doc-7] (Russian)
defines setup and live acceptance.

## Run the offline audio analysis probe

The probe uses the bundled synthetic MP3, pinned FFmpeg, a Worker, and local SDK
packet consumption. It does not produce speaker or Discord audio and needs no
token or `.env`.

```powershell
npm.cmd run analysis:smoke
$LASTEXITCODE
```

Expect 20 feature frames, no dropped blocks, pause/resume verification,
confirmed cleanup, and exit code 0. The [analysis architecture][doc-8] and
[verification procedure][doc-9] (Russian) describe limits and evidence.

## Run the queue architecture smoke test

Follow the [queue architecture procedure][doc-10] (Russian). Stop other
processes using the same bot and join the configured voice channel with the
configured test user.

```powershell
npm.cmd run queue:smoke
```

This separate diagnostic plays two occurrences of the approved track in one
voice connection. The first plays completely; the second stops three seconds
after playback starts, then attribution and the connection are cleaned up. The
console shows preparation and item transitions. Confirm audibility and
connection continuity with a listener. The diagnostic retains its two-item
behavior alongside the implemented persistent web queue. `session:smoke` still
checks two independent single-track sessions. The [queue implementation
report][doc-11] (Russian) separates automated evidence from pending live
acceptance.

## Run the voice smoke test

Follow the [voice test guide][doc-12] (Russian) to install the bot on a private
test server and populate a local `.env` from `.env.example`. With a listener in
the configured voice channel, run:

```powershell
npm run voice:smoke
```

This separate command connects once, plays a quiet two-second signal, and closes
the client. Confirm audibility with the listener; a successful exit alone is
insufficient. The [fixture documentation][doc-13] records its origin and
generation parameters.

## Run the music pilot

Follow the [Audius pilot guide][doc-14] (Russian). Keep the existing Discord
values in `.env` and add `DISCORD_TEXT_CHANNEL_ID` and `AUDIUS_TRACK_ID=B0aN9`.
With a listener in the voice channel, run:

```powershell
npm run music:smoke
```

The bot publishes temporary attribution, plays the approved three-minute track,
and removes the message on completion. Loss of required voice permissions or
server muting cancels playback and runs cleanup; the one-shot command exits with
code 1. Revoking only SendMessages after attribution was posted lets the current
track finish; successful completion and cleanup exit with code 0. Each new
invocation checks permissions again; canceled sessions do not resume
automatically. The [source preflight report][doc-15] records the track approval
and conversion result. The pilot supports one approved track; it does not
provide general search or a queue.

[doc-1]: ../testing/persistent-runtime-testing.md
[doc-2]: ../decisions/records/ADR-0023-queue-capacity-150.md
[doc-3]: ../testing/playback-queue-testing.md
[doc-4]: ../testing/results/2026-12-07-queue-capacity-150-acceptance.md
[doc-5]: ../testing/player-pause-testing.md
[doc-6]: ../testing/web-playback-testing.md
[doc-7]: ../testing/discord-oauth-testing.md
[doc-8]: ../architecture/audio-analysis.md
[doc-9]: ../testing/audio-analysis-smoke-testing.md
[doc-10]: ../testing/queue-architecture-testing.md
[doc-11]: ../testing/results/2026-12-04-web-queue.md
[doc-12]: ../testing/discord-voice-smoke-testing.md
[doc-13]: ../../fixtures/audio/README.md
[doc-14]: ../testing/audius-source-pilot-testing.md
[doc-15]: ../testing/results/2026-12-02-audius-source-preflight.md
[navigation]: ../../README.md
[settings]: ../development/sources-and-runtime.md#настройки-серверов
