# @enduragent/desktop-renderer

## 0.12.2

### Patch Changes

- Updated dependencies [faf3554]
  - @enduragent/i18n@0.5.10

## 0.12.1

### Patch Changes

- 5f0b0b7: Adds the Free Coach AI choice and sign-in states, still hidden in builds with no Google client ID: Free Coach first in the Setup card's quick choice, the full AI picker and the Settings Change menu, with the other lanes under Or use your own AI; the Google sign-in wait, failure, not-finished, paused and not-enough-credits results where the sign-in ran; Choose another AI opening the picker or the Change menu on the first own lane; and the keyless out-of-credits Setup view with its timeline receipts.
- 8815a85: Adds the Free Coach notices to Chat's one notice place, still hidden in builds with no Google client ID: low credits with Buy credits, out of credits with Buy credits and Choose another AI, signed in on another device with Sign in again and its Google wait, and Free Coach unavailable with Retry, Discard and Choose another AI. A Free Coach notice shows only while Free Coach is the selected AI or holds a message, and it never offers the OpenRouter Add credits or free-model fixes.
- a8279ef: Adds the base for Free Coach, an optional AI lane with free starter credits for Google sign-in, with nothing wired into the screen yet. The provider value `enduragent-free` is valid in every provider list, the saved chat queue and the usage events; the Free Coach record, view, chat action and change have contracts; core has a client for the Credits service's catalog, grant and erase routes; the engine sends Free Coach turns to OpenRouter with zero data retention, no data collection, the lowest price and a capped reply size; the usage catalog has the five Free Coach events; and the coach process lets the window send only the Free Coach focus event.
- 209d177: Finishes the English Free Coach copy before translation, still hidden in builds with no Google client ID. Removes the unused Google step line from the delete flow. The new Free Coach tips show only their text, with no bold title. Opening the Settings delete confirmation clears a leftover sign-in result. The no-credits result names the lane the AI row shows, such as API key. At 1 or 2 credits the Chat receipt says there are not enough free credits for a reply. The Telegram Free Coach answers take the product name from code and use typographic apostrophes. The 16 glossaries keep "Free Coach" as a fixed name, and the renderer reads it from one place.
- d312b93: Adds the main-process side of Free Coach, still hidden in builds with no Google client ID: the Google loopback sign-in, the Credits grant, catalog and erase calls, an encrypted key slot that Settings does not list, sign out, account delete, the switch to another AI, and the IPC and preload bridge that the window will use. Free Coach requests never get the OpenRouter free route, and a credential store reset reports the lost key.
- 743afb4: Free Coach reads its model data from the same OpenRouter address it sends chat to, so a test run against a local OpenRouter never reaches the real host. Closing the Buy credits message in Settings puts focus back on Buy credits. Free Coach is still hidden in builds with no Google client ID.
- 2ccbe02: Adds the Free Coach Settings row, the Enduragent account entry in Settings › Privacy and the account delete flow, still hidden in builds with no Google client ID. The row shows whole credits left and has Buy credits, Switch AI, Sign out and Delete Enduragent account, with Sign in again when Free Coach is signed in on another device. Privacy offers the delete when this computer used Free Coach before and lists the Free Coach usage events. The Coach section names Free Coach as the route with no model picker. The delete's Google step can open its sign-in page again from the window.
- 60bc185: Chat's AI status line no longer names Free Coach for a moment after the athlete connects another AI from the used-up credits notice, and the line for the new AI now sits at the switch instead of above the Free Coach replies.
- cd039b4: Adds the window base for Free Coach, still hidden in builds with no Google client ID: the window's Free Coach state joined from the Chat feed and the sign-in, sign-out and delete answers, the focus check while Free Coach is the AI, the Buy credits message, the one Google sign-in wait, and the English Free Coach copy. The window never reports a Free Coach connection itself, and records a Buy credits press only when usage data is on. The AI lane menu moved out of the AI row with no change.
- Updated dependencies [9a40e82]
- Updated dependencies [a8279ef]
- Updated dependencies [209d177]
- Updated dependencies [d312b93]
- Updated dependencies [2ccbe02]
- Updated dependencies [74a5483]
- Updated dependencies [cd039b4]
  - @enduragent/coach-contract@0.7.1
  - @enduragent/i18n@0.5.9
  - @enduragent/coach-client@0.1.18

## 0.12.0

### Minor Changes

- 6ffb71c: User-facing: Calendar now shows the workouts the coach sent to intervals.icu, even with no Plan, and you can ask the coach about one or remove it.
  User-facing: When a day already has a Plan ride, the workout card lets you add the new workout alongside it or replace it.

  Release 2 of spec 004 (desktop Chat simplification): custom workouts in Calendar and the same-day choice on the workout card, translated into all 17 languages.

### Patch Changes

- Updated dependencies [6ffb71c]
  - @enduragent/coach-contract@0.7.0
  - @enduragent/coach-client@0.1.17
  - @enduragent/i18n@0.5.8

## 0.11.0

### Minor Changes

- d86d67a: User-facing: Chat is rebuilt. Send messages at any time, even while the coach replies; they wait in view and go in order.
  User-facing: Workouts, Plan changes and questions now appear as cards in the conversation, and nothing changes until you press a button.
  User-facing: Search, jump to a date and the / menu are gone from Chat.

  Release 1 of spec 004 (desktop Chat simplification). Removes the old Chat window, its queue and answer-box requests, the switch between the two Chats, the short-lived full form of `plan.list`, and the old Chat's texts from every catalog.

### Patch Changes

- d86d67a: User-facing: A new workout card, and its "Sent" line when you press Send, no longer show above your message for a moment while the Coach finishes its reply.
- d86d67a: User-facing: A ride you drop while another import or a sign-in is still running is now imported right after it, instead of being ignored.
- d86d67a: User-facing: Ride files dropped one after another now share one import line that counts every file, so a set-aside file no longer hides behind the next import, nor the next import behind it.
- d86d67a: User-facing: The Channels heading and a few small labels in Settings are now larger and easier to read.
  User-facing: The "Saving…" text in Settings and the text shown while a page loads are now darker and easier to read.

  The Telegram section's Channels heading now uses the shared Settings heading style (12 px, `--ink-2`, WCAG AA) instead of its own 11 px `--ink-3` copy. The palette names, the Telegram pairing expiry note and the restriction step numbers move from 10–11.5 px to 12 px. The page subtitle ("Saving…" in Settings) and the lazy-page loading text move from `--ink-3` to `--ink-2`.

- d86d67a: User-facing: The sidebar Sync label, the sync status line and the Settings section headings are darker and easier to read.
  User-facing: The sidebar note about blocked Strava rides is larger and easier to read.

  The sidebar Sync action, the sync detail line and Settings headings now use the `--ink-2` token (WCAG AA in light and dark), and the headings move from 11 px to the 12 px scale size. The Strava restriction label moves from 11 px to 12 px and from `--warn` to the app's AA amber text colour (`warn-ink`).

- Updated dependencies [d86d67a]
- Updated dependencies [d86d67a]
  - @enduragent/coach-contract@0.6.0
  - @enduragent/coach-client@0.1.16
  - @enduragent/i18n@0.5.7

## 0.10.0

### Minor Changes

- 855fb58: User-facing: When your AI key is rejected, has no credit, or can't use the chosen model, Coach says which and how to fix it, and keeps your message waiting.
  User-facing: The waiting message sends by itself once you switch AI or edit the key, also after you restart the app.

  ADR-0095 Slice 4. An auth, billing or model failure on a turn the model never accepted releases the queue claim and stores an `ai-failed` hold (error kind, provider, and a fingerprint of the AI access) on the chat queue file, instead of `retryRequired`. The hold clears when the access fingerprint changes, turns into `no-ai` when the AI is disconnected, and a billing hold is rechecked once when the athlete returns from adding credit. The classifier maps a provider's model 404, Anthropic's low-credit 400 and `insufficient_quota` to the right kind. `coach_reply_finished` gains `error_kind` on failed replies.

