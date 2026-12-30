# @enduragent/i18n

## 0.5.10

### Patch Changes

- faf3554: User-facing: You can now pick Claude Sonnet 5.6, Claude Opus 5.6, Gemini Helium, MiniMax M4 and GLM-5.4 in Setup and Settings, and outdated models are gone from the lists.
  User-facing: New ChatGPT sign-ins now start on GPT-6 Luna. If you used GPT-5.6 Sol or GPT-5.6 Luna with ChatGPT, the app moves you to GPT-6 Luna, because ChatGPT no longer offers them.
  User-facing: The model lists no longer label a model as "recommended".

  Bundled model catalog seed revision 13, matching the published catalog revision 13. New defaults: Anthropic `claude-sonnet-5-6`, ChatGPT sign-in and Codex agent `gpt-6-luna`, MiniMax `MiniMax-M4`, Z.ai `glm-5.4`. Saved configs that name `gpt-5.6-sol` or `gpt-5.6-luna` on ChatGPT sign-in, or `gpt-5.6-sol` on the Codex agent, load with `gpt-6-luna`. Every other id the list dropped is still served by its provider, so a saved choice is kept and Settings offers its successor. The published `gpt-6.3-astra` entry needs a compatibility profile this app does not install, so it is not offered.

## 0.5.9

### Patch Changes

- 9a40e82: Adds the coach-process side of Free Coach, the optional AI lane with free starter credits for Google sign-in, still with nothing wired into the screen. The coach process keeps one Free Coach state and its record, reads the balance from OpenRouter, sends the low and used-up credit events, and tells a credit failure, a refused key and a model failure apart on a Free Coach turn. Free Coach turns count toward the daily spend limit, a changed Free Coach model is applied after the failed turn, and the Telegram bot gets its own answers. The Free Coach key comes only from the encrypted credential store, never from the environment.
- a8279ef: Adds the base for Free Coach, an optional AI lane with free starter credits for Google sign-in, with nothing wired into the screen yet. The provider value `enduragent-free` is valid in every provider list, the saved chat queue and the usage events; the Free Coach record, view, chat action and change have contracts; core has a client for the Credits service's catalog, grant and erase routes; the engine sends Free Coach turns to OpenRouter with zero data retention, no data collection, the lowest price and a capped reply size; the usage catalog has the five Free Coach events; and the coach process lets the window send only the Free Coach focus event.
- 209d177: Finishes the English Free Coach copy before translation, still hidden in builds with no Google client ID. Removes the unused Google step line from the delete flow. The new Free Coach tips show only their text, with no bold title. Opening the Settings delete confirmation clears a leftover sign-in result. The no-credits result names the lane the AI row shows, such as API key. At 1 or 2 credits the Chat receipt says there are not enough free credits for a reply. The Telegram Free Coach answers take the product name from code and use typographic apostrophes. The 16 glossaries keep "Free Coach" as a fixed name, and the renderer reads it from one place.
- 2ccbe02: Adds the Free Coach Settings row, the Enduragent account entry in Settings › Privacy and the account delete flow, still hidden in builds with no Google client ID. The row shows whole credits left and has Buy credits, Switch AI, Sign out and Delete Enduragent account, with Sign in again when Free Coach is signed in on another device. Privacy offers the delete when this computer used Free Coach before and lists the Free Coach usage events. The Coach section names Free Coach as the route with no model picker. The delete's Google step can open its sign-in page again from the window.
- 74a5483: Translates the Free Coach strings and the three Free Coach Telegram answers into all 16 translated catalogs, still hidden in builds with no Google client ID. Removes the `free-coach` entry from `unshipped-flags.json`, so `check:catalogs` and the complete-catalog test cover these keys again.
- cd039b4: Adds the window base for Free Coach, still hidden in builds with no Google client ID: the window's Free Coach state joined from the Chat feed and the sign-in, sign-out and delete answers, the focus check while Free Coach is the AI, the Buy credits message, the one Google sign-in wait, and the English Free Coach copy. The window never reports a Free Coach connection itself, and records a Buy credits press only when usage data is on. The AI lane menu moved out of the AI row with no change.
- Updated dependencies [9a40e82]
- Updated dependencies [a8279ef]
- Updated dependencies [d312b93]
  - @enduragent/coach-contract@0.7.1

## 0.5.8

### Patch Changes

- 6ffb71c: User-facing: Calendar now shows the workouts the coach sent to intervals.icu, even with no Plan, and you can ask the coach about one or remove it.
  User-facing: When a day already has a Plan ride, the workout card lets you add the new workout alongside it or replace it.

  Release 2 of spec 004 (desktop Chat simplification): custom workouts in Calendar and the same-day choice on the workout card, translated into all 17 languages.

- Updated dependencies [6ffb71c]
  - @enduragent/coach-contract@0.7.0

## 0.5.7

### Patch Changes

- d86d67a: User-facing: Chat is rebuilt. Send messages at any time, even while the coach replies; they wait in view and go in order.
  User-facing: Workouts, Plan changes and questions now appear as cards in the conversation, and nothing changes until you press a button.
  User-facing: Search, jump to a date and the / menu are gone from Chat.

  Release 1 of spec 004 (desktop Chat simplification). Removes the old Chat window, its queue and answer-box requests, the switch between the two Chats, the short-lived full form of `plan.list`, and the old Chat's texts from every catalog.

- d86d67a: User-facing: The new Chat and the Feedback form now appear in your chosen language, in all 17 languages the app supports.
- Updated dependencies [d86d67a]
  - @enduragent/coach-contract@0.6.0

## 0.5.6

### Patch Changes

- 19fa38b: User-facing: Once an AI is connected, an empty Coach shows a few questions to try, and one click sends one.
  User-facing: While your first rides sync, Coach's Training context and the sidebar say "Syncing rides…"; with no training data, the sidebar says "No training data yet".
  User-facing: With no AI, Activity review asks you to choose one for the coach's verdict, and Choose AI takes you to where you choose it in Coach.
  User-facing: With no AI, the Plan limits step says to choose one below to turn typed limits into chips; Skip still builds your Plan.

  ADR-0095 Slice 6 (Boards 6a, 6b, 7a, 7b). `coachSetupView` gains `starters` (with-rides once training data is connected, without-rides before, only for an empty conversation with a saved AI and nothing waiting). `StarterPrompts` sends through the composer's `chatActions.submit`, so a starter joins the chat queue. "Syncing rides…" reads the existing first-sync state. Choose AI is a one-shot store request, stored only while `coachSetupView().chooser` names a surface, and only that surface takes it: the Setup row opens the Board 2 picker, and the ai-needed reply scrolls into view and focuses its first AI choice. The limits line shows only while a chooser is on screen, and has no button of its own. Activity review re-reads the shown ride's review when an AI turns ready. The old `activity.review.verdict.noModel` copy leaves every catalog.

- c7919bc: User-facing: Key, credit and free-model notices in Coach, and the waiting-message labels, now appear in your language.

  ADR-0095 Slice 7. Translates the 31 English-only keys from Slices 3–5 into all 16 translated catalogs and removes the `onboardingV2` entry from `unshipped-flags.json`, so `check:catalogs` covers them again.

- Updated dependencies [855fb58]
- Updated dependencies [3f2963d]
- Updated dependencies [38f3380]
  - @enduragent/coach-contract@0.5.0

## 0.5.5

### Patch Changes

- 4a90592: User-facing: The Coach message box now grows as you type, and Send stays off until there is something to send. Adding a 6th file now says the limit is 5 files per message and no longer blocks sending the other 5.

  The composer textarea uses `field-sizing: content` within its 40–140px bounds. Send is disabled for a blank draft with no file. Terminal admission rejections no longer block Send; only `selected` and `admitting` admissions do. Desktop main reports picked or dropped files past the 5-file limit as `message_limit` rows (up to 20 selected files per pick or drop). Unsupported-file and limit rows name the file in plain copy, the formats list sits in an info tooltip and omits images when the model cannot view them, near-zero durations show "—", and file-type icons use `--ink-2` on `--sunk`.

- 2f41c8c: User-facing: Plan cards in Coach chat now say plainly what each step does. Enter sends your Plan change answer, weeks that don't change fold into one line, and each history card says what happened.

  Plan creation no longer blames intervals.icu for missing rides when it isn't connected, and the Draft footer matches the Activate dialog. The interim check button reads "See changes", and the Evidence panel closes once a change leaves Pending.

- 2d41bb7: User-facing: Until intervals.icu is connected, /sync stays in the Coach command menu but is greyed out and says to connect intervals.icu in Settings first.

  `filterSlashCommands` takes an `intervalsConnected` context and marks `/sync` disabled with `chat.commands.syncNeedsConnection` as its detail. The arrow keys, pointer, Tab and Enter skip a disabled row, and the composer sets no active option when every match is disabled.

- 4be2831: User-facing: Messages that start with a slash, like /status, now reach your coach when it runs on your Claude subscription, which needs Claude Code 2.1.248 or later. The chat command menu no longer lists /review; review a ride from its Activity review or Ride debrief card.

  The Claude Code CLI ran a leading-slash message as its own command: /status got a canned "isn't available in this environment" reply and /review ran its code-review skill, which called Bash, Read, Glob and Grep in the coach workspace. `buildQueryOptions` now sets `verbatimPrompts` and `--disable-slash-commands`, and `CLAUDE_CLI_VERSION_FLOOR` moves from 2.1.220 to 2.1.248, the first CLI that honours `verbatimPrompts`. Telegram and the CLI keep their /review command.

- Updated dependencies [df8e98b]
- Updated dependencies [aad7b39]
- Updated dependencies [984e2ee]
- Updated dependencies [937796e]
  - @enduragent/coach-contract@0.4.4

## 0.5.4

### Patch Changes

- 5f34b2b: User-facing: The coach now tells you on the Coach page when you missed yesterday's workout, with buttons to move, drop or swap it. On the first day of a new Training Week, a week review shows last week's workouts, time, load and form with a short note and next week's main workouts. If intervals.icu stops syncing or stops accepting your sign-in, a card says so and offers Sync now or Sign in again, and it turns into a one-line note once syncing works again.

  ADR-0093 slice 5b. After each sync the daemon posts the sync-problem card or its `synced-again` receipt, then the week review (written by the new week-review prompt, with a plain fallback) and the missed-workout card. Morning checks and missed-workout cards left unanswered collapse to one line once their day ends.

