# @enduragent/engine

## 0.4.6

### Patch Changes

- faf3554: User-facing: You can now pick Claude Sonnet 5.6, Claude Opus 5.6, Gemini Helium, MiniMax M4 and GLM-5.4 in Setup and Settings, and outdated models are gone from the lists.
  User-facing: New ChatGPT sign-ins now start on GPT-6 Luna. If you used GPT-5.6 Sol or GPT-5.6 Luna with ChatGPT, the app moves you to GPT-6 Luna, because ChatGPT no longer offers them.
  User-facing: The model lists no longer label a model as "recommended".

  Bundled model catalog seed revision 13, matching the published catalog revision 13. New defaults: Anthropic `claude-sonnet-5-6`, ChatGPT sign-in and Codex agent `gpt-6-luna`, MiniMax `MiniMax-M4`, Z.ai `glm-5.4`. Saved configs that name `gpt-5.6-sol` or `gpt-5.6-luna` on ChatGPT sign-in, or `gpt-5.6-sol` on the Codex agent, load with `gpt-6-luna`. Every other id the list dropped is still served by its provider, so a saved choice is kept and Settings offers its successor. The published `gpt-6.3-astra` entry needs a compatibility profile this app does not install, so it is not offered.

- Updated dependencies [faf3554]
  - @enduragent/i18n@0.5.10

## 0.4.5

### Patch Changes

- 9a40e82: Adds the coach-process side of Free Coach, the optional AI lane with free starter credits for Google sign-in, still with nothing wired into the screen. The coach process keeps one Free Coach state and its record, reads the balance from OpenRouter, sends the low and used-up credit events, and tells a credit failure, a refused key and a model failure apart on a Free Coach turn. Free Coach turns count toward the daily spend limit, a changed Free Coach model is applied after the failed turn, and the Telegram bot gets its own answers. The Free Coach key comes only from the encrypted credential store, never from the environment.
- a8279ef: Adds the base for Free Coach, an optional AI lane with free starter credits for Google sign-in, with nothing wired into the screen yet. The provider value `enduragent-free` is valid in every provider list, the saved chat queue and the usage events; the Free Coach record, view, chat action and change have contracts; core has a client for the Credits service's catalog, grant and erase routes; the engine sends Free Coach turns to OpenRouter with zero data retention, no data collection, the lowest price and a capped reply size; the usage catalog has the five Free Coach events; and the coach process lets the window send only the Free Coach focus event.
- 209d177: Finishes the English Free Coach copy before translation, still hidden in builds with no Google client ID. Removes the unused Google step line from the delete flow. The new Free Coach tips show only their text, with no bold title. Opening the Settings delete confirmation clears a leftover sign-in result. The no-credits result names the lane the AI row shows, such as API key. At 1 or 2 credits the Chat receipt says there are not enough free credits for a reply. The Telegram Free Coach answers take the product name from code and use typographic apostrophes. The 16 glossaries keep "Free Coach" as a fixed name, and the renderer reads it from one place.
- 74a5483: Translates the Free Coach strings and the three Free Coach Telegram answers into all 16 translated catalogs, still hidden in builds with no Google client ID. Removes the `free-coach` entry from `unshipped-flags.json`, so `check:catalogs` and the complete-catalog test cover these keys again.
- Updated dependencies [9a40e82]
- Updated dependencies [a8279ef]
- Updated dependencies [209d177]
- Updated dependencies [d312b93]
- Updated dependencies [2ccbe02]
- Updated dependencies [74a5483]
- Updated dependencies [cd039b4]
  - @enduragent/coach-contract@0.7.1
  - @enduragent/i18n@0.5.9

## 0.4.4

### Patch Changes

- Updated dependencies [6ffb71c]
  - @enduragent/coach-contract@0.7.0
  - @enduragent/i18n@0.5.8

## 0.4.3

### Patch Changes

- Updated dependencies [8379036]
  - @enduragent/kernel@0.3.7

## 0.4.2

### Patch Changes

- Updated dependencies [4366fc1]
  - @enduragent/kernel@0.3.6

## 0.4.1

### Patch Changes

- d86d67a: User-facing: Chat is rebuilt. Send messages at any time, even while the coach replies; they wait in view and go in order.
  User-facing: Workouts, Plan changes and questions now appear as cards in the conversation, and nothing changes until you press a button.
  User-facing: Search, jump to a date and the / menu are gone from Chat.

  Release 1 of spec 004 (desktop Chat simplification). Removes the old Chat window, its queue and answer-box requests, the switch between the two Chats, the short-lived full form of `plan.list`, and the old Chat's texts from every catalog.

- Updated dependencies [d86d67a]
- Updated dependencies [d86d67a]
  - @enduragent/coach-contract@0.6.0
  - @enduragent/kernel@0.3.5
  - @enduragent/i18n@0.5.7

## 0.4.0

### Minor Changes

- 855fb58: User-facing: When your AI key is rejected, has no credit, or can't use the chosen model, Coach says which and how to fix it, and keeps your message waiting.
  User-facing: The waiting message sends by itself once you switch AI or edit the key, also after you restart the app.

  ADR-0095 Slice 4. An auth, billing or model failure on a turn the model never accepted releases the queue claim and stores an `ai-failed` hold (error kind, provider, and a fingerprint of the AI access) on the chat queue file, instead of `retryRequired`. The hold clears when the access fingerprint changes, turns into `no-ai` when the AI is disconnected, and a billing hold is rechecked once when the athlete returns from adding credit. The classifier maps a provider's model 404, Anthropic's low-credit 400 and `insufficient_quota` to the right kind. `coach_reply_finished` gains `error_kind` on failed replies.

- 38f3380: User-facing: A message you send before choosing an AI now waits in Coach with a note, and sends by itself once you connect an AI.
  User-facing: While the coach writes, Coach now says "Coach is replying…".

  ADR-0095 Slice 3. The daemon chat queue gets a typed `no-ai` hold (queue file v3, reads v2), refuses to claim or call a model while no AI is saved, and clears the hold and sends once an AI is configured. `message_sent` moves from the renderer's enqueue tap to the daemon, fired once per queued message at its first accepted turn and recorded as `sentRecorded` so Retry and restart never count it twice. The Coach timeline shows the waiting message with a local ai-needed card (Boards 3, 3b, 3c), and the Setup card's Coach AI row points to it so there is one place to choose an AI.

### Patch Changes

- Updated dependencies [855fb58]
- Updated dependencies [3f2963d]
- Updated dependencies [19fa38b]
- Updated dependencies [c7919bc]
- Updated dependencies [38f3380]
  - @enduragent/coach-contract@0.5.0
  - @enduragent/i18n@0.5.6

## 0.3.6

### Patch Changes

- 4700374: User-facing: After you delete everything in Settings, the first message you send to the coach now shows up and gets an answer.

  Fixes TQ-6 and TQ-7 of `verify-desktop-chat-turn-queue`. The `history-erased` reducer forgets `queueRevision`, so the queue revision that restarts at 0 after Delete everything is accepted. `ConversationStore.getChatQueue()` is now a plain read, so the Delete history busy check never settles a running turn's queue claim; the engine reconciles through the new `reconcileChatQueue()` port instead.

- df8e98b: User-facing: After you stop a reply and press Retry, the new reply replaces the stopped one, so the answer no longer shows twice, even after a restart.

  The timeline keeps every attempt of a retried turn but marks a stopped attempt `retried` once a later attempt of the same turn is saved. Chat, the coach's context and the memory flush leave marked attempts out, and a retry's prompt no longer repeats the stopped attempt.

- 4be2831: User-facing: Messages that start with a slash, like /status, now reach your coach when it runs on your Claude subscription, which needs Claude Code 2.1.248 or later. The chat command menu no longer lists /review; review a ride from its Activity review or Ride debrief card.

  The Claude Code CLI ran a leading-slash message as its own command: /status got a canned "isn't available in this environment" reply and /review ran its code-review skill, which called Bash, Read, Glob and Grep in the coach workspace. `buildQueryOptions` now sets `verbatimPrompts` and `--disable-slash-commands`, and `CLAUDE_CLI_VERSION_FLOOR` moves from 2.1.220 to 2.1.248, the first CLI that honours `verbatimPrompts`. Telegram and the CLI keep their /review command.

- e92c0b9: User-facing: On Mac and Linux, new coach chats on your Claude subscription are saved in Enduragent's own folder, not in Claude Code's shared history.

  Fixes chat QA finding 30 (2026-12-08). Coach turns and the desktop readiness checks now launch the Claude Code CLI with `CLAUDE_CONFIG_DIR=<athlete home>/claude-cli`, created with mode 0700. Session transcripts, `.claude.json` and CLI caches stay inside the Enduragent home, and `--resume` keeps working there. Sign-in credentials and the OAuth refresh lock stay in the user's Claude folder by design. Transcripts written before this change stay where they were. `CLAUDE_SECURESTORAGE_CONFIG_DIR` points sign-in back at the user's Claude folder (`""` for the default `~/.claude`, or the configured `config_dir`), so the subscription login keeps working. Version 2.1.220, the supported minimum, already reads this variable. After the upgrade, a chat whose saved session lives in the old folder rebuilds once from its history. The private working folder under the OS cache stays where it is, because the athlete-data guard from #637 forbids it inside the Enduragent home. Windows keeps the user's Claude folder for now: newer CLI builds read a Windows Credential Manager switch from that folder's `.claude.json`, so a fresh folder could hide the sign-in. That needs a check on Windows first. The npm `setup` command's one-off readiness check also still uses the default Claude folder.

- 007fd39: User-facing: If deleting chat history fails partway, the app now finishes it before any new coach card appears, and a ride debrief or sync problem card held back during that time shows up afterwards instead of never. After a crash during background memory upkeep, the coach no longer saves the same notes twice.

  Fixes TL-1, TL-2 and TL-3 of `verify-desktop-coach-timeline` and G1, G2 and G5 of the ADR-0093 verification (2026-12-06):

  - TL-1: `lockPausingWriters` checks `unfinishedErasure` inside the session lock. While an erase is unfinished it keeps card writes and compaction paused and retries `runImport` with backoff (5 s doubling to 5 min); the next lock that finds nothing unfinished releases every kept pause. `stop()` refuses held writes.
  - TL-2: `cutBeforeSplitPairs` also moves an older-than cut-off back to the card of every `card-resolved` receipt it keeps.
  - TL-3: `memory_write` and `ledger_append` await a `beforeWrite` that advances the flush watermark to the cut before they write (at-most-once instead of at-least-once for that window).
  - G1: a ride verdict kept while its card was refused is posted when proactive cards start and on the next sync.
  - G2: card reads (`has`, `openCard`) wait behind the erase hold, so a sync failure mid-erase posts its card after the erase.
  - G5: Delete everything while the move has failed finishes the move afterwards, so cards start.