- 3f2963d: User-facing: When your OpenRouter account has no credits, or your credits run out, Coach offers OpenRouter's free model and keeps your message waiting until you choose.
  User-facing: After you choose the free model, a quiet note says so and offers Add credits; if OpenRouter's privacy settings block free models, Coach says how to allow them.

  ADR-0095 Slice 5. `decideOpenRouterFreeRoute` now offers the free model to a paid account whose credits ran out (Option A) and takes the stored consent with the credit status it was given under, so only a never-paid account buying credits ends it. Main stores that consent per OpenRouter key (a key fingerprint in `openrouter-free-route.json` in the app's user data), forgets it on a new key, a disconnect, or a return from the credits page for an account that had paid before, and sends a non-persisted `free_route` flag on every runtime configuration. The daemon routes the chat, summary and memory models through `openrouter/free` only while that flag is set, which also changes the AI access fingerprint so a held billing message is released. The renderer re-reads the credit status at start and on every window focus while OpenRouter is the active AI. `free_model_offered` and `free_model_used` now have emitters.

- b2b2067: User-facing: Enduragent now shares anonymous usage data from first launch without a separate popup, with a short note in the Setup card. You can turn it off any time in Settings › Privacy.

  ADR-0095 Slice 2. Removes the desktop usage notice card, setup notice, undo bar, and in-memory hold so desktop usage events send from first launch. Adds a muted usage line with "What we send" and "Turn off in Settings" links to the Coach Setup card footer when sharing is active, focuses Settings › Privacy when opened from that link, keeps existing v1 `usage-events.json` files readable while writing `noticeAcknowledged: true` for older readers, trims unused i18n keys, and updates `guides/privacy.md`.

- 38f3380: User-facing: A message you send before choosing an AI now waits in Coach with a note, and sends by itself once you connect an AI.
  User-facing: While the coach writes, Coach now says "Coach is replying…".

  ADR-0095 Slice 3. The daemon chat queue gets a typed `no-ai` hold (queue file v3, reads v2), refuses to claim or call a model while no AI is saved, and clears the hold and sends once an AI is configured. `message_sent` moves from the renderer's enqueue tap to the daemon, fired once per queued message at its first accepted turn and recorded as `sentRecorded` so Retry and restart never count it twice. The Coach timeline shows the waiting message with a local ai-needed card (Boards 3, 3b, 3c), and the Setup card's Coach AI row points to it so there is one place to choose an AI.

### Patch Changes

- 19fa38b: User-facing: Once an AI is connected, an empty Coach shows a few questions to try, and one click sends one.
  User-facing: While your first rides sync, Coach's Training context and the sidebar say "Syncing rides…"; with no training data, the sidebar says "No training data yet".
  User-facing: With no AI, Activity review asks you to choose one for the coach's verdict, and Choose AI takes you to where you choose it in Coach.
  User-facing: With no AI, the Plan limits step says to choose one below to turn typed limits into chips; Skip still builds your Plan.

  ADR-0095 Slice 6 (Boards 6a, 6b, 7a, 7b). `coachSetupView` gains `starters` (with-rides once training data is connected, without-rides before, only for an empty conversation with a saved AI and nothing waiting). `StarterPrompts` sends through the composer's `chatActions.submit`, so a starter joins the chat queue. "Syncing rides…" reads the existing first-sync state. Choose AI is a one-shot store request, stored only while `coachSetupView().chooser` names a surface, and only that surface takes it: the Setup row opens the Board 2 picker, and the ai-needed reply scrolls into view and focuses its first AI choice. The limits line shows only while a chooser is on screen, and has no button of its own. Activity review re-reads the shown ride's review when an AI turns ready. The old `activity.review.verdict.noModel` copy leaves every catalog.

- Updated dependencies [855fb58]
- Updated dependencies [3f2963d]
- Updated dependencies [19fa38b]
- Updated dependencies [c7919bc]
- Updated dependencies [38f3380]
  - @enduragent/coach-contract@0.5.0
  - @enduragent/i18n@0.5.6
  - @enduragent/coach-client@0.1.15

## 0.9.0

### Minor Changes

- 68b8693: User-facing: Enduragent now opens straight on Coach. You can type, browse Calendar and Activity review, and set up your AI and rides from a card in the conversation.

  ADR-0095 Slice 1. Deletes the full-screen setup gate; the language screen is the only gate. Setup status is checking, loaded or unavailable and never blocks the shell. The chat controller's single readiness check splits into "can type" (language picked) and "can drain" (setup loaded and an AI ready), so a message typed with no AI waits in the queue and sends once an AI connects. One selector (`coachSetupView`) decides the Setup card, the rides chip and the connection receipts. The Setup card's Coach AI row opens a picker (Claude Code when found, OpenRouter, ChatGPT, or an API key); Settings keeps its own setup panel, with placement-suffixed ids and drafts. First sync now starts when training data first connects.

### Patch Changes

- c14b8df: User-facing: You can now remove queued messages in Coach before connecting an AI.

  `QueuedMessages` gated the Remove button on `setupReady` instead of `canType`, leaving queued messages unremovable before AI setup completed and racing initial setup settlement in `chat-queue-relaunch.integration.test.ts`.

- 14305b9: User-facing: Coach retry, decision, and AI-backed plan controls now stay disabled until an AI is connected instead of failing or doing nothing on click, while local queue removal, discard, and skip keep working without an AI.

  Fixes the remaining ADR-0095 Slice 1 readiness gate mismatches across Coach UI and controller: disables `Retry message` (`Notice`, `Transcript`), Coach Decision answers and saved-choice retry (`CoachDecisionPanel`, `controller`), and AI-backed Plan Change / Plan Creation limit translation (`PlanChangeCards`, `AnswerCheckCard`, `LimitsStep`, `controller`) when `setupReady` is false; clears the idle recovering spinner for pending saved choices waiting for AI; enforces `setupReady => canType` and keeps failed first-launch language saves in store state; and retries failed chat launch probes on daemon recovery when no AI is configured.

## 0.8.1

### Patch Changes

- 89312c9: User-facing: The Calendar keeps an opened workout clear of the right edge, and week buttons pause while a panel fills the page.

  Chat QA #19b. The week grid keeps the opened workout 24 px clear of the edge fade, the pinned Training Week column gets a right divider, Set FTP docks from a 900 px Calendar page, full-width sheet content stops at 560 px, and Previous week, Today and Next week are disabled while a sheet fills the page.

- babd82e: User-facing: Calendar side panels now sit beside your week on wider windows; scroll sideways to see later days.

  Chat QA #19. The Approve, Workout, Changed in intervals.icu, Plan details and Set FTP sheets dock beside the week grid when the Calendar page is wide enough (container query on the page), and cover the page below that width. The week grid scrolls sideways inside its region with a sticky Training Week column and an edge fade, and keeps the opened workout in view.

- 4a90592: User-facing: The Coach message box now grows as you type, and Send stays off until there is something to send. Adding a 6th file now says the limit is 5 files per message and no longer blocks sending the other 5.

  The composer textarea uses `field-sizing: content` within its 40–140px bounds. Send is disabled for a blank draft with no file. Terminal admission rejections no longer block Send; only `selected` and `admitting` admissions do. Desktop main reports picked or dropped files past the 5-file limit as `message_limit` rows (up to 20 selected files per pick or drop). Unsupported-file and limit rows name the file in plain copy, the formats list sits in an info tooltip and omits images when the model cannot view them, near-zero durations show "—", and file-type icons use `--ink-2` on `--sunk`.

- 5dbf398: User-facing: Coach chat no longer gets stuck on "Loading earlier messages…", and scrolling up loads older messages even while the coach checks for new ones.

  Fixes AH-4 and AH-5 of `verify-desktop-chat-attachments-hydration`. The timeline hydrator's `load()` frees its single-flight task before it publishes, so the `ChatView` fill effect that runs inside the ready publish starts the next page, and `loadEarlier()` waits for the background `loadNewer()` poll instead of getting the poll's task back.

- 87f615c: User-facing: Coach chat now scrolls new coach cards and your sent messages into view, and stays at the newest message after you visit another page.

  The timeline hydrator's background `loadNewer()` poll now publishes change `"newer"` instead of `"append"`, so the scroll anchor follows it while the athlete is at the bottom. The anchor remembers whether the athlete follows the newest message across hidden views, snaps to the bottom when the athlete sends a message, keeps the bottom in view when the composer grows, and anchors prepends to real timeline rows.

- ea1a389: User-facing: Coach replies now show bullets, numbers and clearly marked links, and they stay formatted while the coach is still typing, so the reply no longer jumps when it finishes.

  Coach reply lists get `disc` and `decimal` markers in `--ink-2`, and links use `--brand` with an underline. The stream buffer paints through `renderCoachMarkdown` at most once per animation frame and holds back a trailing block marker with no content yet, so the streamed DOM matches the finished reply.

- 7f147ae: User-facing: In Coach chat, the "Response stopped" notice now sits right above the message box, its button says Dismiss, and Plan Change notices go away once you send your next message. The attached-file list no longer covers the conversation, "Jump to latest" no longer hides messages, and Coach shows one "Open Calendar" button.

  The renderer moves the chat `Notice` from the pinned row into `.composer-wrap`, gates `PlanChangeNotice` in `ChatView` until the next sent or queued athlete message (the paused notice stays), caps `.composer-adjacent` at `min(40vh, 320px)`, centres the Jump to latest pill on the composer border, removes the Training context panel's duplicate Open Calendar button, makes the compact context drawer one full-height `surface-2` surface, and returns focus to Delete history… when its dialog closes.

- 2f41c8c: User-facing: Plan cards in Coach chat now say plainly what each step does. Enter sends your Plan change answer, weeks that don't change fold into one line, and each history card says what happened.

  Plan creation no longer blames intervals.icu for missing rides when it isn't connected, and the Draft footer matches the Activate dialog. The interim check button reads "See changes", and the Evidence panel closes once a change leaves Pending.

- 4700374: User-facing: After you delete everything in Settings, the first message you send to the coach now shows up and gets an answer.

  Fixes TQ-6 and TQ-7 of `verify-desktop-chat-turn-queue`. The `history-erased` reducer forgets `queueRevision`, so the queue revision that restarts at 0 after Delete everything is accepted. `ConversationStore.getChatQueue()` is now a plain read, so the Delete history busy check never settles a running turn's queue claim; the engine reconciles through the new `reconcileChatQueue()` port instead.

- df8e98b: User-facing: After you stop a reply and press Retry, the new reply replaces the stopped one, so the answer no longer shows twice, even after a restart.

  The timeline keeps every attempt of a retried turn but marks a stopped attempt `retried` once a later attempt of the same turn is saved. Chat, the coach's context and the memory flush leave marked attempts out, and a retry's prompt no longer repeats the stopped attempt.

- 2d41bb7: User-facing: Until intervals.icu is connected, /sync stays in the Coach command menu but is greyed out and says to connect intervals.icu in Settings first.

  `filterSlashCommands` takes an `intervalsConnected` context and marks `/sync` disabled with `chat.commands.syncNeedsConnection` as its detail. The arrow keys, pointer, Tab and Enter skip a disabled row, and the composer sets no active option when every match is disabled.

- 4be2831: User-facing: Messages that start with a slash, like /status, now reach your coach when it runs on your Claude subscription, which needs Claude Code 2.1.248 or later. The chat command menu no longer lists /review; review a ride from its Activity review or Ride debrief card.

  The Claude Code CLI ran a leading-slash message as its own command: /status got a canned "isn't available in this environment" reply and /review ran its code-review skill, which called Bash, Read, Glob and Grep in the coach workspace. `buildQueryOptions` now sets `verbatimPrompts` and `--disable-slash-commands`, and `CLAUDE_CLI_VERSION_FLOOR` moves from 2.1.220 to 2.1.248, the first CLI that honours `verbatimPrompts`. Telegram and the CLI keep their /review command.

- 43d3fe0: User-facing: Deleting older chat history no longer leaves a coach choice spinning with no Retry; the coach goes on with the choice you saved.

  Fixes CD-5 of `verify-desktop-chat-coach-decisions`. `historyErased()` waits for any decision action to finish, re-reads the decision, and resumes a saved choice that is still pending, like app start and Retry do.

- aad7b39: User-facing: Delete history now also removes Plan Change cards and their Undo from Coach, and they stay gone after a restart. Your Plan on the Calendar does not change.

  Fixes chat QA finding 27 (2026-12-08):

  - `plan.list` reports `conversationErasedChangeIds`: the active Plan's Changes that were settled (applied, cancelled, superseded or stale) before the conversation erasure cut-off on disk. `readErasedBeforeMs` takes the latest cut-off across every `coach_timeline_erasure` row; Delete everything covers up to the moment it ran.
  - Coach drops those Changes' cards and receipts. A Change still pending at the erase stays, even once it is applied later. The Plan keeps every Change, so supporting events, Undo context and the Calendar are unchanged.
  - After a delete, the renderer clears the stale Plan Change notice, error and focus request, and rereads the Plan library alongside `historyErased()`.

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
- Updated dependencies [aad7b39]
- Updated dependencies [984e2ee]
- Updated dependencies [937796e]
  - @enduragent/i18n@0.5.5
  - @enduragent/coach-contract@0.4.4
  - @enduragent/coach-client@0.1.14

## 0.8.0

### Minor Changes

- a2e63fb: User-facing: Making a new Plan now takes three steps and shows the Plan as you go.

  ADR-0094 slice 3. The Coach page's Plan creation card asks for a Goal, your usual week and anything to plan around, then shows a live Draft with chips for start date, hours, ride days, longest ride and FTP, quick changes, Discard and Activate Plan. The composer stays open during Plan creation. Two new usage events, `plan_creation_step_reached` and `plan_creation_week_accepted`, are listed on the privacy page and in `guides/privacy.md`; `plan_created` is counted only when a Plan is activated.

### Patch Changes

- 5f34b2b: User-facing: The coach now tells you on the Coach page when you missed yesterday's workout, with buttons to move, drop or swap it. On the first day of a new Training Week, a week review shows last week's workouts, time, load and form with a short note and next week's main workouts. If intervals.icu stops syncing or stops accepting your sign-in, a card says so and offers Sync now or Sign in again, and it turns into a one-line note once syncing works again.

  ADR-0093 slice 5b. After each sync the daemon posts the sync-problem card or its `synced-again` receipt, then the week review (written by the new week-review prompt, with a plain fallback) and the missed-workout card. Morning checks and missed-workout cards left unanswered collapse to one line once their day ends.

- 697d52b: User-facing: The coach now speaks first on the Coach page. After a ride syncs, a ride debrief shows its load, power and heart rate with a short note and a button to open the Activity review. On a day with a planned workout, a morning check shows your HRV, sleep, form and resting heart rate: Ride as planned answers it, and Make it easier puts a request in the message box for you to send. A change to one workout now shows as a short card with Approve and Not now, and each answered card shrinks to a one-line note.

  ADR-0093 slice 5a. The daemon posts `card` entries to the SQLite timeline (migration 049 records synced ride verdicts, at most three a day) and the new `answerCoachCard` call resolves them without a model turn. The renderer reads new entries after each sync, after each answer, on opening the Coach page and every 15 seconds while it is open.

- 11e4f88: User-facing: You can search your whole conversation with the coach. Press ⌘F (Ctrl+F on Windows) or the search button on the Coach page, type a few words, and move between matches with Enter or the arrows; each match is highlighted where it was said, however far back. The calendar button next to it jumps to any day you talked with your coach. The coach can now look up what you said earlier too.

  ADR-0093 slice 3. Migration 048 adds a contentless FTS5 index of the desktop timeline, filled in the same transaction as each entry and backfilled once; erased entries are never returned. New daemon calls `searchTimeline` and `listTimelineDays` reach the renderer through main and preload. The renderer can load a window around a match or a day and load newer pages below it. The engine gains a read-only `conversation_search` tool for the desktop chat; it answers "unavailable" in other chats.

- d0bda49: User-facing: The Coach page now holds your whole conversation in one timeline. Scroll up to reach your first message, with a divider for each day and each Training Week. Past chats is gone: your earlier conversations now sit in the same timeline. Settings › Conversation & time shows how many messages are kept on this computer and lets you delete history older than 90 days, older than a year, or all of it.

  ADR-0093 slice 2. The renderer reads `getTimelinePage` from the daemon's SQLite timeline and loads earlier pages as the athlete scrolls up. The new `getConversationHistory` call counts the saved messages for Settings. The archive calls, the Past chats page and its `archive` usage event are removed.

- e97f0df: User-facing: Life happened on today's workout is steadier. An action no longer closes or puts its error on a popover you opened while it ran. A tap no longer drops, brings back or replaces a change you are discussing in Main Chat, and Keep it easy no longer comes back after Undo. Once today's ride syncs, Life happened is over for today: no options, result line or Undo. In a Flexible Plan, choosing another workout for today ends Life happened for the earlier tap, so Undo can no longer put a second workout on today.

  Fixes LH-1 to LH-8 from the `verify-calendar-life-happened` skill. The renderer's `run()` ends on the popover it started from and I feel better waits while a Today action runs. A tap reads and proposes Main Chat's change again inside its own transaction, and refuses with `plan-change-refused` when it would need the intervals.icu confirm while Main Chat's change is pending. `reproposable()` leaves out Keep it easy and I feel better. A ride for today ends Life happened for today, with or without a tap, and refuses an approved tap confirm; another Plan workout on today after a tap ends it too.

- b7f362c: User-facing: Today's workout on the Calendar has Life happened: cut it to 45 minutes, skip it, or say you are tired or sick and keep the next days easy until you feel better. Each change goes to intervals.icu at once and has one-tap Undo, and Main Chat shows a one-line receipt for it.

  ADR-0094 slice 4. Tapping today's Active Plan workout opens the Life happened popover (Workout details opens the sheet the card opened before). A tap applies through the `plan.calendar` `life-happened` action; a workout edited in intervals.icu asks first and approves with replace-edits. Keep it easy and I feel better go through `plan_change.preview` and `plan_change.apply`. New usage events `life_happened_applied`, `life_happened_undone` and `keep_it_easy_decided` are listed in Settings › Privacy and in the privacy guide.

- 196cd9e: User-facing: Your conversation with the coach now keeps going from day to day. It no longer starts over each morning, so the coach still has yesterday's talk. New chat and Settings › Reset conversation are gone, and the Chat page is now called Coach.

  ADR-0093 slice 1. The engine skips the stale-reset branch for chat id `desktop`; Telegram and the terminal app still reset daily. The daemon no longer lets the renderer call `resetSession` or `hasSession`. The renderer loses New chat, its dialog, Settings › Danger, the desktop `/start`, the session probe and every reset state. The desktop stops sending `conversation_started`; the Telegram bot the app runs still sends it, so the in-app privacy list now names it under the bot. Past chats stays and still lists conversations archived before this release.

- f3f5d91: User-facing: Plan creation no longer leaves a stuck Activate dialog, mixes up your limits when the card changes while they are read, keeps saving answers after the coach rejects one, or brings back a Plan you discarded. You can't change a step or discard while your typed limits are being read, and /plan does nothing while a Plan creation dialog or a Plan change check is open.

  Fixes all six findings of `verify-desktop-chat-plan-creation`. `openActivate()` re-checks the draft after `plan.list`, `readLimits()` drops a reply for a replaced Limits editor, `drainCommands()` clears the queue on a rejected command, `install()` forgets a lost `startCommandId`, `edit()` and `openDiscard()` refuse while a write or a limits read is in flight, and `openPlanCreation()` refuses while `planCreationFlow.blocksWork()` or `pendingChangeCheck()` is set.

- 827a43b: User-facing: Plan creation now shows a ride-time limit under an hour in minutes, like 45 min, instead of 0 h 45. A longest ride under an hour from your intervals.icu history reads the same way.

  Plan creation's `hours()` text helper returns the shared `chat.card.duration.minutes` message below 60 minutes. Limit chips, the Draft's Limits answer and the usual week's history lines all use it; no catalog changes.

- 5eb46b2: User-facing: Helper text across the desktop app is now one short, plain sentence. Extra detail, such as what happens when you replace or end a Plan, sits behind an ⓘ button you can hover, click, or reach with the keyboard.

  User-facing: The Telegram color palette in Settings is now called Sky Blue. Its colors and your choice stay the same.

  Rewrites 86 desktop strings and adds 8 ⓘ strings in all 17 catalogs, and moves to `@enduragent/ui` 0.4.0, whose `InfoTooltip` replaces the onboarding-only `InfoTip`. `pnpm check:ui-copy` now runs in `pnpm check` and fails a desktop string with more than two sentences, more than 160 characters, a sentence over 18 words, or an engineering word such as "Change Set". The rules are in `guides/ui-copy-standard.md`.

- Updated dependencies [5f34b2b]
- Updated dependencies [697d52b]
- Updated dependencies [11e4f88]
- Updated dependencies [d0bda49]
- Updated dependencies [b7f362c]
- Updated dependencies [196cd9e]
- Updated dependencies [aa79180]
- Updated dependencies [5eb46b2]
- Updated dependencies [7a187e0]
  - @enduragent/coach-contract@0.4.3
  - @enduragent/i18n@0.5.4
  - @enduragent/coach-client@0.1.13

## 0.7.3

### Patch Changes

- e1752b6: User-facing: Enduragent on your computer now sends anonymous usage data, like which pages you open, and tells you so once in setup or above Chat. It never sends your messages, Plan, rides or keys, and you can turn it off any time in Settings › Privacy.

  Wires ADR-0091 usage events into the desktop app. Main owns the notice state, records `app_opened`, validates every renderer event against an allowlist and the catalog schemas, and passes the resolved endpoint to the coach process, which records `coach_reply_finished` per turn as `desktop` or `telegram-desktop`. The renderer records page, connection, conversation, Plan and Activity review events, plus `telegram_bot_connected` when Settings › Telegram saves a bot token, `telegram_paired` when a pending pairing code turns into a paired user (once per code) and `telegram_disconnected` when Remove deletes the bot (the on/off switch is not a disconnect), shows the setup line, the one-time notice card with an 8-second Undo, and the new Settings › Privacy section with a switch that locks off under `ENDURAGENT_TELEMETRY=0`, `DO_NOT_TRACK=1` or CI. Nothing is sent before the notice is answered or closed, and held events are dropped when sharing turns off. With `ENDURAGENT_NO_USAGE_PING=1` the off lines say the daily check-in is off too instead of claiming one. Unofficial builds, tests and dev runs send nothing unless a loopback fixture endpoint is set. Settings › Privacy's What we send list names the Telegram counts (connecting, pairing or removing a bot, and which bot commands are used, never what follows them), matching the privacy guide.

- 8580524: User-facing: If the connection drops during the sync that starts after you confirm an FTP, Enduragent now checks that sync again by itself once it reconnects, so Training and the sidebar catch up without pressing Sync now.

  The sync coordinator's quiet run is now one union (`none`, `started`, `interrupted`). A quiet sync that ends indeterminate still shows what the sidebar showed before it, and is now marked interrupted, so the next connection asks the coach again quietly, on the same waits as the re-ask after a shown dropped-connection failure. A quiet sync the coach answered with a failure is not asked again, and any new sync clears the mark.

- a33dc8f: User-facing: While Plan creation holds Chat, Retry on a message that didn't go through is now shown as unavailable, with a line that says what to do: finish the Plan questions or choose Later, or finish checking your Plan answer. Before, Retry looked ready but did nothing.

  The chat surface gains `retryWaitsForPlan` (`"question" | "correction" | null`), computed in the chat view adapter from the same Plan creation lock that disables the composer, in the same order as the composer placeholder. The Retry button in the notice and the Retry icon on the failed message are disabled while it holds, and each shows `chat.notice.retryAfterPlanQuestions` or `chat.notice.retryAfterPlanCorrection`. The controller's refusal is unchanged.

- 0091c07: User-facing: While the coach works on a message you sent in Chat, the message now shows once, in the conversation. Before, it could also stay under "Queued messages" with a Remove button until the coach started answering.

  The drain's `submit` now carries the queue ids it is sending, and the Chat adapter hides those ids from the strip while that turn is streaming. A refused or failed send ends streaming, so the message shows under Queued messages again, as before. A send stopped before the coach starts still waits for its turn and then goes to retry, as before; it does not come back to Queued messages. The queue itself still drops the item only on `turn-start`.

- 7e25b6a: User-facing: Cycling Coach in the terminal and the Telegram bot now send anonymous usage counts, such as app opened or message sent, never your messages, Plan or rides. The bot also counts when a Telegram user is paired and which command an allowed user sends (`/status`, `/workout`, `/plan`, `/review`, `/sync`, `/feedback`, or "other" for any other command), never what follows the command. They say so when they start, and `ENDURAGENT_TELEMETRY=0` or `DO_NOT_TRACK=1` turns it off. The full list is in `guides/privacy.md`.

  Adds the ADR-0091 usage-event client. The event catalog and wire validation live in `@enduragent/coach-contract` and match the merged `events.enduragent.icu` Worker byte for byte (a vendored copy of the Worker runs in the contract test). `@enduragent/core` adds the env and CI gate, the hashed install ID, the sender (no retries, 5 s timeout, 429 pause), the desktop state file with an in-memory buffer until the notice is acknowledged, and the desktop-hosted bot recorder that follows that state. Only the bundled `cycling-coach` build (npm package and Docker image) posts to the official endpoint; source runs, tests and any process with `NODE_ENV=development|test` or `VITEST` send nothing unless a loopback fixture endpoint is set. Turning sharing off drops held, queued and in-flight events. The catalog also has the four Telegram events: `telegram_bot_connected` and `telegram_disconnected` (desktop surface only), `telegram_paired` (desktop and both bot surfaces) and `telegram_command_used` (both bot surfaces, with `command` limited to `TELEGRAM_COMMANDS`). Core counts commands inside the redelivery-dedupe middleware, after the access check, and the self-hosted bot sends `telegram_paired` when operator capture (in `setup` or at first start) or `add-sender` adds a Telegram user, showing the one-time usage notice first. The daily version check and the desktop heartbeat are unchanged and keep running when usage data is off. No desktop UI changes here; the desktop app does not send usage events yet.

- Updated dependencies [e1752b6]
- Updated dependencies [a33dc8f]
- Updated dependencies [7e25b6a]
  - @enduragent/i18n@0.5.3
  - @enduragent/coach-contract@0.4.2
  - @enduragent/coach-client@0.1.12

## 0.7.2

### Patch Changes

- d376ad6: User-facing: Before you sign in to intervals.icu, the app now says what it reads, what it writes, what it sends to the AI that powers your coach, and how to disconnect, with a link to the privacy policy.
  User-facing: The desktop app no longer syncs with a pasted intervals.icu API key. Sign in with intervals.icu once to keep syncing; your rides, Plans, reviews and notes stay on your computer.

  Desktop retires stored intervals.icu values that are not `intervals-oauth:` sign-ins: the credential vault keeps them stored with a new `retired` runtime state, never applies them to the Coach on launch, replay or retry, and refuses to activate one; the generic credential write IPC refuses a pasted key for the `intervals-icu` slot. Completing the browser sign-in replaces the stored value. The CLI and Telegram bot `config.yaml` and `INTERVALS_API_KEY` paths are unchanged.

  Every "Sign in" and "Sign in again" entry point (Settings row, sidebar sync chip, Activity review notice, FTP and Approve notices) now opens the Settings sign-in panel, which shows the disclosure above the Sign in button, instead of starting the browser sign-in directly. The sidebar chip and Activity review show a calm pasted-key notice in place of the sync failure.

  Every intervals.icu client built by `@enduragent/core` (sync, abortable reference reads and chat tools) now shares a per-credential Retry-After gate: after a 429, requests for that credential get a local 429 with the remaining wait until the Retry-After (seconds or HTTP date, 10 seconds when absent, at most one hour) passes. The CLI and Telegram bot use the same clients, so they wait out a Retry-After too.

- 4d728f6: User-facing: If the app could not read your units when it opened, it now reads them again the next time it refreshes your training, so imperial units no longer show as metric for the rest of the session.

  Any failed units read or save now leaves the training context controller's `UnitsRead` in `failed`, and the next `refresh()` reads the units again. Only a dropped connection or a protocol fault reconnects first; a timeout or a coach error reads on the same connection.

- Updated dependencies [d376ad6]
  - @enduragent/i18n@0.5.2

## 0.7.1

### Patch Changes

- 0c3cd9e: User-facing: When a button such as "Ask the coach about this ride" or "Plan a 20-minute test" adds its question to a message you already started in Chat, the chat box now shows the new question with the cursor after it, ready for you to type, and Chat shows its latest message. Before, the box showed only the start of your earlier message and hid the new question.
  User-facing: If a Plan change was still waiting for you to apply or cancel it when you reopened the app, a question from "Ask the coach about this ride" now goes to your coach in Chat. Before, it was taken as a new Plan change request and answered with "I could not use that answer".

  Every button that prepares a Chat draft goes through `composerPrefill`. ChatView now counts each prefill and, once Chat is the active view, scrolls the transcript to its end and calls the composer's new `revealEnd()`: focus, caret at the end, and the textarea scrolled to its end. Chat is display:none until the view switches, so the reveal waits for `activeView === "chat"`. The append and clean Plan-change draft rules are unchanged.

  Activity review's `askCoach` (ride Ask, Plan a 20-minute test, the Next card's asks) now also closes Plan-change routing when a Change is pending in the library, not only when `textRouting` is set. After a relaunch the chat controller routes typed text to a pending Change implicitly, so the old guard let the ride question become a `plan_change.preview` text request.