- 697d52b: User-facing: The coach now speaks first on the Coach page. After a ride syncs, a ride debrief shows its load, power and heart rate with a short note and a button to open the Activity review. On a day with a planned workout, a morning check shows your HRV, sleep, form and resting heart rate: Ride as planned answers it, and Make it easier puts a request in the message box for you to send. A change to one workout now shows as a short card with Approve and Not now, and each answered card shrinks to a one-line note.

  ADR-0093 slice 5a. The daemon posts `card` entries to the SQLite timeline (migration 049 records synced ride verdicts, at most three a day) and the new `answerCoachCard` call resolves them without a model turn. The renderer reads new entries after each sync, after each answer, on opening the Coach page and every 15 seconds while it is open.

- 11e4f88: User-facing: You can search your whole conversation with the coach. Press ⌘F (Ctrl+F on Windows) or the search button on the Coach page, type a few words, and move between matches with Enter or the arrows; each match is highlighted where it was said, however far back. The calendar button next to it jumps to any day you talked with your coach. The coach can now look up what you said earlier too.

  ADR-0093 slice 3. Migration 048 adds a contentless FTS5 index of the desktop timeline, filled in the same transaction as each entry and backfilled once; erased entries are never returned. New daemon calls `searchTimeline` and `listTimelineDays` reach the renderer through main and preload. The renderer can load a window around a match or a day and load newer pages below it. The engine gains a read-only `conversation_search` tool for the desktop chat; it answers "unavailable" in other chats.

- d0bda49: User-facing: The Coach page now holds your whole conversation in one timeline. Scroll up to reach your first message, with a divider for each day and each Training Week. Past chats is gone: your earlier conversations now sit in the same timeline. Settings › Conversation & time shows how many messages are kept on this computer and lets you delete history older than 90 days, older than a year, or all of it.

  ADR-0093 slice 2. The renderer reads `getTimelinePage` from the daemon's SQLite timeline and loads earlier pages as the athlete scrolls up. The new `getConversationHistory` call counts the saved messages for Settings. The archive calls, the Past chats page and its `archive` usage event are removed.

- b7f362c: User-facing: Today's workout on the Calendar has Life happened: cut it to 45 minutes, skip it, or say you are tired or sick and keep the next days easy until you feel better. Each change goes to intervals.icu at once and has one-tap Undo, and Main Chat shows a one-line receipt for it.

  ADR-0094 slice 4. Tapping today's Active Plan workout opens the Life happened popover (Workout details opens the sheet the card opened before). A tap applies through the `plan.calendar` `life-happened` action; a workout edited in intervals.icu asks first and approves with replace-edits. Keep it easy and I feel better go through `plan_change.preview` and `plan_change.apply`. New usage events `life_happened_applied`, `life_happened_undone` and `keep_it_easy_decided` are listed in Settings › Privacy and in the privacy guide.

- 196cd9e: User-facing: Your conversation with the coach now keeps going from day to day. It no longer starts over each morning, so the coach still has yesterday's talk. New chat and Settings › Reset conversation are gone, and the Chat page is now called Coach.

  ADR-0093 slice 1. The engine skips the stale-reset branch for chat id `desktop`; Telegram and the terminal app still reset daily. The daemon no longer lets the renderer call `resetSession` or `hasSession`. The renderer loses New chat, its dialog, Settings › Danger, the desktop `/start`, the session probe and every reset state. The desktop stops sending `conversation_started`; the Telegram bot the app runs still sends it, so the in-app privacy list now names it under the bot. Past chats stays and still lists conversations archived before this release.

- aa79180: User-facing: In the Telegram bot, only the bot owner can run /update now. Anyone else is told that only the owner can install updates.
  User-facing: If /update fails to install, the bot now tells you and gives you the command to run yourself, then shuts down cleanly instead of going silent. A successful update also shuts the bot down cleanly.
  User-facing: If you remove someone from the bot's allowed senders, they no longer get replies to messages they sent just before you removed them.

  Fixes TG-1 and ACC-6 from the verify-telegram-runtime and verify-telegram-access-capture TLA+ models, which now guard both. `/update` checks `isPrimaryOperator`, and its install chain ends in a new `release.shutdown()` host seam wired to `makeBotShutdown`; `selfUpdate()` no longer calls `process.exit(0)`. `runTurn` re-reads the allowlist through a new `authorization.isAllowedSender` before `engine.chat`, before an error reply and before delivering the answer.

- 5eb46b2: User-facing: Helper text across the desktop app is now one short, plain sentence. Extra detail, such as what happens when you replace or end a Plan, sits behind an ⓘ button you can hover, click, or reach with the keyboard.

  User-facing: The Telegram color palette in Settings is now called Sky Blue. Its colors and your choice stay the same.

  Rewrites 86 desktop strings and adds 8 ⓘ strings in all 17 catalogs, and moves to `@enduragent/ui` 0.4.0, whose `InfoTooltip` replaces the onboarding-only `InfoTip`. `pnpm check:ui-copy` now runs in `pnpm check` and fails a desktop string with more than two sentences, more than 160 characters, a sentence over 18 words, or an engineering word such as "Change Set". The rules are in `guides/ui-copy-standard.md`.

- 7a187e0: User-facing: When a workout change cannot be checked or is blocked, the coach now shows it once with a Cancel button, instead of repeating the error after every message and refusing new workout changes until a restart.
  User-facing: If the coach fails while revising a workout proposal you already had, your earlier proposal stays as it was, and a new set of workouts no longer lists changes from an earlier set that was dropped.
  User-facing: Sending /start in Telegram now clears old workout proposals and confirmation buttons, so tapping a button from the old conversation does nothing.
  User-facing: In the terminal, answering the coach with "yes" or "no" no longer approves or cancels calendar changes. Type approve, retry or cancel instead.
  User-facing: If a workout delete went through but its reply was lost, the coach now sees after a restart that the workout is gone and lets you carry on. A restart right after the last workout was saved no longer offers an empty retry.

  Fixes WCS-1, WCS-2, WCS-3, WCS-4, WCS-5, WCS-6 and WCS-8 from `verify-workout-change-sets`, whose ten rules now all hold as permanent guards. Blocked and uncertain records get a delivery handle and a cancel-only `dismiss` control. Staged revisions keep the prior active proposal and `rollback()` restores it on abandon or restart. A fresh set retains receipts only from an active proposal. Recovery completes a `preflighting` record with nothing pending, records an absent delete as `observed-desired-state`, and preflight drift during a retry stays `retry-ready`. Telegram `/start` calls `WorkoutChangeSets.discard()` and the new `ConfirmationGate.clear()` after a successful reset. Terminal approval drops bare y/yes/n/no and clears a stale control.

- Updated dependencies [5f34b2b]
- Updated dependencies [697d52b]
- Updated dependencies [11e4f88]
- Updated dependencies [d0bda49]
- Updated dependencies [b7f362c]
- Updated dependencies [196cd9e]
  - @enduragent/coach-contract@0.4.3

## 0.5.3

### Patch Changes

- e1752b6: User-facing: Enduragent on your computer now sends anonymous usage data, like which pages you open, and tells you so once in setup or above Chat. It never sends your messages, Plan, rides or keys, and you can turn it off any time in Settings › Privacy.

  Wires ADR-0091 usage events into the desktop app. Main owns the notice state, records `app_opened`, validates every renderer event against an allowlist and the catalog schemas, and passes the resolved endpoint to the coach process, which records `coach_reply_finished` per turn as `desktop` or `telegram-desktop`. The renderer records page, connection, conversation, Plan and Activity review events, plus `telegram_bot_connected` when Settings › Telegram saves a bot token, `telegram_paired` when a pending pairing code turns into a paired user (once per code) and `telegram_disconnected` when Remove deletes the bot (the on/off switch is not a disconnect), shows the setup line, the one-time notice card with an 8-second Undo, and the new Settings › Privacy section with a switch that locks off under `ENDURAGENT_TELEMETRY=0`, `DO_NOT_TRACK=1` or CI. Nothing is sent before the notice is answered or closed, and held events are dropped when sharing turns off. With `ENDURAGENT_NO_USAGE_PING=1` the off lines say the daily check-in is off too instead of claiming one. Unofficial builds, tests and dev runs send nothing unless a loopback fixture endpoint is set. Settings › Privacy's What we send list names the Telegram counts (connecting, pairing or removing a bot, and which bot commands are used, never what follows them), matching the privacy guide.

- a33dc8f: User-facing: While Plan creation holds Chat, Retry on a message that didn't go through is now shown as unavailable, with a line that says what to do: finish the Plan questions or choose Later, or finish checking your Plan answer. Before, Retry looked ready but did nothing.

  The chat surface gains `retryWaitsForPlan` (`"question" | "correction" | null`), computed in the chat view adapter from the same Plan creation lock that disables the composer, in the same order as the composer placeholder. The Retry button in the notice and the Retry icon on the failed message are disabled while it holds, and each shows `chat.notice.retryAfterPlanQuestions` or `chat.notice.retryAfterPlanCorrection`. The controller's refusal is unchanged.

- 7e25b6a: User-facing: Cycling Coach in the terminal and the Telegram bot now send anonymous usage counts, such as app opened or message sent, never your messages, Plan or rides. The bot also counts when a Telegram user is paired and which command an allowed user sends (`/status`, `/workout`, `/plan`, `/review`, `/sync`, `/feedback`, or "other" for any other command), never what follows the command. They say so when they start, and `ENDURAGENT_TELEMETRY=0` or `DO_NOT_TRACK=1` turns it off. The full list is in `guides/privacy.md`.

  Adds the ADR-0091 usage-event client. The event catalog and wire validation live in `@enduragent/coach-contract` and match the merged `events.enduragent.icu` Worker byte for byte (a vendored copy of the Worker runs in the contract test). `@enduragent/core` adds the env and CI gate, the hashed install ID, the sender (no retries, 5 s timeout, 429 pause), the desktop state file with an in-memory buffer until the notice is acknowledged, and the desktop-hosted bot recorder that follows that state. Only the bundled `cycling-coach` build (npm package and Docker image) posts to the official endpoint; source runs, tests and any process with `NODE_ENV=development|test` or `VITEST` send nothing unless a loopback fixture endpoint is set. Turning sharing off drops held, queued and in-flight events. The catalog also has the four Telegram events: `telegram_bot_connected` and `telegram_disconnected` (desktop surface only), `telegram_paired` (desktop and both bot surfaces) and `telegram_command_used` (both bot surfaces, with `command` limited to `TELEGRAM_COMMANDS`). Core counts commands inside the redelivery-dedupe middleware, after the access check, and the self-hosted bot sends `telegram_paired` when operator capture (in `setup` or at first start) or `add-sender` adds a Telegram user, showing the one-time usage notice first. The daily version check and the desktop heartbeat are unchanged and keep running when usage data is off. No desktop UI changes here; the desktop app does not send usage events yet.