- 9087c8b: User-facing: With ChatGPT sign-in, a cut-off emoji in the coach's notes is now cleaned up before it reaches ChatGPT, as it already was in your messages.

  Fixes F4 from the ADR-0093 verification. `buildRequestBody` now runs `body.instructions` through `sanitizeSurrogates`, the same cleaning user, assistant and tool text already get. This covers the base system prompt and the system messages `withSystemMessagesInInstructions` folds into it.

- 984e2ee: Adds the headless base for OpenRouter's free models, with nothing wired into model selection or the screen yet. A model id of `openrouter/free` or ending in `:free` resolves to a zero-rate catalog profile with curated free fallbacks and free compaction, stays out of the model selector, and records a zero cost in the usage ledger. `decideOpenRouterFreeRoute` offers the free route to a never-paid OpenRouter account and returns to paid once credits exist. OpenRouter's data-policy 404 becomes the `free_data_policy` failure and the `openrouter-free-data-policy` turn error kind, is not retried, and carries `OPENROUTER_PRIVACY_SETTINGS_URL` in core's classifier. `pnpm eval:coach:free` runs the issue #394 RestOrTrain messages on free models only.
- 937796e: User-facing: Asking the coach to change your Plan now works from the Coach chat too, and you can make a single ride easy or shorter. Asking from a workout on the Calendar now names that ride's date.

  Fixes chat QA findings 17 and 20. A new `request_plan_change` coach tool emits `plan-change-requested` with the athlete's own words, and the renderer sends them to the Plan Change check after the reply. A new `easy-ride` Plan Change intent (date, optional minutes) eases the hard ride on that date and caps its length, as a standing limit.

- 42504b5: User-facing: The sync problem card now offers Sync now once intervals.icu accepts your sign-in again, and Sign in again whenever intervals.icu rejects it. Older coach replies moved from past chats no longer start with "Started a fresh session", and Telegram chats no longer use up the desktop coach's daily memory upkeep.

  Fixes F1 (b, c), F3 and X1 of the ADR-0093 verification (2026-12-06):

  - F1: the daemon's `getRuntimeConfig` reports `credential_checked` once intervals.icu answered the credential in use since the daemon started (a 2xx, a 401, or a 403 its probe confirmed). `syncProblemNeedsSignIn` shows Sign in again for a live rejection unless the key is missing (the vault's `re-prompt` latch no longer hides it), and trusts a live "not rejected" only when the daemon checked the sign-in, or a sign-in applied on this connection. A failed sync with no answer (offline, refused, timeout) no longer counts. A card with no last good sync keeps Sign in again, because no title fits that case yet. F1 (a), the coach's own line, is unchanged.
  - F3: usage ledger lines carry an optional `chatId`; the desktop maintenance budget counts only `chatId: "desktop"` lines.
  - X1: migrated turns drop the legacy fresh-session opener (`coach.history.reset` plus a blank line, in any catalog language) when the page is read. Stored rows and search text are unchanged.
  - The e2e fake daemon now reports `credential_rejected` while a test rejects the sign-in, as the real daemon does.

- Updated dependencies [4a90592]
- Updated dependencies [2f41c8c]
- Updated dependencies [df8e98b]
- Updated dependencies [2d41bb7]
- Updated dependencies [4be2831]
- Updated dependencies [823471e]
- Updated dependencies [aad7b39]
- Updated dependencies [984e2ee]
- Updated dependencies [937796e]
  - @enduragent/i18n@0.5.5
  - @enduragent/coach-contract@0.4.4
  - @enduragent/kernel@0.3.4

## 0.3.5

### Patch Changes

- da9ccd8: User-facing: The coach keeps up with long conversations without slowing your replies. Older parts of the chat are summarized in the background while you are away, so a long conversation never makes you wait, and the coach can still recall what you said weeks ago. Each reply also sees your last 14 days of training, with each ride's load, and your Plan's workouts for the next 7 days.

  ADR-0093 slice 4. A per-daemon background job compacts the desktop conversation into dated episodes (`coach_context_episode`), keeps the 6 newest turns word for word, flushes memory first and stores the flush watermark in SQLite. A new athlete message aborts the job, which runs again after the reply. After three failed summaries it writes a digest with no model call, and it makes at most 12 model calls a day, counted from the usage ledger so a restart does not reset the count. The training block lists the active Plan's workouts for the next 7 days, the same ones the Calendar shows, and each stored ride's load. Telegram and the terminal app keep their turn-time trim.

- 5f34b2b: User-facing: The coach now tells you on the Coach page when you missed yesterday's workout, with buttons to move, drop or swap it. On the first day of a new Training Week, a week review shows last week's workouts, time, load and form with a short note and next week's main workouts. If intervals.icu stops syncing or stops accepting your sign-in, a card says so and offers Sync now or Sign in again, and it turns into a one-line note once syncing works again.

  ADR-0093 slice 5b. After each sync the daemon posts the sync-problem card or its `synced-again` receipt, then the week review (written by the new week-review prompt, with a plain fallback) and the missed-workout card. Morning checks and missed-workout cards left unanswered collapse to one line once their day ends.

- 697d52b: User-facing: The coach now speaks first on the Coach page. After a ride syncs, a ride debrief shows its load, power and heart rate with a short note and a button to open the Activity review. On a day with a planned workout, a morning check shows your HRV, sleep, form and resting heart rate: Ride as planned answers it, and Make it easier puts a request in the message box for you to send. A change to one workout now shows as a short card with Approve and Not now, and each answered card shrinks to a one-line note.

  ADR-0093 slice 5a. The daemon posts `card` entries to the SQLite timeline (migration 049 records synced ride verdicts, at most three a day) and the new `answerCoachCard` call resolves them without a model turn. The renderer reads new entries after each sync, after each answer, on opening the Coach page and every 15 seconds while it is open.

- 11e4f88: User-facing: You can search your whole conversation with the coach. Press ⌘F (Ctrl+F on Windows) or the search button on the Coach page, type a few words, and move between matches with Enter or the arrows; each match is highlighted where it was said, however far back. The calendar button next to it jumps to any day you talked with your coach. The coach can now look up what you said earlier too.

  ADR-0093 slice 3. Migration 048 adds a contentless FTS5 index of the desktop timeline, filled in the same transaction as each entry and backfilled once; erased entries are never returned. New daemon calls `searchTimeline` and `listTimelineDays` reach the renderer through main and preload. The renderer can load a window around a match or a day and load newer pages below it. The engine gains a read-only `conversation_search` tool for the desktop chat; it answers "unavailable" in other chats.

- b7f362c: User-facing: Today's workout on the Calendar has Life happened: cut it to 45 minutes, skip it, or say you are tired or sick and keep the next days easy until you feel better. Each change goes to intervals.icu at once and has one-tap Undo, and Main Chat shows a one-line receipt for it.

  ADR-0094 slice 4. Tapping today's Active Plan workout opens the Life happened popover (Workout details opens the sheet the card opened before). A tap applies through the `plan.calendar` `life-happened` action; a workout edited in intervals.icu asks first and approves with replace-edits. Keep it easy and I feel better go through `plan_change.preview` and `plan_change.apply`. New usage events `life_happened_applied`, `life_happened_undone` and `keep_it_easy_decided` are listed in Settings › Privacy and in the privacy guide.

- 07365c8: User-facing: Leaving the terminal coach with /quit, /exit or Ctrl+D no longer makes its next start report a crash.
  User-facing: Lines you type or paste while the terminal coach is still answering now wait their turn and run in order, and nothing more runs after you quit.
  User-facing: If the first sync with intervals.icu fails when the coach starts, it now waits before trying again instead of retrying at once.
  User-facing: When two copies of the coach refresh your ChatGPT sign-in at the same moment, the second now uses the fresh sign-in instead of asking you to sign in again.
  User-facing: The coach no longer loses notes from a conversation that was reset or shortened, and quitting while it answers now gives it time to finish saving its notes.
  User-facing: An intervals.icu sign-in that intervals.icu just refused is no longer marked as working again by an older check, and after too many requests the coach waits the full time intervals.icu asks for.

  Fixes CLI-1 to CLI-7 from `verify-npm-cli-lifecycle`, whose nine rules now all hold as permanent guards. The CLI `close` handler calls `markCleanShutdown` after `closeRuntime` and the catalog shutdown, and `rl.on("line")` chains each line on `lineQueue`, dropping queued lines and prompts once readline closes. `Scheduler.start()` latches `started` and waits `intervalMs` when `.scheduler.json` is missing or already due. `refreshWithReauthConfirmation` adopts a disk token another process rotated. Recovery flushes RAM plus the archive tail after RAM's last message (`archiveMessagesAfter`), `flushNewMessages` marks only persisted history and advances past the user line after `appendTurn`, and `recoverIntent` finishes as flush-pending. `applyProbe` keeps a newer 401, 429 windows take `Math.max`, and `drainSessionLocks` loops until no new tail is chained.

- 196cd9e: User-facing: Your conversation with the coach now keeps going from day to day. It no longer starts over each morning, so the coach still has yesterday's talk. New chat and Settings › Reset conversation are gone, and the Chat page is now called Coach.

  ADR-0093 slice 1. The engine skips the stale-reset branch for chat id `desktop`; Telegram and the terminal app still reset daily. The daemon no longer lets the renderer call `resetSession` or `hasSession`. The renderer loses New chat, its dialog, Settings › Danger, the desktop `/start`, the session probe and every reset state. The desktop stops sending `conversation_started`; the Telegram bot the app runs still sends it, so the in-app privacy list now names it under the bot. Past chats stays and still lists conversations archived before this release.