- 34481b8: User-facing: Opening a workout from Chat or Activity review no longer opens its card on top of another Calendar sheet, after you leave the Calendar, or after you move to another week while the Calendar loads. On Activity review, a ride whose file arrives while it is still loading now shows its Planned against done from the file.

  A pending Open workout request is cancelled when the athlete opens Plan details, Changed in intervals.icu, Move, Approve or another workout, leaves the Calendar, or clicks Previous, Next, Today or a Season strip week. A ride detail refresh during its first read now reads the ride again instead of being dropped.

- 18a737a: User-facing: Clicking a ride on the Calendar now opens that ride in Activity review. You can also reach it with Tab and open it with Enter.

  Calendar ride tiles (rides with no Plan, and extra rides next to a Plan) were plain `div`s with no handler. They are now buttons when Activity review lists the ride (the last 120 days), styled like the workout cards (`CARD` + `OPENS`). They have a new screen-reader label, `plan.calendar.activity.open`, in all 16 languages. Clicking one calls the new `activityReviewActions.openRide(activityId)`, which switches to Activity review and opens it on that ride (`controller.open(activityId)`), without first selecting and reading another ride.

- 9d9f7b3: User-facing: After you press Sync on the Calendar, workouts you edited, moved or deleted in intervals.icu now show as changed right away, without leaving the Calendar and coming back.

  A sync starts the calendar drain without waiting for it, so the Calendar's post-sync refresh read the store before the drain had recorded the intervals.icu changes, and nothing read it again. The `plan.calendar` read takes a new optional `afterSync: true`; with it, the read waits up to 10 seconds for a drain that is already running, and it never starts one. The renderer sends it only for the refresh after a sync, and only when the Calendar is already on screen, so opening the page, moving weeks and Try again never wait.