- Updated dependencies [7e25b6a]
  - @enduragent/coach-contract@0.4.2

## 0.5.2

### Patch Changes

- d376ad6: User-facing: Before you sign in to intervals.icu, the app now says what it reads, what it writes, what it sends to the AI that powers your coach, and how to disconnect, with a link to the privacy policy.
  User-facing: The desktop app no longer syncs with a pasted intervals.icu API key. Sign in with intervals.icu once to keep syncing; your rides, Plans, reviews and notes stay on your computer.

  Desktop retires stored intervals.icu values that are not `intervals-oauth:` sign-ins: the credential vault keeps them stored with a new `retired` runtime state, never applies them to the Coach on launch, replay or retry, and refuses to activate one; the generic credential write IPC refuses a pasted key for the `intervals-icu` slot. Completing the browser sign-in replaces the stored value. The CLI and Telegram bot `config.yaml` and `INTERVALS_API_KEY` paths are unchanged.

  Every "Sign in" and "Sign in again" entry point (Settings row, sidebar sync chip, Activity review notice, FTP and Approve notices) now opens the Settings sign-in panel, which shows the disclosure above the Sign in button, instead of starting the browser sign-in directly. The sidebar chip and Activity review show a calm pasted-key notice in place of the sync failure.

  Every intervals.icu client built by `@enduragent/core` (sync, abortable reference reads and chat tools) now shares a per-credential Retry-After gate: after a 429, requests for that credential get a local 429 with the remaining wait until the Retry-After (seconds or HTTP date, 10 seconds when absent, at most one hour) passes. The CLI and Telegram bot use the same clients, so they wait out a Retry-After too.

## 0.5.1

### Patch Changes

- 18a737a: User-facing: Clicking a ride on the Calendar now opens that ride in Activity review. You can also reach it with Tab and open it with Enter.

  Calendar ride tiles (rides with no Plan, and extra rides next to a Plan) were plain `div`s with no handler. They are now buttons when Activity review lists the ride (the last 120 days), styled like the workout cards (`CARD` + `OPENS`). They have a new screen-reader label, `plan.calendar.activity.open`, in all 16 languages. Clicking one calls the new `activityReviewActions.openRide(activityId)`, which switches to Activity review and opens it on that ride (`controller.open(activityId)`), without first selecting and reading another ride.

- 3fde261: User-facing: Signing in to intervals.icu with the browser now lets the app change your FTP, so Set on FTP history and the first Approve of a Plan can set it. If you signed in before this version, the app says intervals.icu did not let it change your FTP and offers Sign in again, instead of saying intervals.icu did not answer or is not connected.

  The browser sign-in asked intervals.icu for `SETTINGS:READ`, so every `PUT /athlete/{id}/sport-settings/{id}` from One FTP and from the Plan's start FTP came back 403. `INTERVALS_OAUTH_SCOPE` in `@enduragent/core` now asks for `SETTINGS:WRITE` and is the only scope the desktop sends, acceptance sign-ins included. A contract test lists every non-GET intervals.icu call in the source with the scope it needs and fails when a new one appears or the scope does not grant it. The sport-settings port reports its credential kind; a 403 on the FTP write with a browser sign-in is the new `not-allowed` outcome on `ftp.confirm` and the new `not-allowed` start-FTP failure on Approve. An API key keeps `unavailable` and `signed-out`. The FTP history notice shows a Sign in again button and the Approve sheet shows Sign in again instead of Retry; both open Settings and start the same browser sign-in as the sidebar. The test fakes for intervals.icu sport settings now refuse a write the grant does not allow.

- be94a06: User-facing: Asking your coach in Chat for a training plan, in any words, now opens the same Plan questions as /plan instead of a plan written into the chat that was never saved.
  User-facing: "Start a Plan in Chat" on the Calendar now opens the first Plan question straight away.
  User-facing: "Apply to Plan" now sends the change to intervals.icu straight away and then says whether intervals.icu has it, gets it with a later week, does not have it yet, did not need to change, or is not connected.

  The coach hosted by the desktop app (desktop Chat, and the Telegram and CLI chats it serves) runs with a desktop sport: the legacy `plan_save`, `plan_load`, `build_plan_skeleton` and `get_sample_week` tools are left out, the soul and skills point plan requests at a new `start_plan_creation` tool, and that tool starts Plan creation through `plan_creation.start` and emits a `plan-creation-opened` turn event that the renderer answers by opening the Plan creation card. Outside desktop Chat the tool answers that Plans are made in the desktop app. The shared cycling coach used by the npm bot and CLI is unchanged.

  `plan_change.apply` (and Approve on a card over a kept intervals.icu edit) now kicks the calendar drain, waits up to 10 seconds for it, and returns an `intervals` state (`written`, `written-later-weeks`, `later-weeks`, `waiting`, `not-connected`, `unchanged`) that picks the notice. Workouts the athlete owns in intervals.icu are neutral, removed workouts count only when this change removed them, and a failed read after a committed apply reports `waiting`. The RPC boundary now types the apply result as `PlanChangeRpcOperations`. Protocol version 41.

- 0b75ad8: User-facing: After you end a Plan, the Calendar says how many workouts were removed from intervals.icu and how many you kept, and shows the kept ones on their days. The workout card's coach button now reads "Ask the coach to change your Plan" and starts a request about that weekday's rides.

  The End cleanup now stores its counts on its `plan_reconciliation_job` (migration 046: `removed_workouts`, `kept_workouts`). Each try adds the events it deleted, so a retry after a partial failure still reports the full number, and the verified try records how many copies it released as the athlete's own. A released copy now remembers the day, name and length intervals.icu held (`lastSeen`), and the Calendar read returns `endedPlan` (counts once the cleanup is verified, plus the kept workouts in range) while the latest closed Plan was ended and no Plan is active. The workout card's draft names the weekday ("Please change my Thursday rides:") so the request fits the Plan Change grammar's weekday changes; the grammar itself is unchanged.

- 8df328b: User-facing: Chat's Training context now says "1 cycling activity" instead of "1 cycling activities" when you rode once in the last 7 days.

  The English `chat.trainingContext.activities_one` used the plural noun. The 12 translated catalogs that have a `_one` form already used the singular, so only their `sourceHash` moves to the new English text.

- 2fe68e5: User-facing: On Activity review, the coach's verdict no longer counts its replies. Its meta line now says when it was written and what from, for example "Written Wed 7 Jan, 10:22 AM, from your ride file, your Plan and your note". Write again shows only next to a reason the verdict is out of date: your note is newer than it, it was written without your note, before the ride's laps or file arrived, or before you matched the ride to another workout or to Extra. Its label now says it uses your model once, and the reason next to it is darker amber, so it is easier to read in light mode. New verdicts are at most three sentences: a judgement against the Plan (or your recent weeks when the ride has no Plan), no repeat of numbers the table already shows unless they are compared, and one thing to do in the next one to two days.

  The meta line's trigger phrases ("when you first opened this ride", "when you asked again"), the `· N coach replies · kept` suffix and the `Write again · N replies` button on every kept verdict are gone (`activity.review.verdict.{meta,metaNoPlan,metaNoPlanOn,before.*,from.*,written.*,replies_*,writeAgain_*,lapsArrived,fileArrived}` removed; `writtenOn`, `source.*`, `reason.*` and `writeAgain` added in all 17 catalogs). The out-of-date line picks one reason, the note first, then the verdict's marker. Its text uses a new renderer theme colour, `text-warn-ink` (`color-mix(in srgb, var(--warn) 75%, var(--ink))`, in `src/theme/application.css` until `@enduragent/ui` ships `--warn-ink`): 5.51:1 on the card in light (`--warn` alone is 3.78:1, under WCAG AA for 12 px text) and 8.73:1 in dark. The verdict prompt (`coachTextPrompt` in `@enduragent/engine`) asks for at most three sentences, a judgement first, no restated table numbers and a closing instruction for the next one to two days. For a ride with no Plan or outside the Plan, the verdict facts now carry `recentWeeks`: the four weeks before the ride, each with its rides, total duration and total load.

- Updated dependencies [9d9f7b3]
- Updated dependencies [3fde261]
- Updated dependencies [be94a06]
- Updated dependencies [0b75ad8]
  - @enduragent/coach-contract@0.4.1

## 0.5.0

### Minor Changes

- 60958eb: User-facing: Chat no longer shows cards for requests that went to the old Plan page, and a request that never got there now shows its card with a note to ask in Chat. When Chat cannot check for an unfinished Plan Creation, its notice now says so and asks you to reconnect and try again.

  Chat stops using the old Plan request flow. A past transcript keeps every message, and the Plan request card no longer renders. An old handoff card whose request reached the old Plan page stays hidden, as before. Every old handoff card stays hidden until Chat has read which requests were delivered. After one good read, a failed refresh keeps the last good ids. A handoff whose request never got there shows its card, with the old Plan page line and no button. Boot no longer calls `resumePlanningRequests`, and Chat no longer calls `retryPlanningRequest`, `createPlanningRequest` or `createWorkoutPlanningRequest`. `listPlanningRequests` stays as the Plan creation card's read; Chat keeps only the ids of the messages its delivered requests came from. The FTP question refresh after a sync and the return from the Plan page reread the card through it. When that read fails, the notice now reads "We couldn’t check for an unfinished Plan Creation. Reconnect and try again.", and its Try again is off while a read runs. Activate's confirm waits for a readable `plan.list` in place of `getPlanState`. The dialog's active Plan and the Plan it replaces still come from the Plan library, as before. The engine drops the unused Plan handoff tool and its `plan-handoff` turn event. Every catalog drops `chat.notice.planningRequestFailure` and 28 keys no source uses any more, and renames `chat.notice.planningRequestLoadFailure` to `chat.notice.planCreationLoadFailure`.