- 849c477: User-facing: Asking the coach to add or change calendar workouts fails less often. A brief connection hiccup, a workout set prepared at the very end of a long reply, or a workout the coach could not build and explains honestly no longer ends in a generic "couldn't prepare" message, and the coach's automatic second try now really prepares the missing workout. Pressing Stop right after the coach saved something now shows as a stopped reply instead of an error.

  Fixes findings WP-1 to WP-5 from `verify-workout-preparation-turns`. A retryable LLM error taints the workout session only when preparation was attempted (`failAttempt()`). An aborted turn is rethrown before the tainted-by-writes branch. A pre-staging error goes through the declined-reply honesty check. A set staged with `finishReason: "tool-calls"` is accepted and committed. The correction prompt is sent as a `user` message so codex, claude-cli and codex-agent all receive it. Workout checks now use their own `cacheKey` (`<chat key>:workout-assessment`), so a claude-cli check no longer resumes or evicts the chat's pooled session. The TLC model now holds all eight rules as permanent guards.

- Updated dependencies [da9ccd8]
- Updated dependencies [5f34b2b]
- Updated dependencies [697d52b]
- Updated dependencies [11e4f88]
- Updated dependencies [d0bda49]
- Updated dependencies [b7f362c]
- Updated dependencies [196cd9e]
- Updated dependencies [b3ac851]
- Updated dependencies [aa79180]
- Updated dependencies [5eb46b2]
- Updated dependencies [7a187e0]
  - @enduragent/kernel@0.3.3
  - @enduragent/coach-contract@0.4.3
  - @enduragent/i18n@0.5.4

## 0.3.4

### Patch Changes

- 161fde5: User-facing: Fixes failures when creating training plans and preparing calendar workouts in the cycling coach, including Google Gemini model errors, false verification failures on training plans, and dropped retries or explanations when a workout change cannot be staged right away.

  Removes the recursive JSON schema loop from `prepare_workout_changes` while keeping runtime JSON validation for non-authored edit structures, raises the workout preparation assessment output budget to 2048 tokens with explicit rules separating training plans from calendar workout edits, allows bounded pre-staging retries and verified honest explanations on declined or incomplete submissions without relaxing post-staging safeguards, and aligns the intervals.icu skill and `prepare_workout_changes` tool description.

## 0.3.3

### Patch Changes

- Updated dependencies [e1752b6]
- Updated dependencies [129aee6]
- Updated dependencies [a33dc8f]
- Updated dependencies [7e25b6a]
  - @enduragent/i18n@0.5.3
  - @enduragent/kernel@0.3.2
  - @enduragent/coach-contract@0.4.2

## 0.3.2

### Patch Changes

- 7932c09: User-facing: If your AI model was failing when you started a new conversation, the coach now still saves what you told it to its memory once the model works again, even after a restart or a change of AI model.

  When the memory save before an explicit reset fails, `resetSession` now passes `{ flushPending: true }` to `resetConversation`, which writes the same `.flush-pending.<archive>` marker the automatic stale reset already writes. The next turn's existing recovery flush reads that marker, so the save survives a new `CoachAgent` (app restart or Settings change). A reset whose save succeeded writes no marker.

- Updated dependencies [d376ad6]
  - @enduragent/i18n@0.5.2

## 0.3.1

### Patch Changes

- 7113262: User-facing: When you keep your own steps for a workout you changed in intervals.icu, its card on the Calendar no longer lists the Plan's old steps. If your new steps keep the same total time, the Plan still keeps its steps, so "Put the Plan's version back" sends them to intervals.icu again.

  Keep your version now remembers, on the copy's baseline, what intervals.icu held right after the app's last write (`planReadBack`). Every app write to an athlete-owned copy stamps it, and a Keep on a Plan-owned copy takes it from that copy's read-back; a copy kept before this release has none and shows the steps as before. The Calendar card leaves out the Plan's steps, FTP line, load, zone and "Why this workout" while the kept intervals.icu description differs from that read-back (both read back from intervals.icu, so its own formatting never counts as an edit). The Plan Workout itself is unchanged: a steps-only Keep still records no Plan Change, a rename or move kept on its own keeps the steps on the card, and the next write of the Plan's version (Put back, or an approved coach change flagged to replace the kept edit) shows them again. A steps edit that also changes the workout's length is kept as a length change, as before, and drops the Plan's steps.

- be94a06: User-facing: Asking your coach in Chat for a training plan, in any words, now opens the same Plan questions as /plan instead of a plan written into the chat that was never saved.
  User-facing: "Start a Plan in Chat" on the Calendar now opens the first Plan question straight away.
  User-facing: "Apply to Plan" now sends the change to intervals.icu straight away and then says whether intervals.icu has it, gets it with a later week, does not have it yet, did not need to change, or is not connected.

  The coach hosted by the desktop app (desktop Chat, and the Telegram and CLI chats it serves) runs with a desktop sport: the legacy `plan_save`, `plan_load`, `build_plan_skeleton` and `get_sample_week` tools are left out, the soul and skills point plan requests at a new `start_plan_creation` tool, and that tool starts Plan creation through `plan_creation.start` and emits a `plan-creation-opened` turn event that the renderer answers by opening the Plan creation card. Outside desktop Chat the tool answers that Plans are made in the desktop app. The shared cycling coach used by the npm bot and CLI is unchanged.

  `plan_change.apply` (and Approve on a card over a kept intervals.icu edit) now kicks the calendar drain, waits up to 10 seconds for it, and returns an `intervals` state (`written`, `written-later-weeks`, `later-weeks`, `waiting`, `not-connected`, `unchanged`) that picks the notice. Workouts the athlete owns in intervals.icu are neutral, removed workouts count only when this change removed them, and a failed read after a committed apply reports `waiting`. The RPC boundary now types the apply result as `PlanChangeRpcOperations`. Protocol version 41.

- 0b75ad8: User-facing: After you end a Plan, the Calendar says how many workouts were removed from intervals.icu and how many you kept, and shows the kept ones on their days. The workout card's coach button now reads "Ask the coach to change your Plan" and starts a request about that weekday's rides.

  The End cleanup now stores its counts on its `plan_reconciliation_job` (migration 046: `removed_workouts`, `kept_workouts`). Each try adds the events it deleted, so a retry after a partial failure still reports the full number, and the verified try records how many copies it released as the athlete's own. A released copy now remembers the day, name and length intervals.icu held (`lastSeen`), and the Calendar read returns `endedPlan` (counts once the cleanup is verified, plus the kept workouts in range) while the latest closed Plan was ended and no Plan is active. The workout card's draft names the weekday ("Please change my Thursday rides:") so the request fits the Plan Change grammar's weekday changes; the grammar itself is unchanged.

- 2fe68e5: User-facing: On Activity review, the coach's verdict no longer counts its replies. Its meta line now says when it was written and what from, for example "Written Wed 7 Jan, 10:22 AM, from your ride file, your Plan and your note". Write again shows only next to a reason the verdict is out of date: your note is newer than it, it was written without your note, before the ride's laps or file arrived, or before you matched the ride to another workout or to Extra. Its label now says it uses your model once, and the reason next to it is darker amber, so it is easier to read in light mode. New verdicts are at most three sentences: a judgement against the Plan (or your recent weeks when the ride has no Plan), no repeat of numbers the table already shows unless they are compared, and one thing to do in the next one to two days.

  The meta line's trigger phrases ("when you first opened this ride", "when you asked again"), the `· N coach replies · kept` suffix and the `Write again · N replies` button on every kept verdict are gone (`activity.review.verdict.{meta,metaNoPlan,metaNoPlanOn,before.*,from.*,written.*,replies_*,writeAgain_*,lapsArrived,fileArrived}` removed; `writtenOn`, `source.*`, `reason.*` and `writeAgain` added in all 17 catalogs). The out-of-date line picks one reason, the note first, then the verdict's marker. Its text uses a new renderer theme colour, `text-warn-ink` (`color-mix(in srgb, var(--warn) 75%, var(--ink))`, in `src/theme/application.css` until `@enduragent/ui` ships `--warn-ink`): 5.51:1 on the card in light (`--warn` alone is 3.78:1, under WCAG AA for 12 px text) and 8.73:1 in dark. The verdict prompt (`coachTextPrompt` in `@enduragent/engine`) asks for at most three sentences, a judgement first, no restated table numbers and a closing instruction for the next one to two days. For a ride with no Plan or outside the Plan, the verdict facts now carry `recentWeeks`: the four weeks before the ride, each with its rides, total duration and total load.

- Updated dependencies [18a737a]
- Updated dependencies [9d9f7b3]
- Updated dependencies [3fde261]
- Updated dependencies [3913ace]
- Updated dependencies [be94a06]
- Updated dependencies [0b75ad8]
- Updated dependencies [c5772a1]
- Updated dependencies [3ee5d21]
- Updated dependencies [8df328b]
- Updated dependencies [2fe68e5]
  - @enduragent/i18n@0.5.1
  - @enduragent/coach-contract@0.4.1
  - @enduragent/kernel@0.3.1

## 0.3.0

### Minor Changes

- 60958eb: User-facing: Chat no longer shows cards for requests that went to the old Plan page, and a request that never got there now shows its card with a note to ask in Chat. When Chat cannot check for an unfinished Plan Creation, its notice now says so and asks you to reconnect and try again.

  Chat stops using the old Plan request flow. A past transcript keeps every message, and the Plan request card no longer renders. An old handoff card whose request reached the old Plan page stays hidden, as before. Every old handoff card stays hidden until Chat has read which requests were delivered. After one good read, a failed refresh keeps the last good ids. A handoff whose request never got there shows its card, with the old Plan page line and no button. Boot no longer calls `resumePlanningRequests`, and Chat no longer calls `retryPlanningRequest`, `createPlanningRequest` or `createWorkoutPlanningRequest`. `listPlanningRequests` stays as the Plan creation card's read; Chat keeps only the ids of the messages its delivered requests came from. The FTP question refresh after a sync and the return from the Plan page reread the card through it. When that read fails, the notice now reads "We couldn’t check for an unfinished Plan Creation. Reconnect and try again.", and its Try again is off while a read runs. Activate's confirm waits for a readable `plan.list` in place of `getPlanState`. The dialog's active Plan and the Plan it replaces still come from the Plan library, as before. The engine drops the unused Plan handoff tool and its `plan-handoff` turn event. Every catalog drops `chat.notice.planningRequestFailure` and 28 keys no source uses any more, and renames `chat.notice.planningRequestLoadFailure` to `chat.notice.planCreationLoadFailure`.

