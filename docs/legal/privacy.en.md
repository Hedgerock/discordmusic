# HedgeRiff Privacy Policy

[Back to documents][index] · [Русский](privacy.ru.md)

**Draft for review. Not yet in force.** Version `{{version}}`. Effective date —
`{{effective_date}}`. Hosting arrangements and legal bases must be verified
before launch.

**If you listen in Discord**, other members of the same voice channel may see
your name and avatar in HedgeRiff even if you have never opened the player. The
bot does not record your speech.

**If you add a track**, server members who can view the channel may see who
added it even when they are outside the room. Signing out of the panel leaves
tracks already added to the shared queue in place.

## 1. Who is responsible for your data

The controller for this installation of HedgeRiff is `{{operator}}`, an
individual based in Ukraine. For privacy questions, complaints and deletion
requests, contact **`{{privacy_contact}}`**. You do not need to sign in to
contact us.

Additional data protection contacts and EU representative details, if
applicable, are `{{privacy_roles}}`. If you use an independent installation of
HedgeRiff, contact its operator. Their data practices may differ.

## 2. Sign-in and room access

When you open the panel, the system accepting the connection sees your network
address. The web service receives the request path, headers, cookies and
commands you submit. Section 7 covers retention by hosting providers.

HedgeRiff asks Discord for the `identify` and `guilds` permissions. Discord
receives the app details and return address. The service uses a one-time code to
obtain an access token, your Discord ID, display name, avatar URL and server
list. It does not request your email address.

The server list is used for the current request. The bot checks membership,
roles, permissions, channels and voice states to show available rooms and
authorize commands. The bot's Discord client updates its cache as events arrive.
The cache lasts at most as long as the process runs.

- To sign you in and prevent forged requests, the server keeps your profile,
  access token and session security values in memory. The access token stays on
  the server. The service does not retain a refresh token.
- You must sign in to control the player through the panel. Playback controls
  also require permission to view and connect to the voice channel and your
  presence in it.
- The panel shows the number of other listeners in your room and up to three
  names with avatars. Discord supplies these details. The bot does not request
  your friends list. When you leave, you drop out of this list once the voice
  state updates. Credits for tracks you added are kept separately.

## 3. Browser storage and signing out

Cookies tie the sign-in process to your browser. Blocking these cookies prevents
sign-in. Over HTTPS, their names start with `__Host-`.

- `dm_login` is valid for a single sign-in attempt for up to 5 minutes.
- `dm_session` keeps you signed in for up to 8 hours or until the Discord token
  expires, whichever comes first. Signing out ends this session and clears its
  cookie. Other sessions and the app authorization in Discord are separate.
- The player uses `localStorage` to remember the language, visualizer mode,
  color and automatic color changes until you clear site data. Without saved
  preferences, you may need to choose again. You can set the optional
  `dm.diagnostics` flag in the tab's `sessionStorage` and remove it in the
  browser. Signing out preserves language and appearance preferences.

## 4. Links, music and history

You provide a link when you want to add music. The server receives the full
address, including parameters, the selected mode and room details. Avoid links
that contain secrets. To check and add music, the service associates track IDs,
titles, order, availability and errors with your session and request.

- A preview lasts 10 minutes from creation or the last verification step. An
  import can run for up to 15 minutes. Its private report is available for up to
  10 minutes after completion. Music and imports can continue after you close
  the tab. Signing out cancels your import and ends access to its reports.
- The queue holds up to 150 upcoming tracks and 20 history entries. The panel
  may receive the contributor's name, avatar and Discord ID with each track. The
  server response includes the ID even when the screen hides it. Server members
  with permission to view the channel (`ViewChannel`) can read the queue.
- After the queue ends, the bot may wait in the channel for up to 2 minutes.
  Once cleanup is confirmed, the last track, history and related participant
  data remain until a new session starts or the process stops, for at most 10
  minutes. If cleanup fails, data may remain until the issue is resolved. Access
  can expire before the data is removed from memory.

Music goes to the voice channel. The browser receives data for the visualizer.
The player processes audio in memory without saving a music file. The bot
connects with incoming voice audio disabled.

When a member with Manage Server permission selects a message channel, the
service stores the server and channel IDs until replaced or removed, with no
fixed time limit. In discovery mode, confirmed bot removal clears the mapping.
Explicit settings can keep or restore it. A temporary disconnection leaves it in
place.

Anyone with access to that text channel can see the artist, track title and
link, plus license information for Audius. At the end of the track the bot
requests deletion of the message. If deletion fails, it may remain in Discord.

## 5. Other services

- [Discord][discord] handles sign-in, room information, messages and audio
  delivery. Your browser loads icons and avatars from `cdn.discordapp.com`. The
  delivery server sees your browser's network address and an image path
  containing an ID and a hash.
- When regular playlist previews are enabled, HedgeRiff uses YouTube API
  Services. The server sends Google the project key, playlist and video IDs and
  pagination parameters. It uses titles, creator information and duration to
  select and display tracks. Views and likes may also be displayed.