- 1a721ff: User-facing: When the coach proposes a new FTP from intervals.icu's estimate, the reason now also says how your newest threshold ride in the last 14 days went, for example "Threshold 4×8 on Wed 19 Aug held 274 to 279 W with heart rate level."

  The drift basis of the `ftp` read gains `ride`: the newest ride in the 14 days up to today that is confirmed to a Plan workout, lined up by lap, has power over time and a known ride FTP, is not an FTP test (an all-out step, the `ftp-test` zone or kind, or an FTP test name), and has at least one work step whose lowest target is 88% of FTP or more. Its work steps whose length is as planned give the watts, one value when they averaged the same; "below" when any of them is below its target power; and "with heart rate level" when there are two or more and the last one's average heart rate is at most 5 bpm above the first one's. A ride whose laps are not stored yet, or whose as-planned work steps have no power, is passed over for the next one. If the newest such ride has no work step as planned, there is no sentence. The read never asks for a ride file. The confirming read leaves `ride` null. The sentence is evidence only: the proposal machine does not change.

- 96031cc: User-facing: When a Plan Change in Chat would change a workout you edited in intervals.icu and kept, the card now says "Replaces your intervals.icu edit" and what you did, and you can approve it all or approve the rest and keep your own version. A Plan Change shown before you kept an edit now updates itself and says so, instead of being discarded.

  `plan.list` marks each row of a pending coach Plan Change whose workout's intervals.icu copy is athlete-owned or deleted by the athlete (`keptEdit`: the copy's basis hash, what the athlete did, the intervals.icu `updated` stamp, and whether a Keep updated the change). A new `plan.calendar` action, `approve-change`, re-previews the change with the athlete's choice recorded as an `intervals-edits` premise: `replace-edits` applies it as shown, and `keep-edits` puts the kept rows back to the Plan's version and applies the rest. It returns `change-updated` when the shown rows no longer match. `plan_change.apply` refuses a coach change over a kept edit with `stale-version` unless that premise names the row with its current basis, and writes nothing to the copy. After the apply succeeds, `approve-change` hands each replaced copy back to the Plan, so the drain sends the coach's version or creates a deleted one again. It skips a copy that changed since the Approve read it. When the apply fails, the edit stays kept. Keeping an edit while a limit or event change is pending re-proposes that change with the request text and a `kept-edit-update` premise, and the change it replaces is left out of `plan.list`. The Chat card shows the mark on the row, one line per marked row under the list, and "Approve {n} changes", "Approve, keep my {day}" (or "{n} edits") and Cancel. Calendar operations now take the Plan Change operations object instead of a lone `applyChange`.

- 5b012df: User-facing: When your old Plan's workouts can't come off intervals.icu, the Calendar says so in a banner with how many are still there, the time and the reason, and nothing from your new Plan is sent until they are gone. This now also covers a Plan you ended, and Retry or Open intervals.icu lets you clear them.

  The banner takes the place of the old Plan library's Retry calendar. It shows after the first failed background try (`CLEANUP_BANNER_AFTER_FAILURES`), or after Not now in the Approve sheet's Removing failed state, and stays until the old Plan's cleanup is done. While the app is open, the calendar drain tries a failed cleanup again 15 minutes after each failed background try, five tries in all; a Retry or Approve is one extra try that doesn't use one of them up, and moves the next one to 15 minutes after it only when that try was already due. The same timer tries a failed send of the active Plan's weeks again 15 minutes after each failure while it is under its five-failure budget, whether a Change or a week that fell due by itself sent it, and never waits less than a second. The budget only stops the timer: a sync, an Approve or another change from the athlete still tries the send. A workout already gone from intervals.icu when the cleanup deletes it counts as removed. A Plan library read no longer kicks the drain. The open Calendar re-reads every 15 seconds while the banner shows, so a background try that fails moves its time on and one that works removes it. Retry calls `plan.calendar` `send-again`, follows the cleanup with the Approve sheet's status lines, and sends the new Plan's due weeks. The Calendar read gains `oldPlanCleanup`, with whether the old Plan was replaced or ended, also when no Plan is active. A failed cleanup records how many workouts it could not remove, whether intervals.icu refused the change or did not answer (none when the error was the app's own), and when its last background try failed, in three new `plan_reconciliation_job` columns (migration 043). English only so far.

- ab71bf1: User-facing: A ride confirmed as a race now gets its own page in Activity review: it names the race's role, shows your average power for each hour of the race, and reminds you to add your place and official time to your note. After your Plan's goal race, Next says the Plan has ended and offers to plan your next goal with the coach. The race card on Activity review and the workout sheet say "Race day", and a week's planned time no longer counts a race's placeholder length.

  A `ride-plan-detail` read of `kind: "race"` replaces the whole-ride table with an hourly power chart built from `power`: bars as % of the ride's FTP, or watts with no FTP, 20-minute bars under 2 hours, every bar in the brand colour, no chart with no power, an `aria-label` listing each part's value and an sr-only table. `PlanCalendarRideWorkout` gains an optional `race` role for event Plan Workouts, so the ride's match, its other workouts and the week's workouts carry it; the Activity review header shows it as an eyebrow ("Race · your Plan’s goal", "Race · Important", "Race · Training"), and the race-day match card reads "Plan Workout · {day} · Event" and "Race day". When the `rides` read's `nextWorkout` is null, the normal Next card gives way to the race Next: it shows on the newest ride when that ride is confirmed to the goal event, reading "The Plan ended today." on race day and "The Plan ended on {date}." later, and its "Plan the next goal" button adds "I finished {event}. Help me pick my next goal." to the Chat draft without sending. A Supporting Event's race page has the normal Next. `nextWorkout` carries the race role too, so in race week the normal Next names the race by its day and name, without its placeholder length. The Workout sheet shows "Race day" for an event, the "Other day" picker lists an event by day and name only, and a Training Week's planned total leaves out each race's placeholder length (at most 60 minutes for the goal and 45 for a Supporting Event), in the Calendar row's total, the Approve sheet's week totals and the "Week N is ready" banner alike. The Approve sheet's workout rows, the Replace blocks, the move dialog, the Change sheet, Plan details' lists and Chat's training context still show the placeholder until races go to intervals.icu as race events.

- f39b75b: User-facing: A ride confirmed as your race now reads "Race" in Activity review and on the race day's Calendar card, which names the race instead of a one-hour length, and a race ridden on another day still reads "Moved to" that day. Plan details shows your race on its own date, and the Season strip shows it in its week, or the day the Plan ends when it has no race or ends before the race.

  The coach reads each Plan's race identity from the current `plan_revision` Draft: the goal Event's date comes from the Draft's `goal`, and each `kind: "event"` Plan Workout gets a role, `goal` with no `supportingEventId`, else the Supporting Event's `Important` or `Training` role (`training` when the id is not in the Draft). `workoutOutcome` takes an `event` flag and returns `race` for a ride confirmed to an event on its day; a ride confirmed on another day stays `moved`, checked first as before. `race` counts as done. The Calendar outcome, the ride match's `outcome` and the verdict facts' `outcome` gain `race`; the ride match's `outcome` is `race` for any ride confirmed to an event, on its day or another. `PlanCalendarWorkout` gains an optional `race` role, and the Calendar plan's `targetDateKey` is now the goal Event's date from the Draft, or null for a fitness Plan. Plan details shows "Race" at that date wherever it falls; the Season strip shows "Race" only when a Training Week holds it, else "Ends" at the last week. `ride-plan-detail` returns a new `race` kind for a ride confirmed to an event: its role, the whole-ride comparison and `power`, built by the engine's pure `racePower` from the stream's time axis: average power per whole hour as % of the ride's FTP, a last part under 20 minutes joined to the bar before, 20-minute bars under 2 hours, watts with no FTP, and no bars with no power. The renderer shows a race ride's detail as before, as the whole-ride row, until the race page lands. English keys added: `activity.review.list.race`, `activity.review.match.confirmedEvent`, `activity.review.match.pairedEvent`, `plan.calendar.race.goal`, `plan.calendar.race.important`, `plan.calendar.race.training`, `plan.calendar.outcome.race`, `plan.calendar.outcome.raceLength`, `plan.calendar.season.ends` and `plan.calendar.details.endsLabel`.

- 5b012df: User-facing: The sidebar no longer has the old Plan and Training pages, so the Plan library, an ended Plan's details and the Training charts are gone. Your Plan lives in the Calendar, where Plan details in the top bar holds End Plan, and your rides live in Activity review.

  The renderer deletes the old Plan page, the Plan library, closed Plans' final details, the Training page with its charts and ride analysis, the Plan attention badge and the relaunch onto the Plan page. The Plan card, workout summary, Plan date hook, workout export control and Plan Change calls move to their users. The Plan library refresh that ran when the Plan page opened now runs when Chat or the Calendar opens, and the typed Plan Change editor, whose only way in was the library, is gone. Preload and main drop `getPlanState`, `executePlanTransition`, `onPlanProgress` and the Race Course picker. Every catalog drops 865 keys that only the old pages and that editor used.

- 73dff86: User-facing: Activity review now says what comes next under your newest ride: your next Plan workout, with a button that opens it on the Calendar, a reminder to check the FTP your test proposes, or, with no Plan, a button that starts a message asking the coach for one.

  The `rides` read gains `nextWorkout`: the active Plan's first workout from today on with no ride confirmed or waiting for "Is this it?", leaving out workouts removed or kept as the athlete's own in intervals.icu. It is read from the local store, with no intervals.icu call. The Next card shows only on the newest ride, never while its match is pending, and only once the FTP read has answered. It names the workout by weekday up to six days ahead and by date from seven, and its button calls the Calendar's `openWorkout`. While a planned FTP test's proposal waits, it asks the athlete to check that proposal and opens the FTP sheet. A ride with no Plan gets "No Plan yet, so nothing is scheduled." and a Chat draft that sends nothing and keeps any existing draft. With a Plan but no workout left, there is no card, except on the Plan's goal race, which gets the race page's Next.