- af93213: User-facing: After a sync brings a new FTP from intervals.icu, editing your FTP answer in Plan creation now shows the new FTP. On Activity review, the FTP history sheet no longer shows an earlier FTP while it opens, no longer comes back open after you leave the page, no longer brings back your old FTP and the coach's proposal when a sync runs while you set a new one, and says "Your FTP in intervals.icu is now …" only while that is still your FTP.

  A sync now rereads Plan creation whenever the FTP question is open or already answered. The FTP sheet waits for a fresh read before showing anything and says when that read fails, while Next on the page keeps the earlier read. The sheet closes when the athlete leaves or returns to Activity review, holds background reads until an answer lands and then reads once, and clears its notice when the FTP history changes, so the rides list is read again.

- 3fde261: User-facing: Signing in to intervals.icu with the browser now lets the app change your FTP, so Set on FTP history and the first Approve of a Plan can set it. If you signed in before this version, the app says intervals.icu did not let it change your FTP and offers Sign in again, instead of saying intervals.icu did not answer or is not connected.

  The browser sign-in asked intervals.icu for `SETTINGS:READ`, so every `PUT /athlete/{id}/sport-settings/{id}` from One FTP and from the Plan's start FTP came back 403. `INTERVALS_OAUTH_SCOPE` in `@enduragent/core` now asks for `SETTINGS:WRITE` and is the only scope the desktop sends, acceptance sign-ins included. A contract test lists every non-GET intervals.icu call in the source with the scope it needs and fails when a new one appears or the scope does not grant it. The sport-settings port reports its credential kind; a 403 on the FTP write with a browser sign-in is the new `not-allowed` outcome on `ftp.confirm` and the new `not-allowed` start-FTP failure on Approve. An API key keeps `unavailable` and `signed-out`. The FTP history notice shows a Sign in again button and the Approve sheet shows Sign in again instead of Retry; both open Settings and start the same browser sign-in as the sidebar. The test fakes for intervals.icu sport settings now refuse a write the grant does not allow.

- 599edd0: User-facing: Page headers in narrow desktop windows now stay on a single row so buttons like Show in calendar stay fully visible instead of stacking or getting cut off.

  Desktop pages now share a single-row 52 px header where the title and action buttons never wrap, and the subtitle truncates on one line and visually hides below 7rem (112 px) while keeping its full text in the page region's accessible description.

- be94a06: User-facing: Asking your coach in Chat for a training plan, in any words, now opens the same Plan questions as /plan instead of a plan written into the chat that was never saved.
  User-facing: "Start a Plan in Chat" on the Calendar now opens the first Plan question straight away.
  User-facing: "Apply to Plan" now sends the change to intervals.icu straight away and then says whether intervals.icu has it, gets it with a later week, does not have it yet, did not need to change, or is not connected.

  The coach hosted by the desktop app (desktop Chat, and the Telegram and CLI chats it serves) runs with a desktop sport: the legacy `plan_save`, `plan_load`, `build_plan_skeleton` and `get_sample_week` tools are left out, the soul and skills point plan requests at a new `start_plan_creation` tool, and that tool starts Plan creation through `plan_creation.start` and emits a `plan-creation-opened` turn event that the renderer answers by opening the Plan creation card. Outside desktop Chat the tool answers that Plans are made in the desktop app. The shared cycling coach used by the npm bot and CLI is unchanged.

  `plan_change.apply` (and Approve on a card over a kept intervals.icu edit) now kicks the calendar drain, waits up to 10 seconds for it, and returns an `intervals` state (`written`, `written-later-weeks`, `later-weeks`, `waiting`, `not-connected`, `unchanged`) that picks the notice. Workouts the athlete owns in intervals.icu are neutral, removed workouts count only when this change removed them, and a failed read after a committed apply reports `waiting`. The RPC boundary now types the apply result as `PlanChangeRpcOperations`. Protocol version 41.

- 0b75ad8: User-facing: After you end a Plan, the Calendar says how many workouts were removed from intervals.icu and how many you kept, and shows the kept ones on their days. The workout card's coach button now reads "Ask the coach to change your Plan" and starts a request about that weekday's rides.

  The End cleanup now stores its counts on its `plan_reconciliation_job` (migration 046: `removed_workouts`, `kept_workouts`). Each try adds the events it deleted, so a retry after a partial failure still reports the full number, and the verified try records how many copies it released as the athlete's own. A released copy now remembers the day, name and length intervals.icu held (`lastSeen`), and the Calendar read returns `endedPlan` (counts once the cleanup is verified, plus the kept workouts in range) while the latest closed Plan was ended and no Plan is active. The workout card's draft names the weekday ("Please change my Thursday rides:") so the request fits the Plan Change grammar's weekday changes; the grammar itself is unchanged.

- 6f20e0d: User-facing: If you asked the coach to change a workout and then replace or end your Plan before sending it, Chat now drops that unsent change request and brings back what you were typing before, the same as pressing Cancel.

  Replace Plan (`detailsActions.replace`) and End Plan (`ended`) in `calendar/wiring.ts` now call `leavePlanChange`, which closes Plan Change mode with `closePlanChange()` unless the request is being sent or a check is pending. Before, Replace opened Plan creation with the change request still under the Plan Change strip, and Send after Later asked for a Plan Change on the Plan being replaced. The `verify-calendar-wiring` calendar-sheets model gains the `UnsentChangeDroppedOnReplaceOrEnd` rule.

- 5553049: User-facing: The coach's verdict on Activity review now reads at normal text size instead of oversized type, so it fits in fewer lines and matches the rest of the page.

  `CoachVerdict` draws the kept verdict and the earlier verdict with the prose token (`text-base`, 16/24 px) instead of `text-lg leading-relaxed` (20/32.5 px). The race verdict uses the same component.

