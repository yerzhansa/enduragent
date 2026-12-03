# Privacy

The full policy, covering both the website and the software, is at
<https://enduragent.icu/privacy.html>. This page lists what the Desktop app, the terminal app and
the Telegram bot send, where it goes, and how to turn each part off.

Your training data stays on your machine. There is no Enduragent account and no server of ours
that holds your training history. What does leave your computer:

- your messages and the training numbers a reply needs, to the AI provider you chose;
- requests to intervals.icu, for the rides it reads and the workouts you approve;
- anonymous usage events, until you turn them off;
- a daily installation heartbeat, until you turn it off;
- a Desktop crash report, only when you click to send it;
- a `/feedback` note, only when you send one.

Access to a self-hosted Telegram bot is limited to an allowlist you control — see
[telegram.md](./telegram.md).

### intervals.icu

Desktop connects with **Sign in with intervals.icu**, and says what it does with intervals.icu
before you sign in. The sign-in asks intervals.icu to let the app read your activities, wellness,
calendar and sport settings, write workouts to your calendar, and change your sport settings, such
as your FTP. The app writes to intervals.icu only workouts you approve and an FTP you confirm. The
sign-in is kept encrypted on your computer (Keychain on macOS, DPAPI on Windows). Desktop no longer
syncs with a pasted intervals.icu API key: a key from an older setup stays stored but unused, and
signing in replaces it. Disconnecting in Settings removes the sign-in from your computer and asks
intervals.icu to revoke it; you can also remove Enduragent's access in your intervals.icu settings.
The terminal app and the self-hosted Telegram bot use the intervals.icu API key from their
`config.yaml` or `INTERVALS_API_KEY`. Every app talks to intervals.icu directly; your training data
does not pass through a server of ours.

### AI providers and model training

Your messages, and the training numbers the coach needs to answer them, go to the AI provider you
chose (for example Anthropic, OpenAI, Google or OpenRouter; see [providers.md](./providers.md)),
under that provider's terms. Enduragent never trains a model on your data.

### Update checks and the installation heartbeat

As part of its background version-check behavior, Cycling Coach can make an HTTPS request to `ping.enduragent.icu`. That endpoint returns the latest published version (the same answer `registry.npmjs.org` gives) and records a pseudonymous installation count so the project can see roughly how many instances are running across install channels. The request contains no athlete data, message content, or credentials.

The bot attempts telemetry on Telegram-mode startup and again every 24 hours, but a timestamp in the installation data directory limits it to at most once in any 24-hour period even across restarts. The timestamp is saved before the request, so a crash or an unreachable endpoint cannot retry telemetry for 24 hours. If the endpoint is unavailable or rate-limited, the bot silently falls back to `registry.npmjs.org` for the version result.

Set `CYCLING_COACH_NO_UPDATE_CHECK=1` to disable the automatic background checks (both the startup check and the daily re-check). The operator-initiated `/update` and `/whatsnew` commands never initiate telemetry; their version lookups use `registry.npmjs.org` and reuse a recent or already-running result. `/whatsnew` also reaches the GitHub Releases API for release notes. In managed container deploys, `/update` does not run npm; image hosts update by redeploying the container image.

An official Desktop release separately attempts an HTTPS installation heartbeat at startup and on
its daily timer. A timestamp in the Desktop preferences directory limits it to at most once in any
24-hour period across restarts and is saved before the request, so an unavailable endpoint is not
retried until the next daily opportunity. The request contains only `enduragent-desktop`, the app
version, the platform channel (`macos` or `windows`), and a random UUID generated once and stored in
that preferences directory. It contains no athlete data, message content, credentials,
configuration, hardware identifier, or feature activity. Set `ENDURAGENT_NO_USAGE_PING=1` before
launch to disable it; disabled and unofficial builds create no heartbeat state.

The heartbeat endpoint stores those four fields, a count, and the time the request was received for
up to three months so the project can estimate active installations. Like any HTTPS service, its
hosting provider can receive ordinary network metadata such as an IP address and user agent. The
Desktop updater remains separate: it checks `https://updates.enduragent.icu/` for the latest
GitHub release artifacts and never depends on the heartbeat endpoint. That host can receive the
same ordinary network metadata as the heartbeat endpoint.