- 1a721ff: User-facing: When the coach proposes a new FTP from intervals.icu's estimate, the reason now also says how your newest threshold ride in the last 14 days went, for example "Threshold 4×8 on Wed 19 Aug held 274 to 279 W with heart rate level."

  The drift basis of the `ftp` read gains `ride`: the newest ride in the 14 days up to today that is confirmed to a Plan workout, lined up by lap, has power over time and a known ride FTP, is not an FTP test (an all-out step, the `ftp-test` zone or kind, or an FTP test name), and has at least one work step whose lowest target is 88% of FTP or more. Its work steps whose length is as planned give the watts, one value when they averaged the same; "below" when any of them is below its target power; and "with heart rate level" when there are two or more and the last one's average heart rate is at most 5 bpm above the first one's. A ride whose laps are not stored yet, or whose as-planned work steps have no power, is passed over for the next one. If the newest such ride has no work step as planned, there is no sentence. The read never asks for a ride file. The confirming read leaves `ride` null. The sentence is evidence only: the proposal machine does not change.

- 5b012df: User-facing: When your old Plan's workouts can't come off intervals.icu, the Calendar says so in a banner with how many are still there, the time and the reason, and nothing from your new Plan is sent until they are gone. This now also covers a Plan you ended, and Retry or Open intervals.icu lets you clear them.

  The banner takes the place of the old Plan library's Retry calendar. It shows after the first failed background try (`CLEANUP_BANNER_AFTER_FAILURES`), or after Not now in the Approve sheet's Removing failed state, and stays until the old Plan's cleanup is done. While the app is open, the calendar drain tries a failed cleanup again 15 minutes after each failed background try, five tries in all; a Retry or Approve is one extra try that doesn't use one of them up, and moves the next one to 15 minutes after it only when that try was already due. The same timer tries a failed send of the active Plan's weeks again 15 minutes after each failure while it is under its five-failure budget, whether a Change or a week that fell due by itself sent it, and never waits less than a second. The budget only stops the timer: a sync, an Approve or another change from the athlete still tries the send. A workout already gone from intervals.icu when the cleanup deletes it counts as removed. A Plan library read no longer kicks the drain. The open Calendar re-reads every 15 seconds while the banner shows, so a background try that fails moves its time on and one that works removes it. Retry calls `plan.calendar` `send-again`, follows the cleanup with the Approve sheet's status lines, and sends the new Plan's due weeks. The Calendar read gains `oldPlanCleanup`, with whether the old Plan was replaced or ended, also when no Plan is active. A failed cleanup records how many workouts it could not remove, whether intervals.icu refused the change or did not answer (none when the error was the app's own), and when its last background try failed, in three new `plan_reconciliation_job` columns (migration 043). English only so far.

- f39b75b: User-facing: A ride confirmed as your race now reads "Race" in Activity review and on the race day's Calendar card, which names the race instead of a one-hour length, and a race ridden on another day still reads "Moved to" that day. Plan details shows your race on its own date, and the Season strip shows it in its week, or the day the Plan ends when it has no race or ends before the race.

  The coach reads each Plan's race identity from the current `plan_revision` Draft: the goal Event's date comes from the Draft's `goal`, and each `kind: "event"` Plan Workout gets a role, `goal` with no `supportingEventId`, else the Supporting Event's `Important` or `Training` role (`training` when the id is not in the Draft). `workoutOutcome` takes an `event` flag and returns `race` for a ride confirmed to an event on its day; a ride confirmed on another day stays `moved`, checked first as before. `race` counts as done. The Calendar outcome, the ride match's `outcome` and the verdict facts' `outcome` gain `race`; the ride match's `outcome` is `race` for any ride confirmed to an event, on its day or another. `PlanCalendarWorkout` gains an optional `race` role, and the Calendar plan's `targetDateKey` is now the goal Event's date from the Draft, or null for a fitness Plan. Plan details shows "Race" at that date wherever it falls; the Season strip shows "Race" only when a Training Week holds it, else "Ends" at the last week. `ride-plan-detail` returns a new `race` kind for a ride confirmed to an event: its role, the whole-ride comparison and `power`, built by the engine's pure `racePower` from the stream's time axis: average power per whole hour as % of the ride's FTP, a last part under 20 minutes joined to the bar before, 20-minute bars under 2 hours, watts with no FTP, and no bars with no power. The renderer shows a race ride's detail as before, as the whole-ride row, until the race page lands. English keys added: `activity.review.list.race`, `activity.review.match.confirmedEvent`, `activity.review.match.pairedEvent`, `plan.calendar.race.goal`, `plan.calendar.race.important`, `plan.calendar.race.training`, `plan.calendar.outcome.race`, `plan.calendar.outcome.raceLength`, `plan.calendar.season.ends` and `plan.calendar.details.endsLabel`.

- 1b7a32a: User-facing: The coach's verdict on a race now reads the race: its name, whether it was your Plan's goal or a Supporting Event, and how your power held in each hour, or each 20 minutes in a race under 2 hours. It never compares the race with targets, because your Plan stores none for a race, and its second sentence says how to recover.

  A ride confirmed to an event gets new verdict facts, `matched: { kind: "race", race, noteBeforeRide }`, in place of the Plan Workout facts. `race` is `{ name, role, durationS, power }`: the Event's name from its Plan Workout, its role (`goal`, `important` or `training`), the ride's own length, and `power: { unit, parts }` from `ride-plan-detail`'s race bars, each part labelled as the race page labels its bar ("0–1 h" to "4 h–end", or "0–20 min" to "40 min–end") with its average power in % of the ride's FTP, or in watts with no FTP, or null; `power` is null with no power. The facts carry no planned length, load or steps for a race, and the verdict's Plan week gives every event a null length, since an event's stored minutes are a calendar placeholder. The race rule tells the coach to describe pacing only from those parts, never to compare the race with a plan or a target, to use a place or an official time only from the athlete's notes, and to put the recovery advice in the second sentence. The verdict still counts as written from the Plan and from the workout note, so its meta line is unchanged.

- 8f35038: User-facing: The coach's verdict on a ride now reads its planned steps against what you did, your FTP and your note for the coach on that workout, and waits for a recorded ride's file, asking intervals.icu for it when you open the ride or press Check now. If the file still hasn't arrived 3 days after the ride, the coach writes from the ride's summary, and a verdict written before the ride's file or laps arrived says so.

  The verdict's facts gain `ride.recorded`, `matched.comparison` (the ride's FTP, the whole ride, and either the laps against their planned steps with the app's own length and power judgements, the planned steps when only the whole ride is compared and why, or the share of time in the workout's heart-rate zones) and `matched.noteBeforeRide`, the confirmed Plan Workout's note, read on every write. The ride's own note is `noteAfterRide` and still joins only on Write again. The steps and laps are left out past 300 steps. The prompt keeps the rule against invented numbers, the 2 to 4 sentence reply and the output caps, and lets the coach say what the ride means for the next workout without naming a day, a date or a workout.

  A ride with an intervals.icu record that wasn't typed in, and with no stored streams, answers `blocked: "waiting-for-file"` and Activity review shows "Waiting for this ride's file" in place of the comparison. A sync stores streams only through the reference capture, which skips gravel, mountain-bike and e-bike rides and rides outside the 12 newest of the last 21 days, and through the bulk FIT lane, which runs only on a sync the app starts. So the new `check-file` action asks intervals.icu for that one ride's streams (`/api/v1/activity/{id}/streams.json` with the capture's stream types) through `RideFilePort.streams`. The port closes a non-2xx answer without reading it and stops reading past the sync's 64 MiB JSON limit. Every 200 answer that parses is archived at the ride's start, empty ones included. One with time data is also landed as `streams:{id}`, exactly as the capture lands it, and is never written over. Activity review runs the check when it shows a waiting ride, on Check now (which also runs a sync), and again whenever a later sync has run. While the card shows, the page reads the ride again from the app every minute, with no request to intervals.icu, so the card gives way once a sync or a check lands the streams. "Last checked" is the later of the ride's last answered check and the last reference capture.

  Migration 044 adds `ride_stream_check` (when the review first waited, and when intervals.icu last answered a check). When a check answered at least 3 days after the ride started finds no time data, the ride is `summary-only`: the card goes, the comparison shows the "average power but not its power over time" line, and the verdict is written from its summary with `recorded: "file"`. A failed check, including missing credentials, isn't an answer, so the ride keeps waiting. A verdict kept from the summary while the ride's data is now `file` or `laps` has the marker `file-arrived` and the line "Written before this ride's file arrived. Write again to use it."; this also covers a typed-in ride that a device record with streams joins later, whose Write again is no longer hidden. A verdict written after the athlete opened the ride while it waited reads "once its file arrived". When the wait was given up, it reads "when you opened this ride again" if the ride first waited within its 3 days, and "when you first opened this ride" if it was first opened after them.

  The verdict stores what it read (`summary`, `file` or `laps`) and whether it read the workout note, also in migration 044. A verdict kept before 044 has no stored source. It counts as read from the file without laps when the ride has stream data, so it gets the laps line once the laps line up, and from the summary otherwise. Once the steps line up by lap and the kept verdict didn't read them, its marker is `laps-arrived` and the page says "Written before this ride's laps arrived. Write again to use them." The meta line names "your note before the ride", "your note after the ride" or "both your notes"; 4b's "your note" is now "your note after the ride". The athlete's own imported file counts before a typed-in intervals.icu record of the same ride.

  The first write waits up to 30 s while that ride's laps are being read, so the verdict usually reads them. That write is held in memory and saved, with its reply counted, only when the model is called, so a quit during the wait leaves the verdict unwritten and counts no reply. The wait's timer is cleared when the read fails. The coach-text machine and its TLA+ model gain the waiting, laps and file states and a given-up wait; `TheLapsArrive` needs a Plan Workout match; `KeptTextIsHonest` breaks for a summary verdict kept on a ride with a file before the wait was given up, and for a missing laps or file line.

### Patch Changes

- 6aa5509: On routes with explicit prompt-cache markers (direct Anthropic, and OpenRouter `anthropic/` and `qwen/` models), the message marker now moves to the newest message on every step of a tool loop, so tool calls and results from earlier steps are read from the cache. A tool message with several results gets one marker, keeping each request within four markers.

  User-facing: When the coach looks things up before answering, each extra step now costs less on Anthropic and Qwen models.

- e9a83f0: User-facing: This update includes security fixes and behind-the-scenes updates across the desktop app and coach.

  Consolidate Dependabot npm security patches and routine dependency updates, including `i18next` v26 and transitive runtime security fixes.

