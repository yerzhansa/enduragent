# Privacy

The full policy, covering both the website and the software, is at
<https://enduragent.icu/privacy.html>. This page covers the background requests that official
Desktop releases make.

Your training data stays on your machine, and no server of ours holds your training history. The
Desktop app keeps your conversation with the coach in its local database on this computer, and
Settings › Conversation & time › Delete history removes it. Your prompt and the training numbers in
it go to the model provider you chose; your intervals.icu sign-in goes to intervals.icu.

Free Coach is optional. If you sign in with Google, the Enduragent Credits service keeps a record
of your Google account without your email, name or picture, and a record of the Free Coach key it
made for you. Your free credit balance is held on that key at OpenRouter. If you
delete your Enduragent account, the service keeps only a record that the account existed, without
your email, for 24 months. Desktop reads the Free Coach offer from the Credits service when it
shows the AI choice or starts with Free Coach, and once more if the Free Coach model stops working.
Your Free Coach key stays in Desktop's encrypted credential store on this computer. Your chats go
straight from Desktop to OpenRouter and never pass through an Enduragent server.

The Desktop app does not connect to Telegram. Versions 0.17.0 and earlier could run a Telegram bot.
The first start after the update deletes its saved token, on/off choice and sleep record. If the
Desktop app wrote the list of Telegram users you allowed (`allowed-senders.json`), that start also
deletes the list and the app's records of the bot's command menus (`telegram-command-menus`), usage
session (`usage-session-telegram-desktop.json`), read position and reset note. If a file cannot be
deleted, the app tries again at the next start. Old Telegram chats stay on this computer until you
delete them. They are files in the `sessions` and `transcripts` folders of `~/.enduragent`, and
Delete history leaves them there. The app's own log on this computer can still hold their Telegram
chat IDs. The bot stays in your Telegram account until you delete it with BotFather.

### Installation heartbeat

An official Desktop release attempts an HTTPS installation heartbeat at startup and on
its daily timer. A timestamp in the Desktop preferences directory limits it to at most once in any
24-hour period across restarts and is saved before the request, so an unavailable endpoint is not
retried until the next daily opportunity. The request contains only `enduragent-desktop`, the app
version, the platform channel (`macos` or `windows`), and a random UUID generated once and stored in
that preferences directory. It contains no athlete data, message content, credentials,
configuration, hardware identifier, or feature activity. Set `ENDURAGENT_NO_USAGE_PING=1` before
launch to disable it; disabled and unofficial builds create no heartbeat state.

### Desktop usage events

An official Desktop release sends anonymous usage events from first launch, with a short note in the
Setup card. They hold data about how you use the app, such as screens, buttons, settings and your AI
model. They never contain ride data, power, heart rate, workout steps, what you or the coach write,
or keys. Turn them off in Settings › Privacy › Share usage data, or set `ENDURAGENT_TELEMETRY=0` or
`DO_NOT_TRACK=1` before launch; they are always off on CI.

Each event carries a random install ID, a random session ID, the app version, the surface
(`desktop`), your OS (`macos` or `windows`), its major version, your chip type (`arm64` or `x64`)
and only the fields listed here. A new session ID starts after 30 minutes without an event. It ties
the events of one sitting together and names no person. Versions 0.17.0 and earlier also send events
about Telegram, from the app and from the bot they can run; the full policy at
<https://enduragent.icu/privacy.html> lists them.