The heartbeat is not a usage event. It keeps running when usage data is off, whether by the
Desktop switch, `ENDURAGENT_TELEMETRY=0` or `DO_NOT_TRACK=1`, and stops only with its own
variables: `ENDURAGENT_NO_USAGE_PING=1` for Desktop and `CYCLING_COACH_NO_UPDATE_CHECK=1` for the
bot. Its random ID is not the usage-event install ID, so the two can't be joined.

Desktop does not fetch release notes in the background. Choosing **What’s new** explicitly contacts
`registry.npmjs.org` for the latest published version and the GitHub Releases API for that exact
version’s athlete-facing notes. Those requests send no installation identifier, credential,
configuration, or athlete data.

### Usage events

Official builds send anonymous usage events so we can see what to improve: official Desktop
releases, the `cycling-coach` terminal app from npm, and the Telegram bots they run. Development
builds and source checkouts send none. Events go over HTTPS to `events.enduragent.icu`, our server.
It accepts only the events and fields listed below, adds your country from the IP address, drops the
IP and passes the event on to PostHog, in the US. PostHog gets the event from our server, not from
your computer.

Set `ENDURAGENT_TELEMETRY=0` or `DO_NOT_TRACK=1` before start to turn them off on any surface; they
are always off on CI. On Desktop, Settings › Privacy › Share usage data turns them off too, and
also covers the Telegram bot the Desktop app runs. The terminal app says once, on its first run,
that usage data is on and how to turn it off; a bot writes a `[usage]` line to its log when it
starts.

An official Desktop release sends usage events once you have answered or closed its notice (at the
bottom of setup, or above the Chat composer). Until then, the app keeps its own events in memory: it
sends them once you answer, and drops them if you turn sharing off or close the app without
answering. Coach replies and the Telegram bot's events from that time are not kept at all.

Each event carries a random install ID (stored on your computer and sent as a hash; not the
heartbeat's ID), the app version, the surface (`desktop`, `cli`, `telegram-self-hosted`, or
`telegram-desktop` for the bot the Desktop app runs), your OS (`macos`, `windows` or `linux`; the
bots send none) and only the fields listed here:

| Where | Events |
| --- | --- |
| Desktop, whole app | `app_opened`; `provider_connected` (which AI provider); `intervals_connected` |
| Desktop Chat | `page_opened`; `conversation_started`; `message_sent` (a count, never the text); `coach_reply_finished` (provider, model ID or `custom`, input and output tokens, duration, and whether it completed, stopped or failed); `plan_created`; `change_set_decided` (approved or rejected, number of workouts); `free_model_offered` and `free_model_used` (listed, but not sent yet: the app has no free model yet) |
| Desktop Past chats | `page_opened` |
| Desktop Calendar | `page_opened`; `plan_created`; `change_set_decided` |
| Desktop Activity review | `page_opened`; `activity_review_opened` |
| Desktop Settings | `page_opened`; `provider_connected`; `intervals_connected`; `telegram_bot_connected` (a Telegram bot token is saved); `telegram_paired` (the bot is paired with your Telegram account); `telegram_disconnected` (the bot is removed) |
| Terminal app | `app_opened`; `message_sent`; `coach_reply_finished`; `change_set_decided` |
| Telegram bots | `app_opened`; `conversation_started`; `message_sent`; `coach_reply_finished`; `telegram_command_used` (only `status`, `workout`, `plan`, `review`, `sync`, `feedback` or `other`); the self-hosted bot also `change_set_decided`, and `telegram_paired` when `setup`, its first start or `add-sender` adds a Telegram user to the allowlist |

`telegram_command_used` never carries what follows the command, and any other command, such as
`/start`, is sent as `other`. Events never contain what you or the coach write, your Plan, rides or
other training data, keys, tokens, passwords, bot names, Telegram user IDs, your name or your
email.

### Crash reports (Desktop, only when you click)