- 65f9ad9: User-facing: Activity review now compares a ride confirmed to a Plan workout with its planned steps, step by step, with a chart of your power against the planned steps, and adds weighted average power and a link to the ride in intervals.icu to the ride's facts.

  The ride detail reads `ride-plan-detail` with `open: true` when a ride is shown and after its match changes, then polls with `open: false` every 1.5 s only while the answer is `reading`, and stops when another ride is shown, the page closes, or 20 polls in a row have failed. A sync or an FTP change reads the shown ride again with `open: false`. The table follows the lead's G12 board: rows by step, merged reps and recoveries, "As planned", "{x} short/long", "{n} W below/above" and "Not done". A ride whose laps don't line up, or can't be read yet, compares the whole ride with a line that says why; a ride with no file shows only its facts, at once and without asking for a file when intervals.icu says the ride was typed in. An unknown ride FTP shows targets in % with no chart, a ride with heart rate but no power shows only its time in heart-rate zones, and a ride with no power and no heart-rate zone times, an FTP test with no power, or a ride with average power but no power over time, compares only the whole ride's length, with a line that says why. Every chart drawn by time from the start has one title and one caption. The FTP line says "Targets use" only while watts targets are on screen. Merged reps list each rep's power up to 6 reps and wrap between the values, and from 7 reps show the lowest to highest power. A difference wraps only between its length and its power, with its dot kept on the first line, and a row label never breaks at its dash or at the space before its number. Row labels, Planned and Done hyphenate long words in the app's language, so on macOS the table fits its card at a 960 px window and wider in English, German, Finnish and Polish. The title column takes a quarter of the table, which keeps the English title on one line at the default window width, and a table too wide for its card scrolls sideways inside it. The `rides` read gains `weightedPowerW`, from the session's `icu_weighted_avg_watts`, and `intervalsActivityId`, the intervals.icu activity the comparison reads. The ride file worker now runs one parse at a time with a 16 MiB young generation, its 10 s limit lets an answer already posted win, and the macOS and Windows package checks require `ride-file-worker.js`.

  `lapsReadAtMs` is `null` for a ride typed into intervals.icu, which has no file; every other `no-laps` or `no-file` read still sets it.

- ca31247: User-facing: Activity review now shows how long a ride with no Plan spent in each power zone, as a bar with each zone's minutes, and says which FTP the zones use.

  The `rides` read gains `powerZoneSeconds`, the session's `icu_zone_times` in zone order from Z1, without intervals.icu's sweet spot bin, which overlaps Zones 3 and 4. A ride outside any Plan with some time in its power zones shows "Time in power zones" between the coach's verdict and the FTP line: Zone 1, Zone 2, Zone 3, and every zone from 4 up as "Zone 4 and above", in the brand, warn and danger colour tokens. Percentages and minutes use largest-remainder rounding, so the percentages add up to 100 and the minutes to the zones' total, rounded to the minute. When the ride's FTP is known and not an indoor one, the FTP line then reads "Zones use FTP …" in place of "FTP …".

- 8f35038: User-facing: The coach's verdict on a ride now reads its planned steps against what you did, your FTP and your note for the coach on that workout, and waits for a recorded ride's file, asking intervals.icu for it when you open the ride or press Check now. If the file still hasn't arrived 3 days after the ride, the coach writes from the ride's summary, and a verdict written before the ride's file or laps arrived says so.

  The verdict's facts gain `ride.recorded`, `matched.comparison` (the ride's FTP, the whole ride, and either the laps against their planned steps with the app's own length and power judgements, the planned steps when only the whole ride is compared and why, or the share of time in the workout's heart-rate zones) and `matched.noteBeforeRide`, the confirmed Plan Workout's note, read on every write. The ride's own note is `noteAfterRide` and still joins only on Write again. The steps and laps are left out past 300 steps. The prompt keeps the rule against invented numbers, the 2 to 4 sentence reply and the output caps, and lets the coach say what the ride means for the next workout without naming a day, a date or a workout.

  A ride with an intervals.icu record that wasn't typed in, and with no stored streams, answers `blocked: "waiting-for-file"` and Activity review shows "Waiting for this ride's file" in place of the comparison. A sync stores streams only through the reference capture, which skips gravel, mountain-bike and e-bike rides and rides outside the 12 newest of the last 21 days, and through the bulk FIT lane, which runs only on a sync the app starts. So the new `check-file` action asks intervals.icu for that one ride's streams (`/api/v1/activity/{id}/streams.json` with the capture's stream types) through `RideFilePort.streams`. The port closes a non-2xx answer without reading it and stops reading past the sync's 64 MiB JSON limit. Every 200 answer that parses is archived at the ride's start, empty ones included. One with time data is also landed as `streams:{id}`, exactly as the capture lands it, and is never written over. Activity review runs the check when it shows a waiting ride, on Check now (which also runs a sync), and again whenever a later sync has run. While the card shows, the page reads the ride again from the app every minute, with no request to intervals.icu, so the card gives way once a sync or a check lands the streams. "Last checked" is the later of the ride's last answered check and the last reference capture.

  Migration 044 adds `ride_stream_check` (when the review first waited, and when intervals.icu last answered a check). When a check answered at least 3 days after the ride started finds no time data, the ride is `summary-only`: the card goes, the comparison shows the "average power but not its power over time" line, and the verdict is written from its summary with `recorded: "file"`. A failed check, including missing credentials, isn't an answer, so the ride keeps waiting. A verdict kept from the summary while the ride's data is now `file` or `laps` has the marker `file-arrived` and the line "Written before this ride's file arrived. Write again to use it."; this also covers a typed-in ride that a device record with streams joins later, whose Write again is no longer hidden. A verdict written after the athlete opened the ride while it waited reads "once its file arrived". When the wait was given up, it reads "when you opened this ride again" if the ride first waited within its 3 days, and "when you first opened this ride" if it was first opened after them.

  The verdict stores what it read (`summary`, `file` or `laps`) and whether it read the workout note, also in migration 044. A verdict kept before 044 has no stored source. It counts as read from the file without laps when the ride has stream data, so it gets the laps line once the laps line up, and from the summary otherwise. Once the steps line up by lap and the kept verdict didn't read them, its marker is `laps-arrived` and the page says "Written before this ride's laps arrived. Write again to use them." The meta line names "your note before the ride", "your note after the ride" or "both your notes"; 4b's "your note" is now "your note after the ride". The athlete's own imported file counts before a typed-in intervals.icu record of the same ride.

  The first write waits up to 30 s while that ride's laps are being read, so the verdict usually reads them. That write is held in memory and saved, with its reply counted, only when the model is called, so a quit during the wait leaves the verdict unwritten and counts no reply. The wait's timer is cleared when the read fails. The coach-text machine and its TLA+ model gain the waiting, laps and file states and a given-up wait; `TheLapsArrive` needs a Plan Workout match; `KeptTextIsHonest` breaks for a summary verdict kept on a ride with a file before the wait was given up, and for a missing laps or file line.

### Patch Changes

- 02c24dc: User-facing: When a sync with intervals.icu fails, Activity review now says when it stopped answering, keeps your earlier rides and reviews on screen, and offers Retry. If your intervals.icu sign-in has expired, it also links to Settings so you can sign in again.

  The window's sync coordinator keeps the time of the last failed sync (an operation, partial or not-in-use failure) until a sync succeeds; an interrupted connection or a protocol fault leaves it as it was, and a quiet background sync never sets it. The sync view carries it as `failedAtMs`, and Activity review shows the panel above the ride list and the ride while it is set.

- d391582: User-facing: When the Claude Code check in Setup does not finish, Setup now says so under the AI row instead of unlocking with no message. Choose Check again to try once more.

  The check's rejection (main's 72 s deadline, or a failed IPC call) used to clear `busy` and nothing else. It now sets the new `claude-cli-check-failed` error, which the AI row shows. The new string is translated into every supported language.

- e9a83f0: User-facing: This update includes security fixes and behind-the-scenes updates across the desktop app and coach.

  Consolidate Dependabot npm security patches and routine dependency updates, including `i18next` v26 and transitive runtime security fixes.

- a7c8623: User-facing: If the coach stops answering while you delete a key in Settings, Enduragent now reconnects and checks the key by itself instead of sending you to the Setup screen; it asks you to reload only if the coach is back and still won't use the saved key.

  A key delete refused with `runtime-state-diverged` now leaves a retrying repair (`{ retrying, failedResends }`) instead of a repair that needs the athlete, for keys the vault can re-send (`DESKTOP_CREDENTIAL_SLOTS`). While it retries, credential changes and Remove all are blocked, Settings says "The credential was not deleted. Reconnecting to the coach…", and no Setup gate or Reload button shows. A background try first asks the coach for its runtime config and goes no further while that fails, so it does not read secure storage during an outage. Once the coach answers, the try re-reads the saved key states and the runtime config. Only when that read succeeds and the key is still `failed` does it ask main to re-send failed stored keys (`retryFailedCredentials`) and read again. Tries run right away, then after 1, 2, 4, 8 and 15 seconds (capped), and at once when the coach connection reopens. Every controller operation schedules the next try when it settles, so a retrying repair always has one pending. The repair clears when the key is no longer `failed`; after two re-sends in a row leave it `failed`, it becomes the existing "needs the athlete" state with the gate and Reload credential status. The retry keeps running after the athlete leaves Settings, a delete that diverges after Settings closed still starts it, and reopening Settings waits for a running delete. A diverged ChatGPT sign-out and storage-uncertain deletes keep today's manual reload. The credential list and reader moved to `settings/credential-entries.ts`, and the retry scheduler lives in `settings/credential-repair.ts`.

- Updated dependencies [60958eb]
- Updated dependencies [e9a83f0]
- Updated dependencies [d38521f]
- Updated dependencies [1a721ff]
- Updated dependencies [96031cc]
- Updated dependencies [5b012df]
- Updated dependencies [ab71bf1]
- Updated dependencies [f39b75b]
- Updated dependencies [73dff86]
- Updated dependencies [65f9ad9]
- Updated dependencies [ca31247]
- Updated dependencies [8f35038]
  - @enduragent/coach-contract@0.4.0

## 0.4.0

### Minor Changes

- 71a5e7d: User-facing: When you first open a ride in Activity review, the coach writes a short verdict on it with one reply on your own model; if that fails, the ride says so and spends nothing more until you press Write again. You can leave the coach a note on the ride that it reads when you write again, and Ask the coach, here and on a Calendar workout, now adds its question after whatever you have already typed in Chat.

  The `plan.calendar` RPC gains `read-review`, `write-verdict` (with an `expected` state and reply count, refusing with `review-changed` when they moved on) and `save-note`; `decide-ride` also starts the verdict when the athlete answers the match, and a verdict that cannot start never fails the saved match. The verdict moves only through the engine's `coachTextStep`, which now records whether a failure came from the model or from an interrupted write and writes again on open only after an interrupted one. It runs in the background on the athlete's chat model under the new `coach-text` caller, asks for low reasoning effort with a 600-token cap only where the provider honours it (OpenAI reasoning models, codex-agent; Anthropic keeps thinking off at 600) and otherwise keeps the provider's default effort with a 2,000-token cap, aborts before its lease runs out, never abandons a write whose job is still running, and is stored with the note, the failure's cause and the last kept verdict in the new `activity_review` table (migration 037). The engine exports the writer from `@enduragent/engine/coach-text-writer`. `createWorkoutCardController` drops `composerEmpty` and prefills through `requestComposerPrefill`, like Activity review's Ask.