- 2fe68e5: User-facing: On Activity review, the coach's verdict no longer counts its replies. Its meta line now says when it was written and what from, for example "Written Wed 7 Jan, 10:22 AM, from your ride file, your Plan and your note". Write again shows only next to a reason the verdict is out of date: your note is newer than it, it was written without your note, before the ride's laps or file arrived, or before you matched the ride to another workout or to Extra. Its label now says it uses your model once, and the reason next to it is darker amber, so it is easier to read in light mode. New verdicts are at most three sentences: a judgement against the Plan (or your recent weeks when the ride has no Plan), no repeat of numbers the table already shows unless they are compared, and one thing to do in the next one to two days.

  The meta line's trigger phrases ("when you first opened this ride", "when you asked again"), the `· N coach replies · kept` suffix and the `Write again · N replies` button on every kept verdict are gone (`activity.review.verdict.{meta,metaNoPlan,metaNoPlanOn,before.*,from.*,written.*,replies_*,writeAgain_*,lapsArrived,fileArrived}` removed; `writtenOn`, `source.*`, `reason.*` and `writeAgain` added in all 17 catalogs). The out-of-date line picks one reason, the note first, then the verdict's marker. Its text uses a new renderer theme colour, `text-warn-ink` (`color-mix(in srgb, var(--warn) 75%, var(--ink))`, in `src/theme/application.css` until `@enduragent/ui` ships `--warn-ink`): 5.51:1 on the card in light (`--warn` alone is 3.78:1, under WCAG AA for 12 px text) and 8.73:1 in dark. The verdict prompt (`coachTextPrompt` in `@enduragent/engine`) asks for at most three sentences, a judgement first, no restated table numbers and a closing instruction for the next one to two days. For a ride with no Plan or outside the Plan, the verdict facts now carry `recentWeeks`: the four weeks before the ride, each with its rides, total duration and total load.

- fd03788: User-facing: The workout card on the Calendar now has an FTP history button next to the FTP line, which opens your FTP history over the Calendar without leaving it.

  `WorkoutContentDetail` puts an outline FTP history button (the Activity review FTP line's `activity.review.ftp.open` key and `registerFtpOpener` focus return) on the known-FTP line, and `CalendarView` renders the existing `FtpSheet` from the shared `ftpPanel` store under the Calendar header. The sheet closes when the workout card closes or Calendar unmounts, so it never carries over to Activity review. The pending and by-feel FTP lines keep no button, as on the G11 board.

- Updated dependencies [18a737a]
- Updated dependencies [9d9f7b3]
- Updated dependencies [3fde261]
- Updated dependencies [be94a06]
- Updated dependencies [0b75ad8]
- Updated dependencies [8df328b]
- Updated dependencies [2fe68e5]
  - @enduragent/i18n@0.5.1
  - @enduragent/coach-contract@0.4.1
  - @enduragent/coach-client@0.1.11

## 0.7.0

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

- 8bb76ce: User-facing: While Plan creation asks about fixed commitments or time off, the chat box is locked and says to finish the Plan question first, as it does for every other Plan question. A message already waiting sends once you answer.

  The commitments question was the one Plan question that left Chat open. The opening dates from #943, when chat text could count as the commitments answer; #1009 removed that path and kept the opening, so chat text there only reached the coach as ordinary chat. The controller and the Chat adapter now share one rule: an open Plan question or open answer editor blocks chat unless Plan creation is paused.

- 36913ad: User-facing: If the app loses its connection to your coach while you are typing a message, the chat box no longer keeps saying "Couldn't reach the coach" after the connection comes back. Your message is saved again by itself and stays in the box, with no restart needed.

  The chat controller remembers the text and revision of a draft save that failed and saves it again when the coach connection provider opens a new connection, unless a newer save has started or the message was sent since. If that save fails too, the error stays and the next connection tries again. A Stop request that fails also clears its in-flight guard so pressing Stop again resends it.

- 82a1331: User-facing: When you retry a stopped reply after reopening the app, your message and the stopped reply now stay in Chat above the new reply.

  Saved transcript rows are hidden only when the live Chat already shows them, so a retry that reuses a saved turn id keeps the saved athlete message. The macOS CI job now runs the five chat integration tests.

- d391582: User-facing: When the Claude Code check in Setup does not finish, Setup now says so under the AI row instead of unlocking with no message. Choose Check again to try once more.

  The check's rejection (main's 72 s deadline, or a failed IPC call) used to clear `busy` and nothing else. It now sets the new `claude-cli-check-failed` error, which the AI row shows. The new string is translated into every supported language.

- e778004: User-facing: In Settings, Coach's Retry now waits while Setup is saving or signing in, so Setup and the coach can no longer end on different providers. Coach also stays usable when only Setup's status couldn't be loaded, or while ride files are importing.

  The Coach pane locked on `onboardingCredentialMutationActive`, which also covered a failed Setup read and ride imports, while its Retry button checked only Settings mutations. Both now use one rule: Setup is loading, or a Setup operation that a refresh would drop is running (`setupOperationRunning` without the ride import).

- e9a83f0: User-facing: This update includes security fixes and behind-the-scenes updates across the desktop app and coach.

  Consolidate Dependabot npm security patches and routine dependency updates, including `i18next` v26 and transitive runtime security fixes.

- a7c8623: User-facing: If the coach stops answering while you delete a key in Settings, Enduragent now reconnects and checks the key by itself instead of sending you to the Setup screen; it asks you to reload only if the coach is back and still won't use the saved key.

  A key delete refused with `runtime-state-diverged` now leaves a retrying repair (`{ retrying, failedResends }`) instead of a repair that needs the athlete, for keys the vault can re-send (`DESKTOP_CREDENTIAL_SLOTS`). While it retries, credential changes and Remove all are blocked, Settings says "The credential was not deleted. Reconnecting to the coach…", and no Setup gate or Reload button shows. A background try first asks the coach for its runtime config and goes no further while that fails, so it does not read secure storage during an outage. Once the coach answers, the try re-reads the saved key states and the runtime config. Only when that read succeeds and the key is still `failed` does it ask main to re-send failed stored keys (`retryFailedCredentials`) and read again. Tries run right away, then after 1, 2, 4, 8 and 15 seconds (capped), and at once when the coach connection reopens. Every controller operation schedules the next try when it settles, so a retrying repair always has one pending. The repair clears when the key is no longer `failed`; after two re-sends in a row leave it `failed`, it becomes the existing "needs the athlete" state with the gate and Reload credential status. The retry keeps running after the athlete leaves Settings, a delete that diverges after Settings closed still starts it, and reopening Settings waits for a running delete. A diverged ChatGPT sign-out and storage-uncertain deletes keep today's manual reload. The credential list and reader moved to `settings/credential-entries.ts`, and the retry scheduler lives in `settings/credential-repair.ts`.

- 1dab807: User-facing: If you chose a language that differs from your computer's, the app no longer briefly switches to your computer's language when you open Settings or when the coach reconnects.

  The language preference now has one meaning for `loading`: nothing has been read yet. Re-reading a known preference keeps the confirmed value on screen until the answer arrives, and the view state type no longer allows `loading` to carry a value.

- 29ec661: User-facing: When the app stays open while the model list is updated, saving a key, picking Claude Code or signing in with ChatGPT in Setup now works instead of failing with "Coach choices are unavailable right now". After a save, Setup shows the updated model list. If the updated list no longer offers the model you chose, Setup saves nothing and shows that message over the updated list, so you can choose again.

  Main forgot every model list revision except the two newest it had served, so a Setup draft from an older revision was refused. Main now remembers the models it served for each revision while the window is open, and applies the newest list to every Setup write: key save, selection apply, ChatGPT sign-in and activation, and OpenRouter sign-in. When the newest list no longer offers the draft's provider or the listed model the draft names, main refuses the write. Key saves, selection applies and ChatGPT sign-ins get a stale-draft answer, and OpenRouter sign-in is refused as invalid input. A model the athlete typed is applied as before. Setup sends each write once. It reads the list again after every successful save, after a stale-draft answer and after an OpenRouter sign-in refusal. When the athlete's chosen model is gone, Setup keeps their provider and selects its default model.

- Updated dependencies [02c24dc]
- Updated dependencies [d391582]
- Updated dependencies [60958eb]
- Updated dependencies [1ac51e9]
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
  - @enduragent/coach-client@0.1.10

## 0.6.0

### Minor Changes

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

### Patch Changes

- 3adc44c: User-facing: Asking the coach to change a workout from the Calendar now opens a clean Plan-change draft and brings your earlier Chat draft back once the change is sent or cancelled.
- df97440: User-facing: When you type your own answer to a Plan or coaching question, the chat box stays at the bottom and says to finish your answer first, and Stop responding stays there while the coach is still replying.
- b4c2cc2: User-facing: Queued chat messages now keep sending after failed replies or removed commands, oversized plan edits no longer leave stray bubbles, and startup or file-drop hiccups recover cleanly.

  Unifies chat queue drain scheduling across failure, removal, and reset paths, clears draft errors after successful sends, serializes coach decision mutations away from active streams, retries failed startup probes individually, validates plan-change text before updating the transcript, guards async plan epochs and disposal, and adds timeout cleanup and busy-state Dismiss handling for dropped attachments.

- da117ef: User-facing: Chat decision shortcuts now respond only while Chat is open, drafts stay intact across view switches and slash commands, and messages no longer duplicate or blank when views refresh.

  Resets `queueRevision` on New Conversation, filters live turns out of reloaded history pages, flushes Composer drafts on unmount and slash acceptance, scopes Chat decision shortcuts to the Chat view, and preserves buffered streaming text when views remount.

- 6b2d249: User-facing: Stop now ends a reply at once even if you changed the coach in Settings while it was streaming. Changing the coach or deleting the AI key in use during a reply now fails right away with a "try again" message, instead of hanging or sending you to the Setup screen.

  A runtime change (`configureRuntime`) that arrives while a chat turn runs now returns the refusal `busy-replying` before it puts the barrier up, so Stop, the runtime config read and the transcript reads are not queued behind a drain that waits for the whole reply. A catalog pin moves into the replacement's prepare step, so a refused change does not pin the new catalog. The startup refresh still waits for running turns. On a key delete, the desktop maps `busy-replying` to a `runtime-unavailable` refusal and leaves the key and its runtime state as they were.

  The coach protocol version goes to 38, because the new `busy-replying` refusal reason is a wire change.

- a88cdea: User-facing: When ChatGPT stops accepting your sign-in, Setup now says the sign-in expired and offers Sign in with ChatGPT, which opens the browser so you can sign in again. Before, Setup kept showing ChatGPT as Connected and gave you no way to sign in again.

  When the coach's refresh of the ChatGPT token is rejected twice, it marks the stored profile in `auth-profiles.json` as rejected, compared against the profile it refreshed so a newer sign-in is never marked. A successful refresh or a new browser sign-in clears the mark. Main's ChatGPT status reports a marked profile as `{ state: "configured", runtimeReady: false, reason: "sign-in-expired" }`. The renderer keeps it as an expired credential that cannot be activated, so Sign in starts a fresh browser sign-in, and Settings refreshes the sign-in status when it opens. The coach's OAuth token reader moves out of `composition.ts` into `oauth-access-token.ts`.