- d38521f: The coach drops the code that only the old Plan and Training pages and the old Chat planning flows used. That covers the legacy planning operations and lifecycle, the cycling draft builder, the planning request intake, the race outcome code and most of the race course code, the Training page's activity analysis, and the kernel repositories nothing reads any more. The RPC methods `getPlanState`, `executePlanTransition`, `createPlanningRequest`, `createWorkoutPlanningRequest`, `getPlanningRequest`, `retryPlanningRequest`, `resumePlanningRequests`, `getActivityAnalysis` and `plan.history` are gone, with the `coach.planProgress` notification and the PL-T and PL-S ids. `listPlanningRequests` stays as Chat's Plan creation read. Every table and migration stays.
- 6e4c3d4: Anthropic models on the OpenRouter lane now get prompt-cache markers on the coach's instructions and the latest message, the same way Qwen models already did.

  User-facing: With an Anthropic model through OpenRouter, the coach now reuses its saved instructions, so most replies cost less.

- 65f9ad9: User-facing: Activity review now compares a ride confirmed to a Plan workout with its planned steps, step by step, with a chart of your power against the planned steps, and adds weighted average power and a link to the ride in intervals.icu to the ride's facts.

  The ride detail reads `ride-plan-detail` with `open: true` when a ride is shown and after its match changes, then polls with `open: false` every 1.5 s only while the answer is `reading`, and stops when another ride is shown, the page closes, or 20 polls in a row have failed. A sync or an FTP change reads the shown ride again with `open: false`. The table follows the lead's G12 board: rows by step, merged reps and recoveries, "As planned", "{x} short/long", "{n} W below/above" and "Not done". A ride whose laps don't line up, or can't be read yet, compares the whole ride with a line that says why; a ride with no file shows only its facts, at once and without asking for a file when intervals.icu says the ride was typed in. An unknown ride FTP shows targets in % with no chart, a ride with heart rate but no power shows only its time in heart-rate zones, and a ride with no power and no heart-rate zone times, an FTP test with no power, or a ride with average power but no power over time, compares only the whole ride's length, with a line that says why. Every chart drawn by time from the start has one title and one caption. The FTP line says "Targets use" only while watts targets are on screen. Merged reps list each rep's power up to 6 reps and wrap between the values, and from 7 reps show the lowest to highest power. A difference wraps only between its length and its power, with its dot kept on the first line, and a row label never breaks at its dash or at the space before its number. Row labels, Planned and Done hyphenate long words in the app's language, so on macOS the table fits its card at a 960 px window and wider in English, German, Finnish and Polish. The title column takes a quarter of the table, which keeps the English title on one line at the default window width, and a table too wide for its card scrolls sideways inside it. The `rides` read gains `weightedPowerW`, from the session's `icu_weighted_avg_watts`, and `intervalsActivityId`, the intervals.icu activity the comparison reads. The ride file worker now runs one parse at a time with a 16 MiB young generation, its 10 s limit lets an answer already posted win, and the macOS and Windows package checks require `ride-file-worker.js`.

  `lapsReadAtMs` is `null` for a ride typed into intervals.icu, which has no file; every other `no-laps` or `no-file` read still sets it.

- Updated dependencies [02c24dc]
- Updated dependencies [d391582]
- Updated dependencies [60958eb]
- Updated dependencies [e9a83f0]
- Updated dependencies [a7c8623]
- Updated dependencies [d38521f]
- Updated dependencies [1a721ff]
- Updated dependencies [96031cc]
- Updated dependencies [5b012df]
- Updated dependencies [ab71bf1]
- Updated dependencies [f39b75b]
- Updated dependencies [5b012df]
- Updated dependencies [73dff86]
- Updated dependencies [65f9ad9]
- Updated dependencies [ca31247]
- Updated dependencies [8f35038]
  - @enduragent/i18n@0.5.0
  - @enduragent/coach-contract@0.4.0
  - @enduragent/kernel@0.3.0

## 0.2.0

### Minor Changes

- 71a5e7d: User-facing: When you first open a ride in Activity review, the coach writes a short verdict on it with one reply on your own model; if that fails, the ride says so and spends nothing more until you press Write again. You can leave the coach a note on the ride that it reads when you write again, and Ask the coach, here and on a Calendar workout, now adds its question after whatever you have already typed in Chat.

  The `plan.calendar` RPC gains `read-review`, `write-verdict` (with an `expected` state and reply count, refusing with `review-changed` when they moved on) and `save-note`; `decide-ride` also starts the verdict when the athlete answers the match, and a verdict that cannot start never fails the saved match. The verdict moves only through the engine's `coachTextStep`, which now records whether a failure came from the model or from an interrupted write and writes again on open only after an interrupted one. It runs in the background on the athlete's chat model under the new `coach-text` caller, asks for low reasoning effort with a 600-token cap only where the provider honours it (OpenAI reasoning models, codex-agent; Anthropic keeps thinking off at 600) and otherwise keeps the provider's default effort with a 2,000-token cap, aborts before its lease runs out, never abandons a write whose job is still running, and is stored with the note, the failure's cause and the last kept verdict in the new `activity_review` table (migration 037). The engine exports the writer from `@enduragent/engine/coach-text-writer`. `createWorkoutCardController` drops `composerEmpty` and prefills through `requestComposerPrefill`, like Activity review's Ask.

- 09a5e23: User-facing: A new Plan now waits for your Approve before anything reaches intervals.icu. The Calendar shows this Training Week and next as one set to approve, and Settings can make each later week wait for its own Approve. You can also turn on starting Enduragent at login so later weeks go out on time.

  Activation writes "waiting for Approve" in the same transaction. While the first Approve waits, later weeks show the day they will go out. The renderer gains a Start at login bridge over two trusted IPC channels, reusing the tray's durable login-item path.

- 0bcd503: User-facing: When you edit, move or delete a Plan workout in intervals.icu, the Calendar now marks it and asks what you want. Keep makes the Plan follow your change; Put back restores the Plan's version on intervals.icu. Nothing is changed until you choose.

  The `plan.calendar` RPC gains change-detail, keep-change and put-back. Each reads the event back from intervals.icu before it acts, and a newer edit is shown first instead of being overwritten. Keep on an edit or move applies a Plan Change that keeps the physical workout id.

- 3436f66: User-facing: Your Plan now keeps this Training Week and next on intervals.icu, sending each new week 7 days before it starts. Changes you make to a Plan workout in intervals.icu are kept instead of being put back by the app.

  The desktop calendar mirror sends whole Training Weeks and keeps intervals.icu's own read-back of each workout as its baseline. It writes only after re-reading the event and finding it unchanged, and never sends a write that changes nothing. End and Replace remove the old Plan's own workouts from tomorrow on, and leave today's workout and the ones the athlete changed. A new `plan.calendar` call approves weeks and saves the "Approve each week" setting.

- 5d9edbc: User-facing: Open Calendar in Chat now opens the Calendar on this week, and the coach's Plan, week and workout cards appear for your Plan, with buttons that open Plan details, the Calendar or that workout. A workout card shows its steps in watts once your FTP is known.

  The header's "Open Active Plan" and the Training context panel's "Open Plan" become "Open Calendar". Plan reference cards no longer need a phase or a safety guardrail, so they render for Chat Plans: the Plan card drops its Phase row, the week card its phase line, and the week and workout cards use the Calendar's dates ("Mon 5 Jan"). The workout card shows the Calendar card's step rows, its purpose from the workout's why, and its Safety guardrail row only when one exists. The card contract keeps its "Open Plan" action; the renderer labels the button by focus ("Open Plan details", "Open Calendar", "Open workout") and routes it to Plan details, this week or a new `openWorkout(planWorkoutId, dateKey)` Calendar action. Each closes any workout sheet left open from an earlier visit and keeps a running change, move or End Plan. `openWorkout` waits for the Calendar's read, shows the workout's week and opens its sheet, or only shows the week when the sheet can't open. The planning read adds each workout's content and the FTP in watts for the card; `read_plan_reference` leaves both out, so the coach sees what it saw before. The desktop coach no longer has the `request_plan_handoff` tool, so Chat makes no new handoff cards. An old handoff card, of any kind, keeps its title under "Plan request" and says the request went to the old Plan page, with no button. The workout attachment loses "Review in Plan". The kept Chat notices name the Calendar, and the coach's Plan gates read "This Plan is managed in the Enduragent desktop app. Change it in Chat there." because the desktop's Telegram channel shares them.

- dbe61e3: User-facing: When the coach can't answer because your Claude Code, Codex or ChatGPT sign-in has ended, your AI provider account is out of credits, or your provider no longer offers the model you picked, Chat now says so under your message and tells you what to do next. Before, it showed only a red icon and Retry, or blamed an API key you don't have.

  Core classifies a provider error whose code or type is `model_not_found`, or Anthropic's `not_found_error` on the anthropic route, as the new `model_unavailable` failure (a bare 404, which a wrong base URL also returns, stays generic), and an OpenAI 429 whose error type or code is a billing limit (`insufficient_quota`, `credit_balance_exhausted`, spend or usage limits) as `payment_required`, so it is no longer retried as a rate limit. The route comes from the chat model's provider; a 429 from any other provider stays a rate limit. The engine chooses the athlete copy from the failure and the provider: a sign-in failure on Claude Code, Codex or ChatGPT gets the new `subscription-signed-out` kind with the existing "sign in again" message, a 402 from a key provider other than OpenRouter gets the new `provider-credits` kind, and a missing model gets the new `model-unavailable` kind. Chat shows these three, and OpenRouter's credits notice, as a red notice under the kept message. A rejected API key, rate limits and other failures keep the icon and Retry. Telegram and the terminal keep their existing replies. The three new error kinds change the turn-event wire, so the coach protocol moves from 38 to 39.