When a Desktop window hits an error it can't recover from, it shows an error page with **Restart
Enduragent** and **Send crash report**. If a crash closed the app, the next launch shows a card
above the message box that asks whether to send the saved report. Nothing is sent until you click
**Send crash report** or **Send report**. `DO_NOT_TRACK=1`, `ENDURAGENT_TELEMETRY=0` and the
usage switch don't hide the button or the card, because neither sends anything on its own.

A report goes to Sentry, in its US region, and holds only:

- the error type;
- where it happened: the stack lines, cut to the app's own files and written as `app:///…`, so
  your user name and folders are not in it;
- the app version;
- the OS name and major version;
- the time, to the minute.

A native crash, where the app's process itself stopped, sends only "Native crash", the app version
and the OS. Its crash file stays on your computer and is never uploaded. The page and the card show
the whole report before you send it, and **Copy** puts the same fields on the clipboard.

A report never holds the error message, your chat text, Plan, rides, keys or tokens, console logs,
your time zone or locale, local variables, Electron, Chrome or Node versions, a device or
installation ID, sessions or usage counts. Sentry's IP storage is off for the whole organisation,
and an organisation rule removes any location Sentry reads from the connection, so your IP address
and location are not stored. Like any HTTPS request, the connection itself reaches Sentry from your
IP address.

A report waits unsent in the app's data folder, under `crash-reports`. **Don't send** deletes it at
once, **Send report** deletes it once Sentry has it, and an unanswered report is deleted unsent
after 30 days. **Restart Enduragent** on the error page drops that window's report without sending
it. Builds made without a crash-report address, such as development and unofficial builds, don't
show **Send crash report** or the card and don't save reports; they still delete saved reports
after 30 days. Settings › Privacy shows a **Crash reports** line with no switch, because nothing is
sent without your click. The terminal app and the Telegram bots send no crash reports.

### Tracing (off by default)

The coach can send OpenTelemetry traces of its turns to a collector you run, such as a local
Jaeger. It is off unless the coach starts with both `ENDURAGENT_OTEL=1` and
`OTEL_EXPORTER_OTLP_ENDPOINT` set to an `http://` or `https://` address, for example
`http://localhost:4318`. When both are set, the coach sends OTLP over HTTP to
`<endpoint>/v1/traces` and nowhere else. When either is missing, the tracing SDK is not loaded and
nothing is sent. If the switch is on but the address is not usable, tracing stays off; a coach run
from a terminal prints a warning there, while the apps' coach has no terminal to print to.

The coach reads the two settings once, when it starts, and keeps them until it stops:

- `enduragent ask --local` and the other `--local` commands run their own coach, so the variables
  in that shell apply.
- Without `--local`, the `enduragent` CLI hands turns to its background coach. A background coach
  that is already running keeps the settings it started with, so set the variables before it
  starts, and restart it to turn tracing on or off.
- The Mac and Windows apps start their coach with the app's environment. On a Mac, a launch from
  Finder or the Dock has neither variable. On Windows, the app inherits your user environment
  variables, so setting both there turns tracing on for the app too.

Each coach turn becomes one trace: a `coach.turn` span, an `llm.generate` span for each model call
and a `tool.call` span for each tool the coach runs. A span carries the turn's random ID, the
outcome and error class, the model provider and model, which part of the coach made the call, the
attempt number, input and output token counts, the known cost in US dollars, durations, and tool
names. A span never carries your messages, the coach's replies, tool arguments or results, error
messages, memory, your chat ID, or your training data. Whoever runs the collector can read what is
on the spans. If the collector cannot be reached, the coach gives up on that batch after about two
seconds and carries on, with a warning when it runs in a terminal.

### /feedback

`/feedback` is opt-in. Nothing is sent unless you run the command with a note. Telegram and Desktop
POST that note to `feedback.enduragent.icu`. The coach model does not receive this path. The stored
fields are the trimmed note, the channel (`telegram` or `desktop`), a random submission UUID the app
generated, and the time the mailbox received it. Training data, transcripts, credentials,
intervals.icu athlete ids, ride files, the installation heartbeat UUID, IP address, and user-agent
are not stored. Notes are not used to train a model and are not written to the heartbeat dataset.
The operator deletes a note after reading, and in any case within twelve months.