- 1ab9418: User-facing: Enduragent now reopens automatically if installing a desktop update fails instead of closing without restarting. Update downloads, automatic background checks, and Try again now recover cleanly after errors, and the sidebar no longer flashes "Restarting…" while checking for updates.

  Replaces implicit update and quit flags across `update-controller.ts`, `update-state-machine.ts`, `quit-coordinator.ts`, `main/index.ts`, and the renderer update controller/UI with explicit closed phase unions. Detaches failed and ready operations immediately (eliminating retry wedges), resets the download transfer watermark on differential-to-full fallback, arms macOS Squirrel readiness listeners only after archive download completes, commits the updater only after configuration succeeds, keeps the 6-hour check timer scheduled on transient startup floor or config failure, freezes update IPC and controller synchronously before async shutdown awaits, relaunches the current app once on failed update drain/install handoff (including synchronous and asynchronous updater or native readiness errors), blocks renderer clicks before initial hydration, separates pending `checking` from `restarting` in `UpdateAvailableButton`, and surfaces IPC check rejections after intermediate pushes. Promotes all 10 findings in `.agents/skills/verify-update-download/` to guarded TLC controls.

- 7d6ed8b: User-facing: When your Intervals.icu sign-in is saved but the coach can't use it, Setup now says so and points you at the button on screen (Retry saved keys, or Sign in again), instead of asking you to reload a status that wasn't there.

  Main now reports a sign-in that was saved but could not be applied as `saved-not-active` instead of `uncertain` / `runtime-uncertain`, since the vault has already marked it `failed`. The renderer shows the new `setup.error.intervalsSavedNotActive` message (translated for every catalog) for a saved sign-in whose runtime state is `failed`, and keyboard focus lands on Retry saved keys after such a sign-in when that link is shown. While the row shows the "stopped accepting the sign-in" state, where Retry saved keys is hidden, the message keeps pointing at Sign in again instead. `setup.error.intervalsRuntimeUncertain` is removed.

- 858cff5: User-facing: If the coach is slow to answer right after you delete a key in Settings, you now stay in Settings with a Retry for the setup status, instead of being sent to the full Setup screen while your coach still works.

  The delete path's catch marked the deleted credential as needing repair when Setup's follow-up read timed out, and a repair credential makes Setup required. A failed read is not a reason to repair: the catch now keeps the repair state it had.

- c5b2b5e: User-facing: If the language you pick on first launch can't be saved, the language screen now stays open with a message and a Retry button, instead of jumping to Setup in English.

  The shell keeps the language screen up after a failed first-launch save, and the screen shows the failure in the chosen language. Settings keeps its existing "Language preference unavailable" message.

- bba219f: User-facing: When starting a new conversation fails partway, Chat now finds out whether it started and says so, and New chat works again without restarting the app. If Chat still can't tell, a Check again button lets you look again.

  After a failed reset, Chat reads the session, the newest transcript page and the queue once, and compares them with what was showing before. Turns and coach questions that are gone mean the reset landed, so Chat finishes it, keeping anything typed or sent after the failure; ones that are still there mean it never started, so Chat returns to normal. When the page can't tell, Chat stays uncertain. The reset itself is never sent twice.

- a6e5783: User-facing: If you open Enduragent without a network connection, it now reconnects to Intervals.icu by itself once the network is back. Until then, Sync tells you Intervals.icu isn't connected instead of saying your training data is synced.

  When main re-applies the saved intervals.icu sign-in and the coach refuses it as `ownership-unavailable`, main retries the saved keys after 15 s, 1, 2, 5, 10 and 15 min, waits without spending an attempt while the Mac is offline, restarts the schedule when the Mac wakes, and stops on shutdown. In the window, a sync that the coach skips for a missing key while a sign-in is saved fails as `not-in-use` with its own message. While Sync is in that state the window re-reads the coach's runtime configuration every 30 s and on focus, and syncs once when the coach has the key. The touched sync files no longer swallow errors silently.

- aebd0d5: User-facing: When Enduragent finds that Intervals.icu no longer accepts your sign-in, for example during its background sync, the sidebar now asks you to sign in again within a minute. Before, it waited until you came back to the window or synced.

  The coach learns of a rejected sign-in from its own syncs and chat tool calls, and the window reads that only through `getRuntimeConfig`. The window now re-reads it every 60 s while no sync is running, every 30 s while Sync reports the saved sign-in is not in use, and not at all during a sync, which ends with a read of its own. Focus and the read after each sync stay as they were.

- 5de1cb7: User-facing: When the old Plan's workouts cannot be removed from your intervals.icu calendar, the new Plan's workouts now wait even if you replace the Plan again, and the active Plan shows "Calendar sync failed. Retry available." (or "Connect to mirror Workouts" while intervals.icu is not connected) instead of "Up to date".
  User-facing: Retry calendar now stays available after repeated failures and removes the old Plan's workouts at once.

  The calendar drain and the Plan library read one barrier from `readCleanupBarrier`: the active Plan's mirror waits while any cleanup of another Plan is not verified, not only the newest one, and the active card shows that cleanup. A failed cleanup always offers Retry. Retry sends `retryCalendar` on the next `plan.list`, which reopens failed cleanups. Automatic cleanup retries keep the 15-minute wait after five failures, and mirror jobs keep their five-failure budget.

- 9912a8c: User-facing: When the model your coach uses leaves Enduragent's model list, Settings → Coach and Setup → API key → Advanced now name it as no longer listed instead of showing it as a model you typed, say that your coach keeps using it, and offer a one-press switch to its replacement when there is one. Nothing changes until you press Switch or pick another model.

  Main now answers the LLM configuration with the saved model classified as `listed`, `retired` (with `replacedBy`, or null when the model list offers no replacement) or `custom`, carried on `active` as `kind`. The classification reads the new `DROPPED_MODELS` table in `@enduragent/core`, which names the replacement for each model the list dropped but saved configurations keep, and offers a replacement only when the list the window received lists it. The preload checks the new keys exactly. Setup and Coach show the retired model as its own option, keep it selected, and re-send it unchanged when saved; the Switch button saves the replacement through the existing Coach and Setup save paths.

- 4d6757a: User-facing: Pressing Review setup in Settings, Coach now only takes you to Setup. The Coach section keeps showing your coach and its controls instead of "Not configured" and "Loading coach settings…".

  The Coach settings controller no longer closes its pane before handing off to the inline Setup panel. Settings stays mounted, so nothing reopened the pane; it now stays in its current state and still reloads once Setup connects a provider.

- a98a899: User-facing: After you switch provider in Settings, Coach, the Setup panel shows the provider your coach really uses, and deleting a key you no longer use keeps you in Settings instead of sending you to the Setup screen. While Setup is saving or signing in, the Coach controls wait for it.

  Setup kept its own copy of the active coach from its first load and dropped the configuration on every later refresh. Now every successful load adopts the configuration, and Setup's draft is kept only when the athlete edited it. A Coach save refreshes Setup, and the Coach pane is disabled while a Setup credential operation runs, so that refresh cannot drop a running Setup operation.

- 03053ce: User-facing: Setup now runs one sign-in at a time. While your coach activates or another sign-in waits for your browser, the Intervals.icu buttons, "Import ride files instead" and Start coaching stay locked, so a second click no longer shows a false "check your connection" error or hides Cancel sign-in.

  Every Setup action and row control now reads one shared check for a running Setup operation: a busy step, a ChatGPT sign-in or activation, an OpenRouter browser sign-in, an Intervals.icu sign-in, or a ride import. The OpenRouter panel's own Reopen and Enter a code links stay usable during its sign-in.

- 4be4457: User-facing: When the coach comes back after a slow start, Setup now loads its status again by itself instead of waiting on "Setup status couldn't be loaded" until you choose Retry.

  When the cold-start reads ran out, Setup's unavailable state latched, and the lifecycle `ready` event refreshed only the language. It now also refreshes Setup while Setup's last read failed.

- 1ebd764: User-facing: If the app can't use your saved Intervals.icu sign-in, the Intervals.icu row in Setup now shows a warning and "Signed in, but not working yet" instead of a green "Connected".

  The Setup training row now checks that the saved Intervals.icu sign-in is active in the coach, the same way training-data readiness does. A sign-in that is saved but `failed` or `stored-inactive` gets a new `not-working` row state with an attention disc, a new `setup.training.subtitle.notWorking` subtitle (translated for every catalog) and the Disconnect action; the existing retry and error panel are unchanged.

- c33bbf7: User-facing: Screen readers now read the Setup screen in your app language instead of as English.

  `SetupGate` hard-coded `lang="en"` on its `main` element. It now uses the active phrasebook's language tag, as the checking screen in `Shell` already does.

- 564916f: User-facing: The sidebar's Sign in again link for Intervals.icu now waits while Setup or a Settings change is busy, instead of opening Settings without starting the sign-in.

  The link switched to Settings and called `connectTrainingData`, which does nothing while a Setup credential operation runs. It is now disabled by `setupSignInBlocked`, which joins the two checks `connectTrainingData` refuses on: a running Setup credential operation and `credentialChangesBlocked`.

- f523d71: User-facing: If the coach turns a sync away before it starts, for example while it is getting ready for an update, the sidebar now offers Try again instead of a disabled "Sync unavailable" that asked you to quit and reopen Enduragent.

  The sync coordinator accepts an error reply that arrives before any progress notification as an operation failure the athlete can retry. It publishes that failure without refreshing the training context, since the coach ran nothing. A success with no progress is still a protocol fault, and an error after completed progress still is too. The desktop e2e fixture can take the coach's invocation coordinator, so a spec can close and reopen admission.

- e5cd8df: User-facing: When Enduragent can't read your Telegram settings, the Telegram row in Setup now says so and offers Retry, instead of offering Create as if no bot were set up.

  The Setup Telegram row now follows the Telegram settings state `{ status: "error", kind: "load" }`: the row shows the attention mark and the Settings pane's existing copy ("Telegram settings aren’t available. Keep the app open and try again."), and Retry (the existing `settings.telegram.retry` label) calls the Telegram settings port's `retry()`, which re-reads the status. Create is not offered, and an open bot setup panel cannot use a token or confirm a deletion, until a status read succeeds. No new copy.

- 1799249: User-facing: Settings now shows live download progress, transfer size, speed, and a preparing step while Enduragent downloads an app update.

  Surfaces throttled download progress (percentage, transferred and total megabytes, and transfer speed) and a dedicated macOS preparing phase from the desktop updater through preload and IPC into the Settings Application card, with localized strings across all 17 supported languages.

- c12d9f1: User-facing: If the connection drops while a sync is running, Enduragent now checks the sync again by itself once it reconnects, so the sidebar and your training data catch up without pressing Try again. The sidebar now says "Connection interrupted. Enduragent will check the sync again when it reconnects."

  The window's connection provider gains `onConnectionOpen`, which fires after a new connection replaces one that was lost or retired, never for the first one. The sync coordinator asks the coach again at once when it is left on an interrupted sync with nothing running. When those re-asks keep getting interrupted, each next one waits longer (5 s, 30 s, 2 min, then every 5 min) until the athlete or first sync starts one again. The training context reads the athlete state again when its last refresh failed and no read of its own is running. Both stop listening when disposed. Old code-quality findings in the touched files are cleared without changing behavior.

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
  - @enduragent/i18n@0.4.0
  - @enduragent/coach-client@0.1.9

## 0.5.0

### Minor Changes