- 8fb56b4: User-facing: After a Plan ends, Activity review keeps its rides, and the rides you confirmed, under headings that name the Plan and the day it ended, and you can still answer them for 14 days. On an event day the day's longest ride is offered as the event, and the Calendar asks "Is this it?" without opening Activity review first.

  Each `PlanCalendarRide` now carries its own `plan` (`planId`, `name`, `status` of `active`, `closed` or `closed-read-only`, `lastDateKey` and `trainingWeek`), and the `rides` result drops its single `plan` and `PlanCalendarRideWeekSchema`. The coach resolves a ride's Plan in this order: the Plan that confirmed it, else the active Plan when its span holds the day, else the newest closed Plan that holds it, else the active Plan as before. A completed Plan's span ends on its last day; a stopped Plan's ends on the day it was stopped, and it offers no workout after that day unless a ride already confirmed it. The `rides`, `ride-plan-detail` and verdict reads and `decide-ride` all use that Plan, suggestions refresh only on the days each Plan owns, and a closed Plan turns read-only 15 days after its last day: no suggestion, no other-day list, and `decide-ride` refuses with `no-active-plan`. The Calendar `read` now first refreshes the active Plan's suggestions, still store-only, over the part of its range inside Activity review's window (119 days ago through today), in its own transaction; a failed refresh is rolled back and logged as `plan_calendar_suggestions_not_refreshed`, and the read goes on. The kernel's match guard spans Plans: no Plan suggests or confirms a ride another Plan confirmed, and a confirmation clears every Plan's other suggestions for that ride. Each refresh starts by deleting the Plan's suggestions for rides a different Plan confirmed (`dropHeldSuggestions`), and withdraws any Plan's intervals.icu pairing that intervals.icu moved or dropped for the rides it covers (`readPairings`). Migration 042 indexes `plan_workout_match(activity_id)` for those reads and the guard. `refreshPlanWorkoutMatches` suggests a `kind: "event"` Plan Workout for the longest same-day cycling ride whatever its length, before any other workout that day, withdrawing any other open suggestion for that ride; any other pick skips a ride that already carries another workout's suggestion, so a ride carries at most one. Activity review adds the English `activity.review.list.earlierPlanWeek` key, and groups rides by Plan week in first-seen order, so a ride the old Plan holds on the new Plan's first day joins its Plan's group.

- 001b496: User-facing: You can leave a short note for the coach on any workout in your Calendar, and the coach reads it in Chat and when it changes your Plan. The note stays on this computer and never goes to intervals.icu.

  Migration 039 adds `plan_workout_note` (one note of up to 500 characters per Plan Workout, deleted with its workout). `plan.calendar` gains `save-workout-note` and each Calendar workout gains `note` and `noteEditable`; saving starts no sync, no coach reply and no model call. End Plan and a released Replace delete the notes on the workouts they take off. The planning read gives the current week's workouts an `athleteNote` and lists later notes in `upcomingNotes` (20 nearest, with `upcomingNotesLeftOut`), and the Plan Change check receives the notes from today as `athleteNotes`.

- b1c59e1: User-facing: The coach now sees each Plan workout's steps and purpose when you ask about your Plan, and knows whether those steps have an FTP behind them.

  The planning read maps a workout's stored `content` to an English `purpose` (the Calendar card's "why" sentence) and to `targets`, its steps on one line in % of FTP only, for example `warm-up 10m 45-65%; 3x (6m 88-94%, 3m 50%); cool-down 8m 45%`. Steps that would pass the 2,000-character limit are left out rather than failing the read. Workouts without content keep the old mapping, and `guidance` is never mapped. The Plan gains `ftpKnown`, read from the store's own athlete, and the `read_plan_reference` description says what `targets` and `ftpKnown` mean.

- 2a0d62e: User-facing: An FTP you choose while building a Plan in Chat is set in intervals.icu when you approve your first two weeks, and no workout is sent before it is. If intervals.icu does not answer, nothing is sent and you can retry, send with targets by feel, or wait.

  FtpFacts now come from the store: the connection, the one FTP, whether a Ride settings record landed, and the latest wellness eFTP, rounded once. The first Approve rereads intervals.icu, writes the chosen FTP with the full Ride record when none is there, uses intervals.icu's FTP when one appeared (the same number included, with no write and no ftp_accepted row), uses the store's synced FTP when the reread fails, and returns ftp-not-set otherwise, leaving the delivery waiting. Before the write, plan_start_ftp records that this Plan is setting the FTP, and nothing is written if that record fails. A later reread that finds the chosen number counts it as set by this Plan, also at Retry or after a crash, and never for another Plan. The ftp_accepted row and the Plan's written outcome are recorded in one transaction right after the write, so both stay when the Approve is then refused or the Plan ends. Migration 040 widens ftp_accepted with plan-estimate and plan-typed bases and adds plan_start_ftp for the first Approve's attempt and outcome. A settings sync runs before the first weeks are sent only when intervals.icu's FTP is not in the store yet; after a write they go out at once. The Approve sheet gains a Your FTP block that stays through a Replace's removal, setting-ftp and ftp-failed states, and "Send with targets by feel" unless intervals.icu already has an FTP; the Calendar gains a first-Plan banner after Not now and the chosen FTP on workout cards until Approve.

- 1949824: User-facing: Enduragent now uses one FTP, the one in intervals.icu, shows each ride's FTP and FTP history on Activity review, and writes a coach's proposed FTP to intervals.icu only after you confirm. Chat's Change one thing no longer offers Correct FTP, past FTP changes stay in Plan history, and Plan details no longer shows old FTP guidance.
- 4f34f17: User-facing: If you use OpenRouter, you can now list backup models in your config file. When your main model fails, OpenRouter answers with the next model on the list, and your spending shows the model that actually answered.

  `llm.fallback_models` in `config.yaml` is an ordered list of OpenRouter model ids. It is read only while `llm.provider` is `openrouter` and is sent as the OpenRouter `models` request field, with `model` still first. When a model on the list answered any step of a call, the usage ledger's generation row records that model (the last one) and keeps OpenRouter's reported cost without the catalog estimate for the configured model. Otherwise the row keeps the configured model, even if OpenRouter names it with a different id. The model call span keeps `gen_ai.request.model` and adds `gen_ai.response.model` when a listed model answered. The runtime config's strict field check accepts `fallbackModels` and rejects it on other providers or when it is not a list of non-empty ids.

- a94f8f2: `ride-plan-detail` now lines a ride up only with the laps from its original file, never with the laps in intervals.icu's generated FIT, which are intervals.icu's detected intervals rather than the athlete's lap presses. For a ride confirmed to a Plan workout with steps, the first read answers `reading` and downloads `GET /api/v1/activity/{id}/file` once in the background, with a 120 s budget for that one request. The download stops once the body passes 128 MiB, and an answer that isn't a 2xx is closed without reading its body. The file is read off the coach's thread, in a worker with a 256 MiB heap and 10 s to answer, and scanned in one pass for its laps only (FIT, TCX, gzipped or not). Only each lap's start, elapsed and timer seconds come back, and only they are kept, in the new `ride_file_read` and `ride_file_lap` tables (migration 041). The file is never stored.

  A file with one lap answers `one-lap`. These answer `no-laps`: a file with no laps, a GPX, a FIT or TCX that can't be read, and a file whose laps can't be stored. So do a file over 128 MiB, a file with more than 2,000 laps or nested more than 32 deep, a file whose lap starts go backwards, a UTF-16 file, a zip, a gzip that inflates with bytes after it, won't inflate or inflates past 128 MiB, a gzip of a gzip, an XML file whose DOCTYPE has an internal subset, and a file that runs the worker out of memory or past 10 s, which is logged as `ride_file_parse_out_of_memory` or `ride_file_parse_timed_out`. A FIT file counts as unreadable only when the FIT reader rejects the file itself, as with a bad CRC or header; when the reader throws instead, the read fails and is tried again. A ride intervals.icu has no original file for answers `no-file`, kept apart from a file with no laps in `ride_file_read.outcome`. None of these is asked for again.

  A failed download, an answer that isn't a ride file (an HTML page, an empty body, a JSON error, other XML or a gzip cut short), and any other error while reading the file answer `failed`. A lap start corrupted inside the file is read as it stands as long as the lap starts stay in order, so a lap's window can overlap the next lap's; this is accepted, since a download over HTTPS can't corrupt bytes. The request's new `open` field decides what happens next. A read with `open: false` answers `failed` and never downloads. A read with `open: true` downloads again and answers `reading`, unless the read failed less than 10 s ago. Every read answers `reading` while a download runs. The steps detail gains `lapsReadAtMs`. A ride whose laps came from the athlete's own imported FIT file keeps those stored laps, even when intervals.icu also has the ride. A ride with no intervals.icu record still uses its stored laps without the generated-FIT check. That path is unchanged and can't be reached yet. Nothing the athlete sees changes yet.

  For 4c-2: send `open: true` when Activity review opens a ride, and `open: false` while you poll a read that answers `reading`. Any poll interval works, because a poll never retries a failed read. For 4c-3: `lapsReadAtMs` is also set for a `no-laps` or `no-file` read, so "Written before this ride's laps arrived" must also check that the ride has laps.

- 38b4cbd: The `plan.calendar` RPC gains `ride-plan-detail`, a read-only action that compares one ride with the Plan workout it is confirmed to. It returns `not-confirmed` until the match is confirmed and only the planned length for a workout with no content. Otherwise it returns the workout's expanded steps, with watts from the ride's own FTP, and the whole ride's time, load and average power. An FTP test's all-out step has no planned watts, so it is judged on its length only. When the file's laps fit the steps, each step's done time, average power and heart rate come back with a length and a power judgement and rep grouping. Laps fit when none is longer than 1.5 times its step and together they are within 25% of those steps' planned time. The last rest may fold into the cool-down. With one lap fewer than the steps, the last lap's closeness to the rest or to the rest plus cool-down picks the fold or an early stop, and a tie goes to the fold. Laps after the plan count only when the plan's laps add up to the plan. A ride that stops early marks each later step not done, but only when its laps fall short of the plan by more than the larger of 30 s or 5%. When a file has three or more laps and all but the last are within 4 s of each other, those laps fit only when each is as planned for its own step, so a ride whose reps or rests were all off by the same amount still gets its table. A first lap that is as planned for the first two steps together, but not for the first alone, reads as a missed lap press and gets the whole ride only when the file has fewer laps than steps and the laps after it match the steps one further on more often than their own steps. On the larger fit grid the check closes 70 wrong fits and gives up 10 right tables, all from rides with a long warm-up and no cool-down lap press. A ride that ends inside its last step is not forgiven: on the fit grid that would add 354 right tables and 224 wrong ones, a ratio of 0.633 against a bar of 1 in 50. A ride whose laps don't fit, or can't be read, gets the whole ride only. A power series of at most 300 points, by lap in moving time or by time from the start, comes back when the ride has power, its FTP is known and the workout has at most 300 steps. The lap series credits each recording gap in full and takes the lap's pause out of its largest gaps. A device that writes records while paused can have the pause taken from the wrong seconds of a lap, though each lap's line still ends in the right place. intervals.icu streams come only from the ride's own intervals.icu records: the confirmed match's record first while it still belongs to the ride, and a record with power before one with heart rate only. Their offsets are shifted to the ride's start. A ride with no power gets its share of time in the workout zone's heart-rate zones, except an FTP test, which gets no heart-rate comparison. Activity review's ride reads now get the ride's own FTP. Nothing the athlete sees changes yet.
- b476f6d: User-facing: intervals.icu now shows each Plan workout's steps and load when it has your FTP, so your head unit gets watts for every step. Without an FTP in intervals.icu, workouts go there as before, with no steps.

  The Chat calendar mirror writes each workout's description at send time from its stored `content`, as step lines in % of FTP, and only while the one FTP is known. A "Warmup" line heads a warm-up step and a "Cooldown" line a cool-down step; both are intervals.icu syntax and stay in English in every locale, like "3x". The text is part of the send fingerprint, so an FTP appearing or being removed rewrites the workouts in the two-week window once. Athlete edits are still never overwritten, and a past workout keeps what intervals.icu has. A workout matched to a ride keeps its text there when only the text would change. A coach change to its day, name, sport or length still goes out, with the current text. When the steps are removed, intervals.icu keeps the load and intensity it computed from them. Rows without `content` keep any stored description unchanged.