| Where | Events |
| --- | --- |
| Whole app | `app_opened` (whether you opened it or it started at login); `provider_connected` (which AI provider, including `enduragent-free` for Free Coach); `intervals_connected`; `free_credits_low` (your free credits are running low); `free_credits_exhausted` (your free credits ran out); `app_updated` (the version before the update, and how it was installed: restart button, on quit, Store or other); `app_state` (at most once a day: your AI choice, provider and model, whether intervals.icu is connected, whether you have a Plan and rides, whether updates are on, your language, units, appearance, palette, week delivery, start at login and spend cap mode, with a model outside our list sent as `custom`); `update_check_finished` (started by the app or by you, and the result: current, available or failed); `update_downloaded` (the new version, though a Microsoft Store update can have none); `update_restart_pressed` (where you pressed Restart to update, sidebar or Settings, and the new version, though a Microsoft Store update can have none); `update_failed` (the stage: check, download or install, and the outcome: failed, or needs a restart); `control_used` (the fixed ID of the button, link, switch or menu item you pressed, such as `calendar.week.next`, never its label or what you type); `error_shown` (which error or notice the app showed, from a fixed list such as `calendar.refresh-failed`, never its text); `startup_error_shown` (the kind of problem that stopped the app from starting, never its text); `feedback_opened` (the page you were on); `feedback_sent` (the page you were on and the note's random submission ID, never the note); `sync_finished` (what started the sync: the app, the sidebar, a Coach card or Activity review, and the result: synced, failed or sign-in needed); `tray_item_used` (the tray or menu bar item you chose: open, Settings, start at login or quit) |
| Coach | `page_opened`; `message_sent` (a count, never the text); `coach_reply_finished` (provider, model, input and output tokens, cached tokens, the number of steps, duration, completed, stopped or failed, and for a failed reply what kind of failure: auth, billing, model, rate, network, data policy or other); `plan_created`; `plan_creation_step_reached` (the step of making a new Plan you reached: goal, week, limits, or draft); `plan_creation_week_accepted` (you accepted your usual week, once for each new Plan you make, and where it came from: history, preference, preset, or athlete); `plan_creation_discarded` (you discarded a Plan you were making, and the step you were on); `plan_activate_pressed` (you pressed Activate Plan on a Draft); `plan_activate_finished` (how that ended: activated, refused or unconfirmed, and for a refusal which kind: plan-unread, draft-changed, plan-changed or not-saved; never the Plan); `change_set_decided` (approved or rejected, number of workouts, and on Desktop the kind of change: Plan, one workout or today's choice, and whether your edits were kept); `workout_review_shown` (the Coach showed you a workout card: number of workouts); `workout_review_sent` (the workouts of the card are in your intervals.icu calendar: number of workouts); `workout_review_canceled` (you closed the card without sending it); `workout_review_failed` (the card could not be sent: partial, uncertain or blocked); `free_model_offered`; `free_model_used`; `buy_credits_clicked` (the placement where you pressed Buy credits: `settings`, `low_credits_notice` or `exhausted_card`); `free_grants_paused_shown` (the app showed that free credits are paused); `enduragent_account_erased` (you deleted your Enduragent account); `setup_shown` (the Setup card was shown, before an AI is connected); `sign_in_started` (you started a browser sign-in, and with which service: `google`, `openrouter`, `chatgpt` or `intervals`; never the account); `sign_in_finished` (the service and the result: connected, canceled, failed, no free credits or paused); `ai_lane_chosen` (the AI option you chose, and where: the Setup card, Settings or a notice); `attachment_added` (how you added it: chosen, pasted or dropped, and its kind: image, document, activity or workout, never the file or its name); `attachment_failed` (why: limit, rejected, storage or password); `starter_prompt_used` (which of the app's own starter prompts, never text you typed); `question_answered` (answered or skipped, by click or key, never the answer); `chat_notice_shown` (which notice the chat showed, such as free credits out or the spend cap, never its text); `reply_retry_decided` (retry or discard); `coach_card_shown` (which kind of Coach card); `coach_card_answered` (the kind of card and which of its buttons you pressed); `plan_goal_chosen` (an event from your calendar, a typed event or a focus, and for a focus which one: raise FTP, endurance, climbing or general, never the event's name or date); `plan_draft_edited` (which part of the Draft you edited, such as the week or the hours, never the values); `plan_quick_change_used` (which quick change: one less hard day, a longer weekend ride or start a week later); `plan_change_undone`; `ask_coach_opened` (where you opened Ask Coach from: a workout, a custom workout, a ride, the next card, an FTP test or a Coach card); `external_link_opened` (which kind of link you opened: one of the app's own, such as the privacy page, or a link in a coach reply, never the address) |
| Calendar | `page_opened`; `plan_created`; `change_set_decided`; `life_happened_applied` (the "Life happened" option you used on today's workout: `only-45-min`, `cant-ride` or `tired-or-sick`; never the workout or its duration); `life_happened_undone` (you undid it); `keep_it_easy_decided` (you started or ended-early "Keep it easy until I feel better"); `calendar_custom_opened` (you opened a custom workout; never the workout); `calendar_custom_removed` (you removed a custom workout; never the workout); `workout_opened` (planned, changed or activity, never the workout); `workout_moved` (dragged or by button, whether it swapped with another workout, and the result: moved, failed or canceled, never the workout or the days); `intervals_change_resolved` (what changed in intervals.icu: deleted, moved or edited, and your choice: keep or put back); `weeks_review_opened` (the first weeks, one week or a replacement, opened by you or by the app); `weeks_review_finished` (approved, not now or failed, the number of workouts, and whether an FTP was set, skipped or not asked); `plan_details_opened`; `plan_replace_started`; `plan_ended` (whether your changes were removed too); `workouts_exported` (the file format: `zwo`, `mrc`, `erg` or `fit`, and the result: saved, canceled or failed); `note_saved` (on a workout or a ride, never the note); `custom_workout_decided` (keep or restore); `ftp_sheet_opened` (where you opened it from: a workout, a ride or the next card); `ftp_proposal_answered` (keep, use, confirm or cancel, never the FTP); `ask_coach_opened` (the same fields as in Coach); `external_link_opened` (the same fields as in Coach) |
| Activity review | `page_opened`; `activity_review_opened`; `ride_match_decided` (confirm, extra or rematch, never the ride); `verdict_rewrite_requested`; `ride_files_imported` (by button or by drop, and the result: imported, failed or canceled, never the files); `note_saved` (the same fields as in Calendar); `ftp_sheet_opened` (the same fields as in Calendar); `ftp_proposal_answered` (the same fields as in Calendar); `ask_coach_opened` (the same fields as in Coach); `sync_finished` (the same fields as in Whole app); `external_link_opened` (the same fields as in Coach) |
| Settings | `page_opened`; `provider_connected`; `intervals_connected`; `buy_credits_clicked` (the same field as in Coach); `free_grants_paused_shown`; `enduragent_account_erased`; `sign_in_started` (the same field as in Coach); `sign_in_finished` (the same fields as in Coach); `ai_lane_chosen` (the same fields as in Coach); `model_changed` (the provider and the model, with a model outside our list sent as `custom`); `setting_changed` (which setting, and its new value for language, units, appearance, palette, week delivery, start at login and spend cap mode, and for the spend cap and the time zone only that it changed, never the amount or the zone); `usage_sharing_turned_on`; `credential_removed` (which kind: AI key, ChatGPT sign-in, intervals.icu or all, never the key); `history_deleted` (the range: 90 days, 1 year or everything); `free_coach_signed_out`; `account_delete_started` (where from: setup or privacy); `update_check_finished` (the same fields as in Whole app); `update_restart_pressed` (the same fields as in Whole app); `external_link_opened` (the same fields as in Coach) |

Events never contain what you or the coach write, ride data, power, heart rate, workout steps, keys,
tokens, passwords, your name or your email. Our server derives your country from the IP address and
then drops the IP.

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

### Feedback

Feedback is opt-in. Nothing is sent unless you write a note and send it. In the Desktop app, choose
**Feedback** in the sidebar, write your note and press **Send**. The app sends the note to
`feedback.enduragent.icu`. The coach model does not receive it. While **Share usage data** is on,
the Desktop form also sends the usage events `feedback_opened` and `feedback_sent`. `feedback_sent`
carries the note's random submission UUID and never the note, so we can find the anonymous usage
events of that session, such as an error shown before the note. With **Share usage data** off, a
note is linked to nothing. The stored fields are the trimmed note, the channel (`desktop`), a random
submission UUID the app generated, and the time the mailbox received it. Training data, transcripts,
credentials, intervals.icu athlete ids, ride files, the installation heartbeat UUID, IP address, and
user-agent are not stored. Notes are not used to train a model and are not written to the heartbeat
dataset. The operator deletes a note after reading, and in any case within twelve months.

The heartbeat endpoint stores those four fields, a count, and the time the request was received for
up to three months so the project can estimate active installations. Like any HTTPS service, its
hosting provider can receive ordinary network metadata such as an IP address and user agent.

Updates are separate and never depend on the heartbeat endpoint. On a Mac, the desktop app checks
for updates at launch and every six hours, over HTTPS, against `updates.enduragent.icu` (which
serves our GitHub release artifacts). That update request carries no athlete data and no
credentials. It does carry a random ID that the update library makes once and stores on your Mac.
Our update server does not use this ID, and it is not the ID of the heartbeat or of the usage
events. The server can receive the same ordinary network metadata as the heartbeat endpoint. The
app installs a downloaded update when you choose **Restart to update**, or when you quit the app.
It never installs a prerelease or a downgrade. On Windows, the Microsoft Store updates the app, and
the app itself asks no update server.