- df8343a: User-facing: A new Activity review page, below Calendar, lists your rides by Training Week and shows each ride's facts. When the app asks "Is this the Plan Workout?", answer yes, no, or another day's workout, and the Calendar shows your answer.

  The `plan.calendar` RPC gains `rides`, which runs the match refresher over the active Plan's part of the range and lists cycling rides with a ride-centric Plan Workout match and the Plan's Training Weeks, and `decide-ride`, which confirms a suggestion, turns it down as Extra, or matches the ride to another nearby workout, and refuses with `match-changed` when the match differs from the `expected` one the page showed. The Plan Workout match repository now lets the athlete take back a confirmed heuristic match and confirm a pairing turned down earlier, and never stores a second confirmed match, or a new suggestion, for a workout or ride that already has a confirmed one; `observe` returns null when it stores nothing and leaves an unchanged suggestion as it was. Confirming a match deletes the other suggestions for that workout and that ride, and the new `withdraw` deletes a suggestion or an intervals.icu pairing the system derived, never the athlete's own answers, so both come back when the evidence returns. The match refresher stores no length for a zero-length ride, withdraws an intervals.icu pairing the ride no longer carries, and the Plan page projection prefers a confirmed match over a suggestion. Turning down or moving a ride's match records its current intervals.icu pairing as unpaired, so the pairing does not come back. Matching a ride again to a workout whose intervals.icu pairing the athlete turned down clears that unpaired row (`clearUnpaired`) and stores the athlete's own match.

- 09a5e23: User-facing: A new Plan now waits for your Approve before anything reaches intervals.icu. The Calendar shows this Training Week and next as one set to approve, and Settings can make each later week wait for its own Approve. You can also turn on starting Enduragent at login so later weeks go out on time.

  Activation writes "waiting for Approve" in the same transaction. While the first Approve waits, later weeks show the day they will go out. The renderer gains a Start at login bridge over two trusted IPC channels, reusing the tray's durable login-item path.

- 0bcd503: User-facing: When you edit, move or delete a Plan workout in intervals.icu, the Calendar now marks it and asks what you want. Keep makes the Plan follow your change; Put back restores the Plan's version on intervals.icu. Nothing is changed until you choose.

  The `plan.calendar` RPC gains change-detail, keep-change and put-back. Each reads the event back from intervals.icu before it acts, and a newer edit is shown first instead of being overwritten. Keep on an edit or move applies a Plan Change that keeps the physical workout id.

- 95d3c9a: User-facing: You can drag a workout to another day on the Calendar. The app asks first, offers to swap with a workout already on that day, and moves it on intervals.icu too. The card then reads "Moved by you".

  The `plan.calendar` RPC gains `move-workout`. It applies one Plan Change with a `move-by-you` intent, which keeps physical workout ids, and marks the intervals.icu copies as moving so the next run updates the same events. Calendar workouts gain `movable` and `movedByYou`.

- d984b4f: User-facing: A new Calendar page shows your Plan one Training Week per row, with each workout's result: done as planned, done differently, missed, or waiting for you to confirm a ride. Each week shows whether it is on intervals.icu yet, and rows start on your region's first day of the week. Without a Plan, it lists your Activities by date.

  The `plan.calendar` call gains a `read` action that returns a date range of the active Plan's workouts, outcomes, copy states and Training Week status, plus the athlete's Activities. The desktop passes the region's first day of the week to the renderer from `app.getLocaleCountryCode()`.