### Patch Changes

- df8343a: User-facing: A new Activity review page, below Calendar, lists your rides by Training Week and shows each ride's facts. When the app asks "Is this the Plan Workout?", answer yes, no, or another day's workout, and the Calendar shows your answer.

  The `plan.calendar` RPC gains `rides`, which runs the match refresher over the active Plan's part of the range and lists cycling rides with a ride-centric Plan Workout match and the Plan's Training Weeks, and `decide-ride`, which confirms a suggestion, turns it down as Extra, or matches the ride to another nearby workout, and refuses with `match-changed` when the match differs from the `expected` one the page showed. The Plan Workout match repository now lets the athlete take back a confirmed heuristic match and confirm a pairing turned down earlier, and never stores a second confirmed match, or a new suggestion, for a workout or ride that already has a confirmed one; `observe` returns null when it stores nothing and leaves an unchanged suggestion as it was. Confirming a match deletes the other suggestions for that workout and that ride, and the new `withdraw` deletes a suggestion or an intervals.icu pairing the system derived, never the athlete's own answers, so both come back when the evidence returns. The match refresher stores no length for a zero-length ride, withdraws an intervals.icu pairing the ride no longer carries, and the Plan page projection prefers a confirmed match over a suggestion. Turning down or moving a ride's match records its current intervals.icu pairing as unpaired, so the pairing does not come back. Matching a ride again to a workout whose intervals.icu pairing the athlete turned down clears that unpaired row (`clearUnpaired`) and stores the athlete's own match.

- 78c0c28: User-facing: Starting a fresh session automatically no longer drops queued follow-up messages or prints two fresh-session notices.

  Preserves the durable chat queue across automatic stale-session resets, replays live queue events for overlapping `resumeChatQueue` callers, and removes the duplicate archive disclosure instruction from the model prompt.

- eefa039: User-facing: Today's spend in Settings now includes AI requests that failed, timed out or were stopped, with the usage your provider reported before they ended. A request that ended before reporting any usage adds $0.00, so today's total can be a little lower than your provider's bill.

  Every model-call row in the usage ledger now carries the turn that made it (`turnId`), whether the call succeeded (`outcome: "ok" | "error"`) and, for a failed call, why (`errorClass`: a failure reason or `aborted`). A failed, timed-out or aborted call now writes its row with the known usage of the steps that finished before it ended. The spend meter counts a failed call with no usage figure as a known zero, so one failed call does not mark the day incomplete. Known usage is a lower bound: an HTTP error carries no usage figure, and the provider may still bill the step that was in flight.

- 02c7694: The usage ledger's turn row (`kind: "turn"`) is now the sum of every chat-model call the turn made, failed and stopped attempts included, instead of the last successful call only. It is written on every exit that logs `turn_outcome`: a reply, a Coach decision, a failure after a write, a stop and a final failure. Each turn row carries `turnId`, `outcome` and, for a failed turn, `errorClass` (`aborted` for a stop, `budget` when the turn ran out of its budget). It sums known usage: a failed call with no usage figure is a known zero, so it keeps the turn's cost known, and a turn whose calls all failed that way records zero tokens and $0. A queue retry reuses the turn's ID, so the retry's turn row also adds the chat calls the earlier run left in the ledger; the latest turn row for a `turnId` is that turn's total. Compaction and memory-flush calls keep only their own rows. `pnpm usage:baseline` gains `--outcome ok|error|all`, defaulting to `ok` for every row kind, and keeps only the latest turn row for each `turnId`. Today's spend and season review read only per-call rows, so no figure an athlete sees changes.
- cb4af29: The engine now records an OpenTelemetry span tree for each coach turn: one `coach.turn` span, one `llm.generate` span per model call and one `tool.call` span per tool call. Spans carry the turn's random ID, provider, model, caller, attempt, outcome, error class, token counts, known-usage cost and durations. They never carry prompts, replies, tool arguments or results, error messages, memory or the chat ID. Nothing registers a tracer provider yet, so the spans are no-ops and nothing is exported.
- Updated dependencies [71a5e7d]
- Updated dependencies [df8343a]
- Updated dependencies [09a5e23]
- Updated dependencies [3adc44c]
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
- Updated dependencies [a88cdea]
- Updated dependencies [2a0d62e]
- Updated dependencies [60bd772]
- Updated dependencies [7d6ed8b]
- Updated dependencies [c5b2b5e]
- Updated dependencies [bba219f]
- Updated dependencies [a6e5783]
- Updated dependencies [1949824]
- Updated dependencies [5de1cb7]
- Updated dependencies [9912a8c]
- Updated dependencies [a94f8f2]
- Updated dependencies [38b4cbd]
- Updated dependencies [1ebd764]
- Updated dependencies [9f32ae9]
- Updated dependencies [1799249]
- Updated dependencies [c12d9f1]
- Updated dependencies [9ef4f21]
  - @enduragent/coach-contract@0.3.0
  - @enduragent/kernel@0.2.0
  - @enduragent/i18n@0.4.0

## 0.1.0

### Minor Changes

- 0eb83f7: User-facing: When your OpenRouter account runs out of credits, Chat now says so and offers an Add credits button that opens OpenRouter's credits page. Your message stays in Chat, so you can send it again once you have added credits.

  Core classifies an HTTP 402, or OpenRouter's mid-stream `{ code: 402 }` error part, as the new `payment_required` failure ahead of the message-text heuristics. The engine turns it into the new `openrouter-credits` error kind only when the chat model runs on OpenRouter; a 402 from any other provider, and Telegram and the terminal, keep the generic message. The turn is not retried. Chat shows the message under the kept athlete message with Retry, and Add credits calls the existing main-process `openOpenRouterPage("credits")` bridge, so the renderer never builds a URL. The kind lives only on the in-memory turn, so after a relaunch the failed message shows the usual Retry without the credits text.

### Patch Changes

- 0992b39: User-facing: Plan workouts that the app puts on your intervals.icu calendar no longer pile up as extra copies each time the app checks the calendar. Workouts with steps now show those steps and their training load in intervals.icu. Copies made by earlier versions stay on your calendar.

  intervals.icu replaces a client's `uid` with its own, so the calendar mirror could never find the events it had made: it created them again on every run and never verified. The mirror now marks its events with `external_id`, which intervals.icu keeps, and no longer sends `upsertOnUid`. It sends only the description, because intervals.icu keeps a client `workout_doc` as is and then cannot read it.

  The reconciler and the outside-edit check no longer compare `workout_doc`, nor the duration of a described workout, since intervals.icu derives both from the description. Adopting an outside edit no longer copies intervals.icu's `workout_doc` into the Plan. Plan calendar events stay outside the chat workout tools, now that their `external_id` is visible. Events made by earlier versions are not recognised or removed.

- Updated dependencies [b0c88aa]
- Updated dependencies [0eb83f7]
- Updated dependencies [78ecb9c]
  - @enduragent/i18n@0.3.0
  - @enduragent/coach-contract@0.2.0

## 0.0.9

### Patch Changes

- Updated dependencies [2fd6f2e]
  - @enduragent/coach-contract@0.1.7
  - @enduragent/kernel@0.1.4
  - @enduragent/i18n@0.2.5

## 0.0.8

### Patch Changes

- 12d83db: Bump `@modelcontextprotocol/sdk` from 1.30.0 to 1.32.1 to clear GHSA-6qxp-vccf-f47h (CVE-2026-104850). The advisory covers the SDK's OAuth client, which no Enduragent code uses: the engine runs an MCP server with its own bearer-token check, and `@anthropic-ai/claude-agent-sdk` imports only the server and type modules. The bump keeps installs of `cycling-coach` off the vulnerable range.
- Updated dependencies [29e7393]
- Updated dependencies [2f95252]
  - @enduragent/i18n@0.2.4
  - @enduragent/coach-contract@0.1.6

## 0.0.7

### Patch Changes

- aae19b5: User-facing: The coach now tells a fatigue score you log apart from your training-load fatigue when it looks up wellness straight from intervals.icu.
  User-facing: The coach's wellness lookup now includes fitness and weekly fitness change for synced days.
  User-facing: The coach now says when some wellness days could not be read.

  `decodeWellnessRow` moves the score intervals.icu sends under `fatigue` to `subjectiveFatigue`, renames the load averages, and parses the day. It rejects a row that already carries a coach-only key, a row that still holds a platform load key after the renames, a score that is not a whole number, and a load average that is not a number. The live reader decodes each row, so `intervals_fetch_wellness` and the athlete snapshot read coach words in live mode. A row that cannot be decoded is skipped with a `notice` that names the first unreadable wellness field of each skipped day. A day skipped for a platform load key or for not being an object is counted but not named; when none can be decoded the read fails with `wellness_unreadable`. Stored days are unchanged, but the tool's key list now passes `fitness` and `weeklyFitnessChange` for them. Capture, projection and the legacy sync still use the rename and parse pair. Second of six changes for #1130.

- Updated dependencies [1cb7f32]
- Updated dependencies [d4be2cf]
- Updated dependencies [1e3c8f9]
- Updated dependencies [aae19b5]
  - @enduragent/i18n@0.2.3
  - @enduragent/kernel@0.1.3

## 0.0.6