- When playback is enabled, a separate server component, yt-dlp, contacts
  YouTube and delivery servers using a video ID or the starting video of a mix.
  There is no Google sign-in. The server does not forward YouTube browser
  cookies. See the [Google Privacy Policy][google] and [YouTube Terms of
  Service][yt-terms].
- For an [Audius][audius] track, the server requests metadata by ID and fetches
  audio from delivery servers. Music providers do not need your Discord ID for
  these requests. Opening a video or creator link connects your browser directly
  to that platform.

## 6. Reliability and diagnostics

The service uses member and server IDs to limit frequent or duplicate commands.
Request counters last 1 minute. To recognize retries the server keeps request
IDs, parameters and results for up to 10 minutes.

The standard event log records the time, severity, event code and format
version. It has no fields for names, IDs or links. At startup and hourly, the
server retains files for the current and previous 6 UTC dates. Older files
remain during downtime until the next cleanup. Each metrics snapshot replaces
the previous one. The latest remains until replaced or deleted. Only designated
accounts can view the API usage summary in the panel. Their Discord IDs stay in
the settings until removed from the access list.

The monitor records status and latency in two rotating files with a 1 MiB
threshold and no calendar expiry. When alerts are enabled, [Telegram][telegram]
receives a chat ID and service status without track or Discord account details.
Delivered messages are not automatically deleted.

Optional diagnostics may show timestamps, errors and request, server, session or
track IDs in a terminal or browser console. Saved copies of this output have
separate retention periods.

## 7. Hosting and international transfers

The service is operated from Ukraine. People who maintain it may have access to
settings, logs and the channel database according to their permissions.

- Hosting, recipients, countries of access, network logs, diagnostics, backups
  and retention periods — `{{deployment}}`.
- Conditions for international transfers, safeguards and how to obtain a copy of
  them — `{{transfers}}`.

## 8. Purposes and legal bases

The proposed legal bases need confirmation before launch under [Ukrainian
law][ua] and, where applicable, the [GDPR][gdpr].

- Sign-in, permission checks, playback and the shared queue rely on performance
  of the contract for the service you request, to the extent necessary.
- Abuse prevention and troubleshooting serve the legitimate interest of keeping
  the service safe and reliable.
- Showing who is present and who added a track serves the participants'
  legitimate interest in coordinating their shared queue. This must be weighed
  separately against the rights of those affected, including people who never
  signed in. Another listener's sign-in does not give consent on your behalf.
- Responding to mandatory requests is based on applicable legal obligations.
  Where an optional feature requires consent, the service must ask separately
  before enabling it. Declining should leave other features available.

## 9. Your rights and how to contact us

Write to **`{{privacy_contact}}`**. Describe what you want to check or change,
the approximate time and room if known. Do not send passwords, tokens, cookies
or full logs. We may need more information to verify your identity. Handling and
retention of correspondence — `{{request_handling}}`.

You may ask about data sources, purposes and recipients, request access, obtain
a copy and ask for correction or deletion. Where applicable, you may restrict or
object to processing, request data portability and withdraw consent for the
future. The panel has no single command to erase all of your history entries. A
request requires separate checks of shared history, messages and backups.

- For [access requests under Ukrainian law][ua-access], the decision is
  communicated within 10 working days. The usual deadline for providing the data
  is 30 calendar days after receipt. You may contact the [Ukrainian Parliament
  Commissioner for Human Rights][ombudsman] or go to court.
- Where the GDPR applies, the usual response period is 1 month. Complex or
  numerous requests may require up to 2 additional months, with reasons given
  within the first month. You can complain to a supervisory authority, such as
  [IMY][imy] in Sweden.
- [Discord's terms][dc-dev] require prompt correction of API data on request and
  prompt deletion on a member's request, when the data is no longer needed or
  when the service closes. Data that the law requires us to keep is exempt. A
  request to HedgeRiff does not delete your Discord account.
- Under the [YouTube policies][youtube], stored user data covered by section
  III.E.4 must be deleted on request as soon as possible, within 7 calendar
  days. This does not delete data held by YouTube itself. Temporarily stored
  non-authorized API data must be refreshed or deleted within 30 calendar days.

Response and deletion times can differ. The reply will explain the outcome and
any applicable limitations.

[index]: README.md
[discord]: https://discord.com/privacy
[dc-dev]:
  https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service
[google]: https://policies.google.com/privacy
[youtube]: https://developers.google.com/youtube/terms/developer-policies
[yt-terms]: https://www.youtube.com/t/terms
[audius]: https://audius.co/documents/PrivacyPolicy.pdf
[telegram]: https://telegram.org/privacy
[ua]: https://data.rada.gov.ua/ogd/zak/perv/text/d325478.htm
[ua-access]:
  https://ombudsman.gov.ua/news_details/pravo-na-dostup-do-svoyih-personalnih-danih-garantovane-konstituciyeyu-ukrayini-i-zakonom-ukrayini-pro-zahist-personalnih-danih
[ombudsman]: https://ombudsman.gov.ua/uk/zayavniku
[gdpr]: https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/
[imy]: https://www.imy.se/en/complaint