- 2efcf2b: User-facing: The Calendar has a Plan details panel with your Plan's dates, progress and history, and with Replace Plan and End Plan. Ending a Plan keeps today's workout and any workout you changed in intervals.icu, unless you choose to remove those too.

  The `plan.calendar` RPC gains `plan-details` (history from applied Plan Changes, plus what End would remove, keep for today, and leave as the athlete's own) and `save-end-choice`, which stores the athlete's ticks for the cleanup run before the existing `plan.close`.

- 7cba733: User-facing: Replacing your Plan no longer changes intervals.icu until you approve, so Not now leaves your old Plan there. The Approve sheet lists the old Plan's workouts that come off from tomorrow on, and the new Plan's first two Training Weeks go on only after those are gone.

  Replace activation records a cleanup hold (migration 036, `plan_cleanup_hold`) instead of a cleanup job. The new Plan's first `approve-weeks` releases it in the same transaction through the engine's `athlete-approves-replacement` step, and can carry the athlete's ticked changes as the old Plan's close choice. Ending or completing the waiting Plan releases its holds, and the drain releases any hold whose replacement no longer waits. The `plan.calendar` read gains `replacing`.

- 75e77dd: User-facing: Click a workout on the Calendar to open its card, where you can see whether it is on intervals.icu, move it to another day, ask the coach to change it, or export that day's workouts. A new Plan now starts on the first day of your week by default, or today when your event comes sooner, and you can still pick another day.

  Workout cards in the grid are buttons that open the card over the grid; a workout changed in intervals.icu still opens its change sheet. Only one Calendar sheet is open at a time. Move… opens the existing move dialog, which gains Earlier day and Later day buttons that step over days the workout cannot move to and keep focus at the ends. Ask the coach saves a draft naming the workout and day into an empty composer and opens Change in Chat; nothing is sent. Export reuses the workout archive export for that day.

  The start-timing question offers `first-day-of-week` (answered as `earliest` with the next first day of the computer's region week, computed in the renderer) and `earliest` ("Pick another day"), and gains an optional `latestAllowed`, the event date, which the coach enforces. A picked day is now the Plan's start; the draft builder moves it only by whole weeks, past weeks with no day to train or a picked day that has already passed, and the answer summary states that start. Stored `as-soon-as-possible` answers and stored questions keep their old meaning. The cycling creation builder version is now 2.

- 5d9edbc: User-facing: Open Calendar in Chat now opens the Calendar on this week, and the coach's Plan, week and workout cards appear for your Plan, with buttons that open Plan details, the Calendar or that workout. A workout card shows its steps in watts once your FTP is known.

  The header's "Open Active Plan" and the Training context panel's "Open Plan" become "Open Calendar". Plan reference cards no longer need a phase or a safety guardrail, so they render for Chat Plans: the Plan card drops its Phase row, the week card its phase line, and the week and workout cards use the Calendar's dates ("Mon 5 Jan"). The workout card shows the Calendar card's step rows, its purpose from the workout's why, and its Safety guardrail row only when one exists. The card contract keeps its "Open Plan" action; the renderer labels the button by focus ("Open Plan details", "Open Calendar", "Open workout") and routes it to Plan details, this week or a new `openWorkout(planWorkoutId, dateKey)` Calendar action. Each closes any workout sheet left open from an earlier visit and keeps a running change, move or End Plan. `openWorkout` waits for the Calendar's read, shows the workout's week and opens its sheet, or only shows the week when the sheet can't open. The planning read adds each workout's content and the FTP in watts for the card; `read_plan_reference` leaves both out, so the coach sees what it saw before. The desktop coach no longer has the `request_plan_handoff` tool, so Chat makes no new handoff cards. An old handoff card, of any kind, keeps its title under "Plan request" and says the request went to the old Plan page, with no button. The workout attachment loses "Review in Plan". The kept Chat notices name the Calendar, and the coach's Plan gates read "This Plan is managed in the Enduragent desktop app. Change it in Chat there." because the desktop's Telegram channel shares them.

- dbe61e3: User-facing: When the coach can't answer because your Claude Code, Codex or ChatGPT sign-in has ended, your AI provider account is out of credits, or your provider no longer offers the model you picked, Chat now says so under your message and tells you what to do next. Before, it showed only a red icon and Retry, or blamed an API key you don't have.

  Core classifies a provider error whose code or type is `model_not_found`, or Anthropic's `not_found_error` on the anthropic route, as the new `model_unavailable` failure (a bare 404, which a wrong base URL also returns, stays generic), and an OpenAI 429 whose error type or code is a billing limit (`insufficient_quota`, `credit_balance_exhausted`, spend or usage limits) as `payment_required`, so it is no longer retried as a rate limit. The route comes from the chat model's provider; a 429 from any other provider stays a rate limit. The engine chooses the athlete copy from the failure and the provider: a sign-in failure on Claude Code, Codex or ChatGPT gets the new `subscription-signed-out` kind with the existing "sign in again" message, a 402 from a key provider other than OpenRouter gets the new `provider-credits` kind, and a missing model gets the new `model-unavailable` kind. Chat shows these three, and OpenRouter's credits notice, as a red notice under the kept message. A rejected API key, rate limits and other failures keep the icon and Retry. Telegram and the terminal keep their existing replies. The three new error kinds change the turn-event wire, so the coach protocol moves from 38 to 39.

- 8fb56b4: User-facing: After a Plan ends, Activity review keeps its rides, and the rides you confirmed, under headings that name the Plan and the day it ended, and you can still answer them for 14 days. On an event day the day's longest ride is offered as the event, and the Calendar asks "Is this it?" without opening Activity review first.

  Each `PlanCalendarRide` now carries its own `plan` (`planId`, `name`, `status` of `active`, `closed` or `closed-read-only`, `lastDateKey` and `trainingWeek`), and the `rides` result drops its single `plan` and `PlanCalendarRideWeekSchema`. The coach resolves a ride's Plan in this order: the Plan that confirmed it, else the active Plan when its span holds the day, else the newest closed Plan that holds it, else the active Plan as before. A completed Plan's span ends on its last day; a stopped Plan's ends on the day it was stopped, and it offers no workout after that day unless a ride already confirmed it. The `rides`, `ride-plan-detail` and verdict reads and `decide-ride` all use that Plan, suggestions refresh only on the days each Plan owns, and a closed Plan turns read-only 15 days after its last day: no suggestion, no other-day list, and `decide-ride` refuses with `no-active-plan`. The Calendar `read` now first refreshes the active Plan's suggestions, still store-only, over the part of its range inside Activity review's window (119 days ago through today), in its own transaction; a failed refresh is rolled back and logged as `plan_calendar_suggestions_not_refreshed`, and the read goes on. The kernel's match guard spans Plans: no Plan suggests or confirms a ride another Plan confirmed, and a confirmation clears every Plan's other suggestions for that ride. Each refresh starts by deleting the Plan's suggestions for rides a different Plan confirmed (`dropHeldSuggestions`), and withdraws any Plan's intervals.icu pairing that intervals.icu moved or dropped for the rides it covers (`readPairings`). Migration 042 indexes `plan_workout_match(activity_id)` for those reads and the guard. `refreshPlanWorkoutMatches` suggests a `kind: "event"` Plan Workout for the longest same-day cycling ride whatever its length, before any other workout that day, withdrawing any other open suggestion for that ride; any other pick skips a ride that already carries another workout's suggestion, so a ride carries at most one. Activity review adds the English `activity.review.list.earlierPlanWeek` key, and groups rides by Plan week in first-seen order, so a ride the old Plan holds on the new Plan's first day joins its Plan's group.

- 001b496: User-facing: You can leave a short note for the coach on any workout in your Calendar, and the coach reads it in Chat and when it changes your Plan. The note stays on this computer and never goes to intervals.icu.

  Migration 039 adds `plan_workout_note` (one note of up to 500 characters per Plan Workout, deleted with its workout). `plan.calendar` gains `save-workout-note` and each Calendar workout gains `note` and `noteEditable`; saving starts no sync, no coach reply and no model call. End Plan and a released Replace delete the notes on the workouts they take off. The planning read gives the current week's workouts an `athleteNote` and lists later notes in `upcomingNotes` (20 nearest, with `upcomingNotesLeftOut`), and the Plan Change check receives the notes from today as `athleteNotes`.

- 2a0d62e: User-facing: An FTP you choose while building a Plan in Chat is set in intervals.icu when you approve your first two weeks, and no workout is sent before it is. If intervals.icu does not answer, nothing is sent and you can retry, send with targets by feel, or wait.

  FtpFacts now come from the store: the connection, the one FTP, whether a Ride settings record landed, and the latest wellness eFTP, rounded once. The first Approve rereads intervals.icu, writes the chosen FTP with the full Ride record when none is there, uses intervals.icu's FTP when one appeared (the same number included, with no write and no ftp_accepted row), uses the store's synced FTP when the reread fails, and returns ftp-not-set otherwise, leaving the delivery waiting. Before the write, plan_start_ftp records that this Plan is setting the FTP, and nothing is written if that record fails. A later reread that finds the chosen number counts it as set by this Plan, also at Retry or after a crash, and never for another Plan. The ftp_accepted row and the Plan's written outcome are recorded in one transaction right after the write, so both stay when the Approve is then refused or the Plan ends. Migration 040 widens ftp_accepted with plan-estimate and plan-typed bases and adds plan_start_ftp for the first Approve's attempt and outcome. A settings sync runs before the first weeks are sent only when intervals.icu's FTP is not in the store yet; after a write they go out at once. The Approve sheet gains a Your FTP block that stays through a Replace's removal, setting-ftp and ftp-failed states, and "Send with targets by feel" unless intervals.icu already has an FTP; the Calendar gains a first-Plan banner after Not now and the chosen FTP on workout cards until Approve.

- 60bd772: User-facing: When intervals.icu has no FTP, Chat now asks one last question before it builds your Plan: use intervals.icu's estimate, type your FTP, plan a 20-minute FTP test first, or build by feel for now.

  Plan creation gains an `ftp` answer key, an `ftp-question`, and steps up to 10 of 10. Whether the question is asked comes from one live input, FtpFacts: it is asked when intervals.icu is not connected or has no Ride FTP, and never after "No training for now". When intervals.icu has an FTP, the question offers that FTP and the test, and an earlier eFTP, typed or by-feel answer counts as intervals.icu's FTP without making the Draft stale. Workout content gains a `max` target, allowed only in the FTP test's main step, the `ftp-test` zone and kind, and the `set-ftp` reason. With a "test first" answer the Draft builder, now version 4, puts a 60-minute FTP test in the first slot that allows hard training, has 60 minutes under every limit, and comes before the last 7 days ahead of an Event. A Plan Change never shortens the test and counts it as hard training: when a Change takes 60 minutes of hard training from its day, the test moves to the first later day that fits, under the creation answers and every Change still applied, or is removed when none does. The test takes the place of the nearest hard session in its week, which becomes an Endurance ride, or is dropped when the week would otherwise go over its weekly hours. In a fixed Plan where no workout can trade days with the test, it replaces the target day's workout. A Change can now remove a ride the athlete didn't name, when the FTP test takes its place. When only the last 7 days before an Event could hold the test, the question's note and the Plan Change line say so. When no week has room within its weekly hours, or the only days left are in weeks that have already had their hard session, the Plan Change line says that. A no-hard restriction that ends the day before the Event counts as covering the whole Plan. A workout with an all-out step sends no steps to intervals.icu. The FTP itself is written by the first Approve (see ftp-at-approve).

- 1949824: User-facing: Enduragent now uses one FTP, the one in intervals.icu, shows each ride's FTP and FTP history on Activity review, and writes a coach's proposed FTP to intervals.icu only after you confirm. Chat's Change one thing no longer offers Correct FTP, past FTP changes stay in Plan history, and Plan details no longer shows old FTP guidance.
- 9f32ae9: User-facing: In Settings › Spending you can now choose what happens when today's spend reaches your daily cap. Warn keeps the coach answering as before; Stop makes the coach skip new messages until tomorrow or until you raise the cap, and a message you send in the app meanwhile waits and goes out then.

  The daily cap file moves to version 2 with a `mode` of `warn` or `enforce`; a version 1 file reads as `warn` with its amount unchanged, and a version 2 file round-trips instead of falling back to the $0.50 default. The coach engine adapter checks the cap before each of its six turn-running methods and, when the cap is enforced and reached, returns a `spend-cap-reached` refusal without calling the model. An unknown status never refuses. Protocol version 40 adds `capMode` to the spend summary, an optional `mode` to `setDailySpendCap`, and an optional `refusal` to chat, queue and decision results.

- 9ef4f21: User-facing: Every training workout in a new Chat Plan now has real steps, a zone, an estimated load and a line on why it is there, and its Calendar card shows them, with watts from your FTP in intervals.icu or as % of FTP until one is set.

  The creation builder moves to version 3 and stores typed `content` (steps as % of FTP, zone, load, why) on each non-event Draft workout. Plan Changes recompute it. Keeping an intervals.icu edit that changes a workout's length removes it, because the athlete's version is the truth. Undo restores it as it was, and Plans built before it keep no content until a change touches a workout. The `plan.calendar` read gains each workout's `content` and the current outdoor `ftp`, and the Draft card model gains `ftpWatts`. intervals.icu receives exactly what it did before; nothing new is sent.

### Patch Changes

- 3adc44c: User-facing: Asking the coach to change a workout from the Calendar now opens a clean Plan-change draft and brings your earlier Chat draft back once the change is sent or cancelled.
- a88cdea: User-facing: When ChatGPT stops accepting your sign-in, Setup now says the sign-in expired and offers Sign in with ChatGPT, which opens the browser so you can sign in again. Before, Setup kept showing ChatGPT as Connected and gave you no way to sign in again.

  When the coach's refresh of the ChatGPT token is rejected twice, it marks the stored profile in `auth-profiles.json` as rejected, compared against the profile it refreshed so a newer sign-in is never marked. A successful refresh or a new browser sign-in clears the mark. Main's ChatGPT status reports a marked profile as `{ state: "configured", runtimeReady: false, reason: "sign-in-expired" }`. The renderer keeps it as an expired credential that cannot be activated, so Sign in starts a fresh browser sign-in, and Settings refreshes the sign-in status when it opens. The coach's OAuth token reader moves out of `composition.ts` into `oauth-access-token.ts`.

- 7d6ed8b: User-facing: When your Intervals.icu sign-in is saved but the coach can't use it, Setup now says so and points you at the button on screen (Retry saved keys, or Sign in again), instead of asking you to reload a status that wasn't there.

  Main now reports a sign-in that was saved but could not be applied as `saved-not-active` instead of `uncertain` / `runtime-uncertain`, since the vault has already marked it `failed`. The renderer shows the new `setup.error.intervalsSavedNotActive` message (translated for every catalog) for a saved sign-in whose runtime state is `failed`, and keyboard focus lands on Retry saved keys after such a sign-in when that link is shown. While the row shows the "stopped accepting the sign-in" state, where Retry saved keys is hidden, the message keeps pointing at Sign in again instead. `setup.error.intervalsRuntimeUncertain` is removed.

- c5b2b5e: User-facing: If the language you pick on first launch can't be saved, the language screen now stays open with a message and a Retry button, instead of jumping to Setup in English.

  The shell keeps the language screen up after a failed first-launch save, and the screen shows the failure in the chosen language. Settings keeps its existing "Language preference unavailable" message.

- bba219f: User-facing: When starting a new conversation fails partway, Chat now finds out whether it started and says so, and New chat works again without restarting the app. If Chat still can't tell, a Check again button lets you look again.

  After a failed reset, Chat reads the session, the newest transcript page and the queue once, and compares them with what was showing before. Turns and coach questions that are gone mean the reset landed, so Chat finishes it, keeping anything typed or sent after the failure; ones that are still there mean it never started, so Chat returns to normal. When the page can't tell, Chat stays uncertain. The reset itself is never sent twice.

- a6e5783: User-facing: If you open Enduragent without a network connection, it now reconnects to Intervals.icu by itself once the network is back. Until then, Sync tells you Intervals.icu isn't connected instead of saying your training data is synced.

  When main re-applies the saved intervals.icu sign-in and the coach refuses it as `ownership-unavailable`, main retries the saved keys after 15 s, 1, 2, 5, 10 and 15 min, waits without spending an attempt while the Mac is offline, restarts the schedule when the Mac wakes, and stops on shutdown. In the window, a sync that the coach skips for a missing key while a sign-in is saved fails as `not-in-use` with its own message. While Sync is in that state the window re-reads the coach's runtime configuration every 30 s and on focus, and syncs once when the coach has the key. The touched sync files no longer swallow errors silently.

- 9912a8c: User-facing: When the model your coach uses leaves Enduragent's model list, Settings → Coach and Setup → API key → Advanced now name it as no longer listed instead of showing it as a model you typed, say that your coach keeps using it, and offer a one-press switch to its replacement when there is one. Nothing changes until you press Switch or pick another model.

  Main now answers the LLM configuration with the saved model classified as `listed`, `retired` (with `replacedBy`, or null when the model list offers no replacement) or `custom`, carried on `active` as `kind`. The classification reads the new `DROPPED_MODELS` table in `@enduragent/core`, which names the replacement for each model the list dropped but saved configurations keep, and offers a replacement only when the list the window received lists it. The preload checks the new keys exactly. Setup and Coach show the retired model as its own option, keep it selected, and re-send it unchanged when saved; the Switch button saves the replacement through the existing Coach and Setup save paths.

- 1ebd764: User-facing: If the app can't use your saved Intervals.icu sign-in, the Intervals.icu row in Setup now shows a warning and "Signed in, but not working yet" instead of a green "Connected".

  The Setup training row now checks that the saved Intervals.icu sign-in is active in the coach, the same way training-data readiness does. A sign-in that is saved but `failed` or `stored-inactive` gets a new `not-working` row state with an attention disc, a new `setup.training.subtitle.notWorking` subtitle (translated for every catalog) and the Disconnect action; the existing retry and error panel are unchanged.

- 1799249: User-facing: Settings now shows live download progress, transfer size, speed, and a preparing step while Enduragent downloads an app update.

  Surfaces throttled download progress (percentage, transferred and total megabytes, and transfer speed) and a dedicated macOS preparing phase from the desktop updater through preload and IPC into the Settings Application card, with localized strings across all 17 supported languages.

- c12d9f1: User-facing: If the connection drops while a sync is running, Enduragent now checks the sync again by itself once it reconnects, so the sidebar and your training data catch up without pressing Try again. The sidebar now says "Connection interrupted. Enduragent will check the sync again when it reconnects."

  The window's connection provider gains `onConnectionOpen`, which fires after a new connection replaces one that was lost or retired, never for the first one. The sync coordinator asks the coach again at once when it is left on an interrupted sync with nothing running. When those re-asks keep getting interrupted, each next one waits longer (5 s, 30 s, 2 min, then every 5 min) until the athlete or first sync starts one again. The training context reads the athlete state again when its last refresh failed and no read of its own is running. Both stop listening when disposed. Old code-quality findings in the touched files are cleared without changing behavior.

- Updated dependencies [71a5e7d]
- Updated dependencies [df8343a]
- Updated dependencies [0bcd503]
- Updated dependencies [95d3c9a]
- Updated dependencies [d984b4f]
- Updated dependencies [2efcf2b]
- Updated dependencies [7cba733]
- Updated dependencies [3436f66]
- Updated dependencies [75e77dd]
- Updated dependencies [5d9edbc]
- Updated dependencies [dbe61e3]
- Updated dependencies [8fb56b4]
- Updated dependencies [6b2d249]
- Updated dependencies [001b496]
- Updated dependencies [b1c59e1]
- Updated dependencies [2a0d62e]
- Updated dependencies [60bd772]
- Updated dependencies [1949824]
- Updated dependencies [5de1cb7]
- Updated dependencies [a94f8f2]
- Updated dependencies [38b4cbd]
- Updated dependencies [9f32ae9]
- Updated dependencies [9ef4f21]
  - @enduragent/coach-contract@0.3.0

## 0.3.0

### Minor Changes

- b0c88aa: User-facing: You can now connect OpenRouter by signing in through your browser instead of pasting a key. Pasting an OpenRouter key still works, and Setup tells you when your OpenRouter account still needs credits.

  Setup and Settings gain an OpenRouter lane next to ChatGPT subscription. Sign-in uses OpenRouter's PKCE flow with a loopback callback on 127.0.0.1, or a code copied by hand when the browser cannot hand back. The key goes into the existing `openrouter` vault slot through the same write as a pasted key, and only an operation id, a phase, a closed refusal or the credit status reaches the renderer. The credit status comes from `is_free_tier` on `GET /api/v1/key` and is never stored. Intervals.icu now shares the loopback sign-in module in core.

- 0eb83f7: User-facing: When your OpenRouter account runs out of credits, Chat now says so and offers an Add credits button that opens OpenRouter's credits page. Your message stays in Chat, so you can send it again once you have added credits.

  Core classifies an HTTP 402, or OpenRouter's mid-stream `{ code: 402 }` error part, as the new `payment_required` failure ahead of the message-text heuristics. The engine turns it into the new `openrouter-credits` error kind only when the chat model runs on OpenRouter; a 402 from any other provider, and Telegram and the terminal, keep the generic message. The turn is not retried. Chat shows the message under the kept athlete message with Retry, and Add credits calls the existing main-process `openOpenRouterPage("credits")` bridge, so the renderer never builds a URL. The kind lives only on the in-memory turn, so after a relaunch the failed message shows the usual Retry without the credits text.

### Patch Changes

- 78ecb9c: User-facing: When your rides come from imported ride files or are already saved on your computer, the Intervals.icu row in Setup now shows a green check and says your rides are saved, matching the "2 of 2 required ready" badge. Connect stays there if you want to sync new rides from Intervals.icu.

  The Setup training row now reads the same training-data readiness that the badge and Start coaching use. Without an Intervals.icu connection but with imported or kept rides, it shows a ready disc, a new `setup.training.subtitle.savedRides` subtitle (translated for every catalog), and keeps the Connect action.

- Updated dependencies [0eb83f7]
  - @enduragent/coach-contract@0.2.0

## 0.2.5

### Patch Changes

- 2fd6f2e: User-facing: Setup and Settings no longer ask for your injury status, so you can start coaching as soon as your AI and training data are connected.

  The `injury-status` Setup row, its intake draft and persistence in the onboarding controller, the `saveIntake` RPC, the `intake` field of `getSetupStatus`, the kernel intake repository, and the `setup.intake.*` and intake error catalog keys are removed. Setup now has two required items. `PROTOCOL_VERSION` moves from 36 to 37. The `intake_flags` table and any row an earlier version saved stay in the store untouched; nothing reads or writes them anymore, and no migration runs.

- Updated dependencies [2fd6f2e]
  - @enduragent/coach-contract@0.1.7

## 0.2.4

### Patch Changes

- 29e7393: User-facing: Disconnecting Intervals.icu now also removes Enduragent's access on Intervals.icu, and the app asks you to sign in again if Intervals.icu stops accepting your sign-in.

  Disconnect in Settings now revokes the signed-in token on intervals.icu (`disconnect-app`) through a scoped vault read, then deletes it locally even when the revoke fails, and the result line says which happened. A plain API key is only removed locally. Core tracks bearer credentials that intervals.icu rejects: a 401 marks the credential, a 403 is confirmed with one probe of the athlete endpoint, and any successful response clears it. The runtime config snapshot reports this as `intervals.credential_rejected`, and the renderer shows "Sign in again" on the Intervals.icu row and in the sidebar footer.

- 2f95252: User-facing: Connect intervals.icu by signing in with your browser instead of copying an API key.

  The intervals.icu row in onboarding and Settings now offers "Sign in with Intervals.icu". It opens the intervals.icu consent page, shows "Waiting for browser…" with "Cancel sign-in" and "Open the sign-in page again", then "Completing sign-in…" while the main process verifies the account against the training history on this Mac and stores the token in the encrypted vault, and finally "Connected as <name>". The clipboard paste channel is removed. API keys saved before this change keep working. Closing the setup surface cancels a sign-in that is still waiting for the browser.

- Updated dependencies [29e7393]
  - @enduragent/coach-contract@0.1.6

## 0.2.3

### Patch Changes

- 1cb7f32: User-facing: Norwegian, Swedish, and Chinese training messages now use plain words for fitness, fatigue, and form.

## 0.2.2

### Patch Changes

- Updated dependencies [922c4ad]
  - @enduragent/coach-contract@0.1.5

## 0.2.1

### Patch Changes

- a372f86: User-facing: Send /feedback plus a short note from Telegram or Desktop. It goes to the Enduragent authors, not to the coach.
- Updated dependencies [a372f86]
  - @enduragent/coach-contract@0.1.4

## 0.2.0

### Minor Changes

- a30364f: Add typed message catalogs, isolated phrasebooks, translation metadata, training-term glossaries, and catalog extraction and coverage checks.
- 9c07855: User-facing: Chat, including the plan cards, notices, and the composer, now appears in your chosen language.
- 1f41fe7: User-facing: Setup, Settings, the sidebar, and past conversations now appear in your chosen language.
- 602dd8c: User-facing: The Training and Plan pages now appear in your chosen language, with counts and dates written the way your language expects.
- 3e9e0e4: User-facing: On first launch the app asks for your language when your computer's language is not one it speaks, and Settings preferences now show in your chosen language.

### Patch Changes

- 5ecffcc: Route fixed Telegram, terminal, and coach messages through the shared English catalog and preserve message descriptors alongside existing wire text.

  User-facing: The Telegram bot, the terminal setup, and the coach's fixed replies now use your language, and the terminal setup asks for your language when your computer's language is not one it speaks.

- e62bd9b: Catalog desktop dialogs, file pickers, and tray copy, and render fixed coach messages in the selected language.

  User-facing: Desktop dialogs and fixed coach replies follow your language preference when translations are available. Your original conversation text stays saved.

- Updated dependencies [5ecffcc]
  - @enduragent/coach-contract@0.1.3

## 0.1.2

### Patch Changes

- Updated dependencies [39902fa]
- Updated dependencies [09c5ca3]
- Updated dependencies [b2ddccb]
- Updated dependencies [2d0128c]
- Updated dependencies [b38ae00]
- Updated dependencies [d6d960f]
- Updated dependencies [2d09c46]
- Updated dependencies [9ed12a5]
- Updated dependencies [ae1cbb1]
- Updated dependencies [918600a]
- Updated dependencies [9a9665f]
- Updated dependencies [c507634]
- Updated dependencies [e649a25]
- Updated dependencies [f6cacbb]
- Updated dependencies [b02a1e8]
- Updated dependencies [b87174d]
- Updated dependencies [3ad0c39]
- Updated dependencies [a52086c]
- Updated dependencies [6546ba5]
- Updated dependencies [2567965]
- Updated dependencies [a415177]
  - @enduragent/coach-contract@0.1.2