- b0c88aa: User-facing: You can now connect OpenRouter by signing in through your browser instead of pasting a key. Pasting an OpenRouter key still works, and Setup tells you when your OpenRouter account still needs credits.

  Setup and Settings gain an OpenRouter lane next to ChatGPT subscription. Sign-in uses OpenRouter's PKCE flow with a loopback callback on 127.0.0.1, or a code copied by hand when the browser cannot hand back. The key goes into the existing `openrouter` vault slot through the same write as a pasted key, and only an operation id, a phase, a closed refusal or the credit status reaches the renderer. The credit status comes from `is_free_tier` on `GET /api/v1/key` and is never stored. Intervals.icu now shares the loopback sign-in module in core.

- 0eb83f7: User-facing: When your OpenRouter account runs out of credits, Chat now says so and offers an Add credits button that opens OpenRouter's credits page. Your message stays in Chat, so you can send it again once you have added credits.

  Core classifies an HTTP 402, or OpenRouter's mid-stream `{ code: 402 }` error part, as the new `payment_required` failure ahead of the message-text heuristics. The engine turns it into the new `openrouter-credits` error kind only when the chat model runs on OpenRouter; a 402 from any other provider, and Telegram and the terminal, keep the generic message. The turn is not retried. Chat shows the message under the kept athlete message with Retry, and Add credits calls the existing main-process `openOpenRouterPage("credits")` bridge, so the renderer never builds a URL. The kind lives only on the in-memory turn, so after a relaunch the failed message shows the usual Retry without the credits text.

### Patch Changes

- 2cbc4a5: User-facing: The Model list in Setup and Settings now shows every model's full name, and the check mark next to the selected model no longer covers its name.

  The open model list now grows to fit its longest name instead of matching its button's width, stays inside the window, and the button keeps its width.

- aef6b47: User-facing: Moving to another ride while its analysis is still loading no longer interrupts a sync that is running or cuts off the coach's reply.

  The ride analysis passed an abort signal to `getActivityAnalysis`, and the coach client closes the window's whole shared connection on any caller's abort, so every other call on it failed. The analysis no longer passes a signal; a superseded load is dropped by its generation when its answer arrives. The client's abort behavior is unchanged.

- b0c88aa: User-facing: Settings now shows your new coach route and the Delete button for a newly connected AI provider right away, without leaving Settings and coming back.

  Every successful provider connection in Setup, pasted key, browser sign-in or reactivation, now refreshes the open Settings coach and credential panes in place, even when the Setup status refresh fails. The Coach pane keeps its current values until the new route arrives, keeps an unsaved model draft, and reloads after Review setup closed it.

- 78ecb9c: User-facing: When your rides come from imported ride files or are already saved on your computer, the Intervals.icu row in Setup now shows a green check and says your rides are saved, matching the "2 of 2 required ready" badge. Connect stays there if you want to sync new rides from Intervals.icu.

  The Setup training row now reads the same training-data readiness that the badge and Start coaching use. Without an Intervals.icu connection but with imported or kept rides, it shows a ready disc, a new `setup.training.subtitle.savedRides` subtitle (translated for every catalog), and keeps the Connect action.

- Updated dependencies [c404a91]
- Updated dependencies [b0c88aa]
- Updated dependencies [0eb83f7]
- Updated dependencies [78ecb9c]
  - @enduragent/coach-client@0.1.8
  - @enduragent/i18n@0.3.0
  - @enduragent/coach-contract@0.2.0

## 0.4.1

### Patch Changes

- 2b129f8: User-facing: When Intervals.icu stops accepting your sign-in, you can now disconnect it in the app as well as sign in again.

  The Intervals.icu row in the "sign-in stopped working" state now offers Disconnect beside Sign in again. Disconnect uses the same confirmation, revoke attempt and local removal as the connected row, and afterwards the row, the Settings warning and the sidebar notice return to not connected.

- 2fd6f2e: User-facing: Setup and Settings no longer ask for your injury status, so you can start coaching as soon as your AI and training data are connected.

  The `injury-status` Setup row, its intake draft and persistence in the onboarding controller, the `saveIntake` RPC, the `intake` field of `getSetupStatus`, the kernel intake repository, and the `setup.intake.*` and intake error catalog keys are removed. Setup now has two required items. `PROTOCOL_VERSION` moves from 36 to 37. The `intake_flags` table and any row an earlier version saved stay in the store untouched; nothing reads or writes them anymore, and no migration runs.

- 16539a7: User-facing: If you start a new chat while writing your own answer to a coach question, the message box now comes back instead of staying hidden until you restart the app.

  The coach decision panel now reports its custom editor as closed when it unmounts, the same way the Plan editors do, so the chat view stops hiding the composer for an editor that no longer exists.

- Updated dependencies [2fd6f2e]
  - @enduragent/coach-contract@0.1.7
  - @enduragent/coach-client@0.1.7
  - @enduragent/i18n@0.2.5

## 0.4.0

### Minor Changes

- 2f95252: User-facing: Connect intervals.icu by signing in with your browser instead of copying an API key.

  The intervals.icu row in onboarding and Settings now offers "Sign in with Intervals.icu". It opens the intervals.icu consent page, shows "Waiting for browser…" with "Cancel sign-in" and "Open the sign-in page again", then "Completing sign-in…" while the main process verifies the account against the training history on this Mac and stores the token in the encrypted vault, and finally "Connected as <name>". The clipboard paste channel is removed. API keys saved before this change keep working. Closing the setup surface cancels a sign-in that is still waiting for the browser.

### Patch Changes

- 29e7393: User-facing: Disconnecting Intervals.icu now also removes Enduragent's access on Intervals.icu, and the app asks you to sign in again if Intervals.icu stops accepting your sign-in.

  Disconnect in Settings now revokes the signed-in token on intervals.icu (`disconnect-app`) through a scoped vault read, then deletes it locally even when the revoke fails, and the result line says which happened. A plain API key is only removed locally. Core tracks bearer credentials that intervals.icu rejects: a 401 marks the credential, a 403 is confirmed with one probe of the athlete endpoint, and any successful response clears it. The runtime config snapshot reports this as `intervals.credential_rejected`, and the renderer shows "Sign in again" on the Intervals.icu row and in the sidebar footer.

- Updated dependencies [29e7393]
- Updated dependencies [2f95252]
  - @enduragent/i18n@0.2.4
  - @enduragent/coach-contract@0.1.6
  - @enduragent/coach-client@0.1.6

## 0.3.4

### Patch Changes

- Updated dependencies [1cb7f32]
  - @enduragent/i18n@0.2.3

## 0.3.3

### Patch Changes

- 313e2b9: User-facing: Settings Setup shows the AI that powers your coach in the first row, and no longer lists that same Active credential again underneath.

## 0.3.2

### Patch Changes

- 07f1aa9: User-facing: Chat keeps Plan reviews and coaching choices in conversation order after reopening, with notices that return you to anything still waiting for your review.
  User-facing: After your training data syncs, the sidebar shows a compact Sync action without repeating completion details.
- bc98674: User-facing: If a chat send fails, the warning and retry sit on your message as icons, not a separate Retry button under it.
- 30d7740: User-facing: If a chat send fails, Chat keeps your message in the thread with a warning and Retry, instead of moving it into Queued messages.
- f349e78: User-facing: When the coach cannot answer, such as a rate limit, Chat pins a red notice under the header with a Retry button beside it, and the Training context sidebar again lines up with the header.
- 1c46a93: User-facing: Chat tells you when Send is still connecting, and if a draft couldn’t save it says your message is still in the box.
- 161d07c: User-facing: Chat no longer shows a leftover “Couldn’t reach the coach” line after Send turns on.
- 922c4ad: User-facing: Setup and Settings now show the latest accepted models while keeping an open model choice stable until you finish.
- 07f1aa9: User-facing: If saving a message draft is interrupted, Chat now says the draft is still available in the current window instead of claiming an attachment failed.
- 07f1aa9: User-facing: A training data sync now stays connected if another part of the app reconnects at the same time.
- eb282e3: User-facing: When Strava hides rides, Enduragent now says Strava does not allow third-party AI tools to use that data, and links to a help page on how to get those rides.
- Updated dependencies [922c4ad]
- Updated dependencies [07f1aa9]
  - @enduragent/coach-contract@0.1.5
  - @enduragent/coach-client@0.1.5
  - @enduragent/i18n@0.2.2

## 0.3.1

### Patch Changes

- 4a2012d: User-facing: Setup no longer shows a separate Claude subscription status row.
- 0bf9483: User-facing: Settings no longer shows the Training account section or athlete ID editor. Your connected account stays saved and remains manageable in Setup.
- baf483d: User-facing: Attachments and queued messages now share one rounded composer, and your latest chat message stays fully visible above it.
- d3b69ee: User-facing: Training sync status is now easier to scan. Successful syncs no longer show a date, and Sync now stays hidden while a sync is in progress.
- c75c305: User-facing: Conversation settings now show only your timezone and save a valid timezone when you leave the field or press Enter. Your existing conversation timing and history preferences stay unchanged.

## 0.3.0

### Minor Changes

- a372f86: User-facing: Send /feedback plus a short note from Telegram or Desktop. It goes to the Enduragent authors, not to the coach.

### Patch Changes

- Updated dependencies [a372f86]
  - @enduragent/coach-contract@0.1.4
  - @enduragent/i18n@0.2.1
  - @enduragent/coach-client@0.1.4

## 0.2.0

### Minor Changes

- e62bd9b: Catalog desktop dialogs, file pickers, and tray copy, and render fixed coach messages in the selected language.

  User-facing: Desktop dialogs and fixed coach replies follow your language preference when translations are available. Your original conversation text stays saved.

- 9c07855: User-facing: Chat, including the plan cards, notices, and the composer, now appears in your chosen language.
- 1f41fe7: User-facing: Setup, Settings, the sidebar, and past conversations now appear in your chosen language.
- 602dd8c: User-facing: The Training and Plan pages now appear in your chosen language, with counts and dates written the way your language expects.
- 3e9e0e4: User-facing: On first launch the app asks for your language when your computer's language is not one it speaks, and Settings preferences now show in your chosen language.

### Patch Changes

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
  - @enduragent/coach-client@0.1.3

## 0.1.0

### Minor Changes

- be70e9b: Add a Language row to desktop Settings preferences.

  User-facing: Settings now has a Language choice above Units. Automatic follows your computer's language, or pick one of 17 languages for the app and the coach.

## 0.0.6

### Patch Changes

- b38ae00: User-facing: Coach answers can now offer a safe Continue in Plan card, resolve Workout date conflicts, retry failed handoffs without duplicates, and recover a Proposal when a local Plan save fails.

  Chat keeps typed Plan handoffs with their transcript turn, while Plan protects athlete-created Workouts and requires review before applying a new date or replacing a coach-owned Workout.

- 66579e6: User-facing: Chat safely resumes unfinished Plan handoffs after relaunch. Deleting Chat attachment data keeps delivered Plan work and its compact origin record intact.
- 21ab9fa: User-facing: Selected Workout files can now open a durable review in Plan, and Chat keeps a read-only card that returns to the same request after relaunch. Completed Plan requests can return to their exact Chat card.
- 47e4cd2: User-facing: New chat remains available when messages are queued or the Coach is waiting for an answer, and an uncertain reset keeps the entire conversation intact.
- 8a4e3ff: User-facing: Stopped Coach responses now keep Retry clearly grouped with the interruption message and separated from queued messages.
- 7291940: User-facing: Chat keeps your reading place when a response continues while you visit another page.
- 2d09c46: User-facing: Past chats can now be permanently deleted with clear confirmation while imported activities and Plan work stay intact. Chat also keeps its safety note visible when cards stack up, orders those cards consistently, and closes the compact Training context drawer reliably from the keyboard.
- 584b01b: User-facing: Training now uses a compact ride-import control without an extra file-selection message and ends after your recent rides. Ride review shows recorded analysis without the ride-export card.
- 87455a5: Replace the macOS tray popup with a native action menu and add a Settings shortcut.

  User-facing: Click the menu bar icon to open Enduragent, go to Settings, choose whether it starts at login, or quit.