### Patch Changes

- 514f5f9: User-facing: Model limits, image support, and usage costs now remain consistent while Enduragent refreshes its model information.
- 600295a: User-facing: The npm coach now starts the same 24-hour model-list refresh that desktop already runs, so Setup and Chat stay on one list.
- Updated dependencies [922c4ad]
  - @enduragent/coach-contract@0.1.5
  - @enduragent/i18n@0.2.2

## 0.0.5

### Patch Changes

- Updated dependencies [a372f86]
  - @enduragent/coach-contract@0.1.4
  - @enduragent/i18n@0.2.1

## 0.0.4

### Patch Changes

- 2354437: User-facing: Attached PDFs are read in full up to the size limit instead of half, and the coach is told plainly when a document was cut.
- 5a9f738: User-facing: Replies now appear word by word while the coach is still writing, on ChatGPT sign-in as well as API keys.
- 5ecffcc: Route fixed Telegram, terminal, and coach messages through the shared English catalog and preserve message descriptors alongside existing wire text.

  User-facing: The Telegram bot, the terminal setup, and the coach's fixed replies now use your language, and the terminal setup asks for your language when your computer's language is not one it speaks.

- c090b3e: User-facing: Saving your conversation to memory is faster and cheaper because the coach only reviews what is new since the last save.
- f09f4e4: User-facing: The coach already knows your profile and today's wellness when you start typing, so replies come faster and cost less.
- ae70f69: User-facing: If ChatGPT is still looking something up, a slow reply can retry instead of stopping on the first words. A memory save that fails during a long chat is retried after you reopen the app. Garmin labels stay on the facts they belong to.
- aff777d: User-facing: When you ask the coach about something you told it before, it finds the exact note and shows your most recent notes first.
- 074740b: User-facing: Long conversations cost less on API-key providers because earlier messages are reused from cache instead of being resent.
- f767b66: User-facing: If you close the app right after the first chat of the day, what you told the coach is still saved to memory the next time you open it.
- 7972d4c: User-facing: Deep ride reviews load faster because the coach no longer downloads thousands of second-by-second data points it was told not to use.
- b30d963: User-facing: Long conversations recover from slow replies more reliably, and the app no longer pauses to tidy its log on every line it writes.
- Updated dependencies [5ecffcc]
- Updated dependencies [e62bd9b]
- Updated dependencies [a30364f]
- Updated dependencies [9c07855]
- Updated dependencies [1f41fe7]
- Updated dependencies [602dd8c]
- Updated dependencies [3e9e0e4]
- Updated dependencies [b30d963]
  - @enduragent/i18n@0.2.0
  - @enduragent/coach-contract@0.1.3
  - @enduragent/kernel@0.1.2

## 0.0.3

### Patch Changes

- 09c5ca3: Refresh runtime dependencies, including XML parser security fixes and desktop updater compatibility updates.

  User-facing: This update improves the safety of imported files and refreshes the libraries used for coaching and app updates.

- 2d0128c: Add the privileged Chat attachment-admission contract and durable queued-Message attachment identities.
- b38ae00: User-facing: Coach answers can now offer a safe Continue in Plan card, resolve Workout date conflicts, retry failed handoffs without duplicates, and recover a Proposal when a local Plan save fails.

  Chat keeps typed Plan handoffs with their transcript turn, while Plan protects athlete-created Workouts and requires review before applying a new date or replacing a coach-owned Workout.

- 8c20aef: User-facing: Workout handoffs from Chat now open the same reviewable Plan Proposal after retries or relaunch, while Draft and Plan-creation requests continue in their exact Plan conversation.

  Planning stores the destination artifact and request relation together, preserves date conflicts for review, and keeps delivery retryable when destination intake is temporarily unavailable.

- dc24ae3: User-facing: Applying or rejecting a Chat-originated Plan Proposal now records the matching Chat result atomically, so relaunch cannot show a stale or contradictory handoff.

  Planning keeps revised Proposals attached to their originating request, rolls back the complete Plan change when terminal-result storage fails, and leaves calendar mirroring separate from local success.

- 1e07590: User-facing: Queued messages with only an attachment now keep that attachment when retried after reopening Chat.
- f191262: User-facing: After a long conversation is condensed, the coach no longer re-reads the same condensed notes twice on every message that day.
- 9d86d76: User-facing: The coach answers first and saves notes to memory afterwards, so the first message of the day and long conversations no longer wait on housekeeping.
- 3627ecd: Retain unsummarized conversation history after compaction failures and stop when it cannot safely fit.

  User-facing: If a conversation summary fails, the coach keeps the original context or asks you to try again instead of silently forgetting earlier goals and corrections.

- 2a2c852: User-facing: The usage log now counts cached tokens once, so the cost it shows for API-key providers matches what the provider bills.
- 3077144: User-facing: Your coach can remember decisions as you share them without saving duplicates, and find earlier versions of your stored information. Memory reads avoid repeating the athlete details already shown to your coach.
- c507634: End an active Plan locally before removing tomorrow-onward Plan-owned Intervals workouts, with durable retry and verify-only recovery that preserves today and athlete-created events.
- e649a25: Add display-only Estimated CP from two eligible recent measured-power efforts, including stale and unavailable states, an explanatory tooltip, evidence and route-assumption drawers, and strict isolation from FTP and Plan mutations.
- f6cacbb: Add forward-only race-readiness projections, explicit unavailable and changed-assumption states, refresh recovery, and taper safety refusal without mutating the active Plan.
- b02a1e8: User-facing: Plans now end automatically after their final date and let athletes record the race as Completed or Not completed without changing their saved Plan.
- b87174d: Replace an active Plan atomically while preserving today, verify tomorrow-onward cleanup of the old Plan before writing the replacement’s next seven days, and keep failures recoverable after relaunch.
- 3ad0c39: Show every active Plan week with phase, purpose, status, and planned time, plus a complete authoritative race-week schedule with separate training, race, and total accounting.
- a52086c: Add Plan-scoped settings with immediate persistence and safely auto-apply eligible future workout duration reductions.
- 6546ba5: User-facing: Active Plans can now show one automatic, score-free review of the latest completed week after a successful sync.
- 1594b20: Retire prompt instructions written for earlier models: remove the completed memory-section migration clause from the flush prompt, drop two redundant conduct rules and a numeric bullet cap from the cycling soul, soften two shouting registers, and give plan_save a real tool contract. Also drop the retired `.ralph/` gitignore entry.
- 391ff3f: User-facing: The coach reads a shorter set of instructions on every message, so each reply costs a little less. Power is now called weighted avg power everywhere, and the coach no longer rejects realistic FTP values.
- a5a366f: User-facing: Stopping a Chat response or losing connection now keeps the interrupted message retryable and sends later queued messages once, in order.
- eba82b9: User-facing: Chat recovery now survives repeated connection losses without duplicating your message after relaunch, while preserving every partial and completed Coach response.
- 2567965: User-facing: Plan coach conversations now collect durable training inputs, show a reviewable summary, and create a complete structured Draft before anything can activate or reach the Intervals calendar.

  The Plan composer stays at the bottom, optional Race Course attachment lives inside it, and interrupted intake saves recover from the conversation after relaunch.

- a415177: Add the internal training-history contract, persisted coverage evidence, calendar-aware capture plan, and state composition wiring.
- 3627ecd: Prepare explicit Astra selection on the public OpenAI API while retaining existing default models and restricting unverified subscription transports.

  User-facing: You can explicitly choose Astra with an OpenAI API key. Existing model choices stay unchanged, and unavailable cost estimates are not shown as known prices.

- 63a0f54: User-facing: When the coach looks up your recent activities or wellness, it now reads only the fields it needs, so those checks cost fewer tokens and long date ranges no longer flood a reply.
- Updated dependencies [39902fa]
- Updated dependencies [09c5ca3]
- Updated dependencies [b2ddccb]
- Updated dependencies [2d0128c]
- Updated dependencies [b38ae00]
- Updated dependencies [66579e6]
- Updated dependencies [8c20aef]
- Updated dependencies [d6d960f]
- Updated dependencies [dc24ae3]
- Updated dependencies [2d09c46]
- Updated dependencies [68bf244]
- Updated dependencies [30ca87f]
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
- Updated dependencies [4018b25]
- Updated dependencies [f65201d]
  - @enduragent/coach-contract@0.1.2
  - @enduragent/kernel@0.1.1
  - @enduragent/i18n@0.1.2

## 0.0.2

### Patch Changes

- 61a8940: Added desktop PKCE sign-in, daemon-owned OAuth profile storage, and keyless runtime configuration for the ChatGPT subscription provider.
- 1977c1b: Added provider-reported OpenRouter costs and aggregate authenticated spend methods for the desktop client.
- 67369bb: Add an internal append-only transcript writer with a 262,144-byte serialized-record bound and conversation reset boundaries for durable Desktop capture. Renderer history and hydration are not exposed in this slice.
- 037a09a: Upgrade the Intervals.icu client to 0.3.1 and keep canonical managed activities separate from the snake_case Reference persistence boundary.
- 89a6522: Migrate managed calendar writes to the Intervals.icu client's canonical camelCase request contract.
- Updated dependencies [8ac6eec]
- Updated dependencies [4f99951]
- Updated dependencies [a6f259c]
- Updated dependencies [ec24061]
- Updated dependencies [d22fb9a]
- Updated dependencies [fc9ed36]
- Updated dependencies [5428c22]
- Updated dependencies [61a8940]
- Updated dependencies [78971cb]
- Updated dependencies [1977c1b]
- Updated dependencies [2e437f8]
- Updated dependencies [810b29e]
- Updated dependencies [0ab935f]
- Updated dependencies [42c6efa]
- Updated dependencies [517a34f]
- Updated dependencies [c122f29]
- Updated dependencies [111261c]
- Updated dependencies [4e996bc]
- Updated dependencies [66fc866]
- Updated dependencies [b8a8ef0]
- Updated dependencies [0b73876]
- Updated dependencies [00ee9f4]
- Updated dependencies [e09a645]
- Updated dependencies [68821e7]
- Updated dependencies [10c6d16]
- Updated dependencies [9a7961c]
- Updated dependencies [ded6067]
- Updated dependencies [67174e9]
- Updated dependencies [aebc383]
- Updated dependencies [336462d]
- Updated dependencies [fd9cd3a]
  - @enduragent/kernel@0.1.0
  - @enduragent/coach-contract@0.1.1