- 5ba9576: User-facing: Coach responses in Chat now use the intended compact text size and line spacing.
- 3627ecd: Clarify the training-data setup subtitle.

  User-facing: Setup now says you can connect a service or import ride files.

- 918600a: User-facing: Answer the essential Plan questions one at a time in chat by picking from clear choices or writing your own answer, change an earlier answer with Edit, and come back later to pick up where you left off.
- 9a9665f: Add a confirmation before discarding unfinished Plan Creation work in Chat.

  User-facing: Discard an unfinished Plan you started in chat without affecting your current Plan or your chat history.

- 07b0a8d: User-facing: The active Plan now shows race-day Form and goal feasibility at a glance, with clearer race-week and readiness details. Ended Plans can open their saved coach conversation as read-only history.
- c507634: End an active Plan locally before removing tomorrow-onward Plan-owned Intervals workouts, with durable retry and verify-only recovery that preserves today and athlete-created events.
- e649a25: Add display-only Estimated CP from two eligible recent measured-power efforts, including stale and unavailable states, an explanatory tooltip, evidence and route-assumption drawers, and strict isolation from FTP and Plan mutations.
- f6cacbb: Add forward-only race-readiness projections, explicit unavailable and changed-assumption states, refresh recovery, and taper safety refusal without mutating the active Plan.
- b02a1e8: User-facing: Plans now end automatically after their final date and let athletes record the race as Completed or Not completed without changing their saved Plan.
- b87174d: Replace an active Plan atomically while preserving today, verify tomorrow-onward cleanup of the old Plan before writing the replacement’s next seven days, and keep failures recoverable after relaunch.
- 3ad0c39: Show every active Plan week with phase, purpose, status, and planned time, plus a complete authoritative race-week schedule with separate training, race, and total accounting.
- a52086c: Add Plan-scoped settings with immediate persistence and safely auto-apply eligible future workout duration reductions.
- 5f707bc: Move planned Workout archive export to Plan and remove the Plan preview and aggregate adherence display from Training.

  User-facing: Export your planned workouts from the Plan page, right under this week's workout list. The Training page no longer shows the plan preview or the adherence percentage.

- 6546ba5: User-facing: Active Plans can now show one automatic, score-free review of the latest completed week after a successful sync.
- a5a366f: User-facing: Stopping a Chat response or losing connection now keeps the interrupted message retryable and sends later queued messages once, in order.
- eba82b9: User-facing: Chat recovery now survives repeated connection losses without duplicating your message after relaunch, while preserving every partial and completed Coach response.
- 0b1f72d: User-facing: Chat now rechecks attachment compatibility after you change coach models. An unsent attachment draft stays visible until starting a new conversation has safely cleared it.
- 2567965: User-facing: Plan coach conversations now collect durable training inputs, show a reviewable summary, and create a complete structured Draft before anything can activate or reach the Intervals calendar.

  The Plan composer stays at the bottom, optional Race Course attachment lives inside it, and interrupted intake saves recover from the conversation after relaunch.

- 2780350: User-facing: Chat now restores a stopped Coach decision response without a blank message or completed styling, and waits to show the saved choice until its continuation finishes.
- a438015: Move the Strava restricted-activity repair instructions from Training to Settings.

  User-facing: The "How to fix this" link for rides hidden by Strava now opens Settings, where the repair instructions live.

- 82f823b: User-facing: The sync status in the sidebar no longer cuts off mid-word.
- 7caeca5: User-facing: Training week labels now show both years when a week crosses New Year. The weekly chart and its data table use the same name for screen readers.
- b285eb8: User-facing: Telegram setup now always offers Create when no verified bot is connected, and Create repairs stale local Telegram setup from another athlete home.

  Add a disposable macOS development launcher that binds fresh Electron and athlete data roots before the visible unsigned app starts.

- a26ed6a: User-facing: Find your unfinished Plan creation, active Plan, and closed Plans together on the Plan page. Start or continue creating a Plan and return to Chat from there.
- 0db1852: User-facing: Training dates and ride times now follow your computer's regional format.
- c8f3f56: User-facing: The Training page now matches its approved design: week controls sit in the page bar, each ride shows its day, name, distance, time, and Load on one line, and Ride review groups key stats under their own heading.
- ca163a7: Keep last-recorded Training history during temporary storage failures, preserve selected rides unless refreshed history proves they were removed, and fence ride analysis cache invalidation against late results.

  User-facing: Training now keeps your last recorded history during temporary refresh problems. Ride review no longer closes or reuses out-of-date analysis when refreshed data cannot prove a ride was removed.

- f19225f: User-facing: Training now shows refresh failures and incomplete data without hiding them behind older successful sync details. The sidebar also keeps the exact sync outcome visible and announces it accessibly.
- 11efd16: User-facing: Training now reflows cleanly at the minimum window size and keeps ride callouts readable.
- 5b53e73: Replace the legacy Training panel stack with a week-first summary, six-week riding trend, recent-ride callouts, and inline Ride review.

  User-facing: The Training page now leads with your week: riding time, rides, distance and Load, a six-week trend, and your recent rides with the ride you should look at first. Ride review opens right on the page.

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
  - @enduragent/coach-client@0.1.2

## 0.0.5

### Patch Changes

- 4555c74: User-facing: Connecting intervals.icu now repairs an outdated saved Athlete ID when the copied key verifies the current training account, instead of rejecting a valid key.
  User-facing: Setup now tells you to copy the intervals.icu API key again when the clipboard is empty, instead of saying intervals.icu rejected it.
- 4555c74: User-facing: Setup is now its own full-window screen that opens first and stays up until you answer all three required questions — what powers your coach, Intervals.icu, and your injury status. Telegram remains available there as an optional connection.

  The desktop Shell renders the setup gate instead of the sidebar and views while setup is required, so the chat surface is unmounted rather than hosting an in-thread setup card. Credential repair stays reachable inside the gate through the shared credential feedback block.

- 4555c74: User-facing: Setup no longer asks whether a clinician has cleared you — an injury answer alone completes the injury question.
- 846b0d8: User-facing: Claude Code now starts only for Claude work and uses a private Enduragent folder with none of your files.

## 0.0.4

### Patch Changes

- 3e8fbe5: User-facing: Added optional Telegram bot setup directly to the desktop Chat setup screen.
  User-facing: Moved required desktop setup into Chat and kept it available in Settings for recovery.

  Setup now stays in Chat until the coach is ready and remains available at the top of Settings for credential and training-data recovery.

  Desktop setup readiness is rechecked from durable runtime state on every launch, and chat actions fail closed until the provider, training data, and saved safety intake are ready.

  Chat setup can connect a Telegram bot from a copied BotFather token and safely delete its connection from this Mac, and always keeps pairing and access management in Settings.

- a6a2cf4: User-facing: Desktop now asks you to quit and reopen the app when an update check cannot safely continue, instead of offering a retry that cannot run.

  Invalidate timed-out updater generations, fence late completions, and keep automated and manual checks disabled until process restart after timeouts or updater startup failures because the native macOS updater does not expose a supported instance reset.

- da84213: User-facing: Desktop update actions now wait for in-progress Settings changes to finish before restarting the app.

## 0.0.3

### Patch Changes

- 0da7580: User-facing: Desktop now uses the Enduragent logo as its app icon and has a simpler sidebar with clearer training-data sync status.

  Replace the default packaged application icon with the website mark, remove sidebar surfaces that duplicate Chat navigation or expose internal process state, and label successful refreshes as "Training data synced."

## 0.0.2

### Patch Changes

- d22fb9a: User-facing: ChatGPT sign-in now finishes promptly after browser approval, shows clear progress, supports cancellation, and can retry coach activation without another login.
- e4543b7: Render Desktop coach prose in the native system font, dropping the bundled Source Serif 4 webfont and its NOTICE entry.
- 78971cb: Adds boundary-scoped archived conversation reads (list plus a cursor-namespaced page reader) through the durable transcript store, daemon RPC registry, main-process IPC, and the validated preload bridge. Current-conversation hydration is untouched; the archived surface has no composer, retry, or resume path. Protocol version moves to 11 because the wire method set grew.
- 2e61329: Add curated and custom model selection, write-only endpoint overrides, explicit provider activation, and retry-safe non-secret Setup drafts.
- 2e437f8: User-facing: Added an optional Desktop-hosted Telegram bot with private pairing, local-only availability, and separate Telegram chat history.

  Added main-only clipboard capture, a strict redacted mutation contract, a coherent encrypted bot profile, visible replacement controls, background startup, transient sleep/resume handling, and generation-drained token replacement for Desktop Telegram setup.

- 810b29e: Add bounded, cursor-stable transcript pagination for the canonical Desktop conversation across the durable store, daemon RPC, main-process IPC, and validated preload bridge.
- 9f9d8c2: User-facing: Setup now remembers the Claude subscription lane instead of showing Anthropic when you reopen it.

  `credential_configured` was derived from a non-empty `llm.api_key` for every provider except `openai-codex`, so the keyless lanes that never write a key — `claude-cli` and `codex-agent` — were structurally false forever. That nulled the onboarding wizard's active provider, and the Setup draft then fell through to the first entry in the provider catalogue. The runtime check now short-circuits on `isKeylessProvider` and only falls through to the key-length test for providers that actually hold a key. The `openai-codex` branch stays ahead of that short-circuit, so the ChatGPT lane still depends on a stored auth profile rather than reporting itself configured with nothing on disk.

  Populating the active provider exposed a latent assumption in the Settings coach panel: it treated an active provider that is absent from the public model catalogue as an unloadable configuration. `codex-agent` is deliberately absent from the catalogue, so that path became reachable for the first time and would have left those athletes on a dead error screen with no way to switch away. The panel now loads with the provider list intact and no draft selection, and the coach route row reads the active provider off the runtime snapshot instead of the draft, so it no longer reports "Not configured" for a provider that is actually serving turns. An empty catalogue is still a genuine load error.

- fa0f19d: User-facing: Telegram settings now replace expired pairing instructions with the bot's current pairing state.

  Reconcile action feedback against semantic bot, power, channel, and pairing state so successful instructions cannot outlive the state that produced them, while preserving warnings and errors across health polls.

- 24437a7: User-facing: Telegram setup now explains how to recover when secure token storage or Keychain access is unavailable without changing the current bot.

  Preserve closed secure-storage refusal reasons across the Desktop process boundary, refuse unencrypted token storage, and emit stage-and-reason-only local diagnostics without exposing credential details.

- Updated dependencies [4f99951]
- Updated dependencies [d22fb9a]
- Updated dependencies [fc9ed36]
- Updated dependencies [61a8940]
- Updated dependencies [78971cb]
- Updated dependencies [1977c1b]
- Updated dependencies [2e437f8]
- Updated dependencies [810b29e]
- Updated dependencies [e09a645]
- Updated dependencies [67174e9]
- Updated dependencies [aebc383]
  - @enduragent/coach-contract@0.1.1
  - @enduragent/coach-client@0.1.1
