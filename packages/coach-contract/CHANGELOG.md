# @enduragent/coach-contract

## 0.3.0

### Minor Changes

- 71a5e7d: User-facing: When you first open a ride in Activity review, the coach writes a short verdict on it with one reply on your own model; if that fails, the ride says so and spends nothing more until you press Write again. You can leave the coach a note on the ride that it reads when you write again, and Ask the coach, here and on a Calendar workout, now adds its question after whatever you have already typed in Chat.

  The `plan.calendar` RPC gains `read-review`, `write-verdict` (with an `expected` state and reply count, refusing with `review-changed` when they moved on) and `save-note`; `decide-ride` also starts the verdict when the athlete answers the match, and a verdict that cannot start never fails the saved match. The verdict moves only through the engine's `coachTextStep`, which now records whether a failure came from the model or from an interrupted write and writes again on open only after an interrupted one. It runs in the background on the athlete's chat model under the new `coach-text` caller, asks for low reasoning effort with a 600-token cap only where the provider honours it (OpenAI reasoning models, codex-agent; Anthropic keeps thinking off at 600) and otherwise keeps the provider's default effort with a 2,000-token cap, aborts before its lease runs out, never abandons a write whose job is still running, and is stored with the note, the failure's cause and the last kept verdict in the new `activity_review` table (migration 037). The engine exports the writer from `@enduragent/engine/coach-text-writer`. `createWorkoutCardController` drops `composerEmpty` and prefills through `requestComposerPrefill`, like Activity review's Ask.

- df8343a: User-facing: A new Activity review page, below Calendar, lists your rides by Training Week and shows each ride's facts. When the app asks "Is this the Plan Workout?", answer yes, no, or another day's workout, and the Calendar shows your answer.

  The `plan.calendar` RPC gains `rides`, which runs the match refresher over the active Plan's part of the range and lists cycling rides with a ride-centric Plan Workout match and the Plan's Training Weeks, and `decide-ride`, which confirms a suggestion, turns it down as Extra, or matches the ride to another nearby workout, and refuses with `match-changed` when the match differs from the `expected` one the page showed. The Plan Workout match repository now lets the athlete take back a confirmed heuristic match and confirm a pairing turned down earlier, and never stores a second confirmed match, or a new suggestion, for a workout or ride that already has a confirmed one; `observe` returns null when it stores nothing and leaves an unchanged suggestion as it was. Confirming a match deletes the other suggestions for that workout and that ride, and the new `withdraw` deletes a suggestion or an intervals.icu pairing the system derived, never the athlete's own answers, so both come back when the evidence returns. The match refresher stores no length for a zero-length ride, withdraws an intervals.icu pairing the ride no longer carries, and the Plan page projection prefers a confirmed match over a suggestion. Turning down or moving a ride's match records its current intervals.icu pairing as unpaired, so the pairing does not come back. Matching a ride again to a workout whose intervals.icu pairing the athlete turned down clears that unpaired row (`clearUnpaired`) and stores the athlete's own match.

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

- 3436f66: User-facing: Your Plan now keeps this Training Week and next on intervals.icu, sending each new week 7 days before it starts. Changes you make to a Plan workout in intervals.icu are kept instead of being put back by the app.

  The desktop calendar mirror sends whole Training Weeks and keeps intervals.icu's own read-back of each workout as its baseline. It writes only after re-reading the event and finding it unchanged, and never sends a write that changes nothing. End and Replace remove the old Plan's own workouts from tomorrow on, and leave today's workout and the ones the athlete changed. A new `plan.calendar` call approves weeks and saves the "Approve each week" setting.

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

- b1c59e1: User-facing: The coach now sees each Plan workout's steps and purpose when you ask about your Plan, and knows whether those steps have an FTP behind them.

  The planning read maps a workout's stored `content` to an English `purpose` (the Calendar card's "why" sentence) and to `targets`, its steps on one line in % of FTP only, for example `warm-up 10m 45-65%; 3x (6m 88-94%, 3m 50%); cool-down 8m 45%`. Steps that would pass the 2,000-character limit are left out rather than failing the read. Workouts without content keep the old mapping, and `guidance` is never mapped. The Plan gains `ftpKnown`, read from the store's own athlete, and the `read_plan_reference` description says what `targets` and `ftpKnown` mean.

- 2a0d62e: User-facing: An FTP you choose while building a Plan in Chat is set in intervals.icu when you approve your first two weeks, and no workout is sent before it is. If intervals.icu does not answer, nothing is sent and you can retry, send with targets by feel, or wait.

  FtpFacts now come from the store: the connection, the one FTP, whether a Ride settings record landed, and the latest wellness eFTP, rounded once. The first Approve rereads intervals.icu, writes the chosen FTP with the full Ride record when none is there, uses intervals.icu's FTP when one appeared (the same number included, with no write and no ftp_accepted row), uses the store's synced FTP when the reread fails, and returns ftp-not-set otherwise, leaving the delivery waiting. Before the write, plan_start_ftp records that this Plan is setting the FTP, and nothing is written if that record fails. A later reread that finds the chosen number counts it as set by this Plan, also at Retry or after a crash, and never for another Plan. The ftp_accepted row and the Plan's written outcome are recorded in one transaction right after the write, so both stay when the Approve is then refused or the Plan ends. Migration 040 widens ftp_accepted with plan-estimate and plan-typed bases and adds plan_start_ftp for the first Approve's attempt and outcome. A settings sync runs before the first weeks are sent only when intervals.icu's FTP is not in the store yet; after a write they go out at once. The Approve sheet gains a Your FTP block that stays through a Replace's removal, setting-ftp and ftp-failed states, and "Send with targets by feel" unless intervals.icu already has an FTP; the Calendar gains a first-Plan banner after Not now and the chosen FTP on workout cards until Approve.

- 60bd772: User-facing: When intervals.icu has no FTP, Chat now asks one last question before it builds your Plan: use intervals.icu's estimate, type your FTP, plan a 20-minute FTP test first, or build by feel for now.

  Plan creation gains an `ftp` answer key, an `ftp-question`, and steps up to 10 of 10. Whether the question is asked comes from one live input, FtpFacts: it is asked when intervals.icu is not connected or has no Ride FTP, and never after "No training for now". When intervals.icu has an FTP, the question offers that FTP and the test, and an earlier eFTP, typed or by-feel answer counts as intervals.icu's FTP without making the Draft stale. Workout content gains a `max` target, allowed only in the FTP test's main step, the `ftp-test` zone and kind, and the `set-ftp` reason. With a "test first" answer the Draft builder, now version 4, puts a 60-minute FTP test in the first slot that allows hard training, has 60 minutes under every limit, and comes before the last 7 days ahead of an Event. A Plan Change never shortens the test and counts it as hard training: when a Change takes 60 minutes of hard training from its day, the test moves to the first later day that fits, under the creation answers and every Change still applied, or is removed when none does. The test takes the place of the nearest hard session in its week, which becomes an Endurance ride, or is dropped when the week would otherwise go over its weekly hours. In a fixed Plan where no workout can trade days with the test, it replaces the target day's workout. A Change can now remove a ride the athlete didn't name, when the FTP test takes its place. When only the last 7 days before an Event could hold the test, the question's note and the Plan Change line say so. When no week has room within its weekly hours, or the only days left are in weeks that have already had their hard session, the Plan Change line says that. A no-hard restriction that ends the day before the Event counts as covering the whole Plan. A workout with an all-out step sends no steps to intervals.icu. The FTP itself is written by the first Approve (see ftp-at-approve).

- 1949824: User-facing: Enduragent now uses one FTP, the one in intervals.icu, shows each ride's FTP and FTP history on Activity review, and writes a coach's proposed FTP to intervals.icu only after you confirm. Chat's Change one thing no longer offers Correct FTP, past FTP changes stay in Plan history, and Plan details no longer shows old FTP guidance.
- a94f8f2: `ride-plan-detail` now lines a ride up only with the laps from its original file, never with the laps in intervals.icu's generated FIT, which are intervals.icu's detected intervals rather than the athlete's lap presses. For a ride confirmed to a Plan workout with steps, the first read answers `reading` and downloads `GET /api/v1/activity/{id}/file` once in the background, with a 120 s budget for that one request. The download stops once the body passes 128 MiB, and an answer that isn't a 2xx is closed without reading its body. The file is read off the coach's thread, in a worker with a 256 MiB heap and 10 s to answer, and scanned in one pass for its laps only (FIT, TCX, gzipped or not). Only each lap's start, elapsed and timer seconds come back, and only they are kept, in the new `ride_file_read` and `ride_file_lap` tables (migration 041). The file is never stored.

  A file with one lap answers `one-lap`. These answer `no-laps`: a file with no laps, a GPX, a FIT or TCX that can't be read, and a file whose laps can't be stored. So do a file over 128 MiB, a file with more than 2,000 laps or nested more than 32 deep, a file whose lap starts go backwards, a UTF-16 file, a zip, a gzip that inflates with bytes after it, won't inflate or inflates past 128 MiB, a gzip of a gzip, an XML file whose DOCTYPE has an internal subset, and a file that runs the worker out of memory or past 10 s, which is logged as `ride_file_parse_out_of_memory` or `ride_file_parse_timed_out`. A FIT file counts as unreadable only when the FIT reader rejects the file itself, as with a bad CRC or header; when the reader throws instead, the read fails and is tried again. A ride intervals.icu has no original file for answers `no-file`, kept apart from a file with no laps in `ride_file_read.outcome`. None of these is asked for again.

  A failed download, an answer that isn't a ride file (an HTML page, an empty body, a JSON error, other XML or a gzip cut short), and any other error while reading the file answer `failed`. A lap start corrupted inside the file is read as it stands as long as the lap starts stay in order, so a lap's window can overlap the next lap's; this is accepted, since a download over HTTPS can't corrupt bytes. The request's new `open` field decides what happens next. A read with `open: false` answers `failed` and never downloads. A read with `open: true` downloads again and answers `reading`, unless the read failed less than 10 s ago. Every read answers `reading` while a download runs. The steps detail gains `lapsReadAtMs`. A ride whose laps came from the athlete's own imported FIT file keeps those stored laps, even when intervals.icu also has the ride. A ride with no intervals.icu record still uses its stored laps without the generated-FIT check. That path is unchanged and can't be reached yet. Nothing the athlete sees changes yet.

  For 4c-2: send `open: true` when Activity review opens a ride, and `open: false` while you poll a read that answers `reading`. Any poll interval works, because a poll never retries a failed read. For 4c-3: `lapsReadAtMs` is also set for a `no-laps` or `no-file` read, so "Written before this ride's laps arrived" must also check that the ride has laps.

- 38b4cbd: The `plan.calendar` RPC gains `ride-plan-detail`, a read-only action that compares one ride with the Plan workout it is confirmed to. It returns `not-confirmed` until the match is confirmed and only the planned length for a workout with no content. Otherwise it returns the workout's expanded steps, with watts from the ride's own FTP, and the whole ride's time, load and average power. An FTP test's all-out step has no planned watts, so it is judged on its length only. When the file's laps fit the steps, each step's done time, average power and heart rate come back with a length and a power judgement and rep grouping. Laps fit when none is longer than 1.5 times its step and together they are within 25% of those steps' planned time. The last rest may fold into the cool-down. With one lap fewer than the steps, the last lap's closeness to the rest or to the rest plus cool-down picks the fold or an early stop, and a tie goes to the fold. Laps after the plan count only when the plan's laps add up to the plan. A ride that stops early marks each later step not done, but only when its laps fall short of the plan by more than the larger of 30 s or 5%. When a file has three or more laps and all but the last are within 4 s of each other, those laps fit only when each is as planned for its own step, so a ride whose reps or rests were all off by the same amount still gets its table. A first lap that is as planned for the first two steps together, but not for the first alone, reads as a missed lap press and gets the whole ride only when the file has fewer laps than steps and the laps after it match the steps one further on more often than their own steps. On the larger fit grid the check closes 70 wrong fits and gives up 10 right tables, all from rides with a long warm-up and no cool-down lap press. A ride that ends inside its last step is not forgiven: on the fit grid that would add 354 right tables and 224 wrong ones, a ratio of 0.633 against a bar of 1 in 50. A ride whose laps don't fit, or can't be read, gets the whole ride only. A power series of at most 300 points, by lap in moving time or by time from the start, comes back when the ride has power, its FTP is known and the workout has at most 300 steps. The lap series credits each recording gap in full and takes the lap's pause out of its largest gaps. A device that writes records while paused can have the pause taken from the wrong seconds of a lap, though each lap's line still ends in the right place. intervals.icu streams come only from the ride's own intervals.icu records: the confirmed match's record first while it still belongs to the ride, and a record with power before one with heart rate only. Their offsets are shifted to the ride's start. A ride with no power gets its share of time in the workout zone's heart-rate zones, except an FTP test, which gets no heart-rate comparison. Activity review's ride reads now get the ride's own FTP. Nothing the athlete sees changes yet.
- 9f32ae9: User-facing: In Settings › Spending you can now choose what happens when today's spend reaches your daily cap. Warn keeps the coach answering as before; Stop makes the coach skip new messages until tomorrow or until you raise the cap, and a message you send in the app meanwhile waits and goes out then.

  The daily cap file moves to version 2 with a `mode` of `warn` or `enforce`; a version 1 file reads as `warn` with its amount unchanged, and a version 2 file round-trips instead of falling back to the $0.50 default. The coach engine adapter checks the cap before each of its six turn-running methods and, when the cap is enforced and reached, returns a `spend-cap-reached` refusal without calling the model. An unknown status never refuses. Protocol version 40 adds `capMode` to the spend summary, an optional `mode` to `setDailySpendCap`, and an optional `refusal` to chat, queue and decision results.

- 9ef4f21: User-facing: Every training workout in a new Chat Plan now has real steps, a zone, an estimated load and a line on why it is there, and its Calendar card shows them, with watts from your FTP in intervals.icu or as % of FTP until one is set.

  The creation builder moves to version 3 and stores typed `content` (steps as % of FTP, zone, load, why) on each non-event Draft workout. Plan Changes recompute it. Keeping an intervals.icu edit that changes a workout's length removes it, because the athlete's version is the truth. Undo restores it as it was, and Plans built before it keep no content until a change touches a workout. The `plan.calendar` read gains each workout's `content` and the current outdoor `ftp`, and the Draft card model gains `ftpWatts`. intervals.icu receives exactly what it did before; nothing new is sent.

### Patch Changes

- 6b2d249: User-facing: Stop now ends a reply at once even if you changed the coach in Settings while it was streaming. Changing the coach or deleting the AI key in use during a reply now fails right away with a "try again" message, instead of hanging or sending you to the Setup screen.

  A runtime change (`configureRuntime`) that arrives while a chat turn runs now returns the refusal `busy-replying` before it puts the barrier up, so Stop, the runtime config read and the transcript reads are not queued behind a drain that waits for the whole reply. A catalog pin moves into the replacement's prepare step, so a refused change does not pin the new catalog. The startup refresh still waits for running turns. On a key delete, the desktop maps `busy-replying` to a `runtime-unavailable` refusal and leaves the key and its runtime state as they were.

  The coach protocol version goes to 38, because the new `busy-replying` refusal reason is a wire change.

- 5de1cb7: User-facing: When the old Plan's workouts cannot be removed from your intervals.icu calendar, the new Plan's workouts now wait even if you replace the Plan again, and the active Plan shows "Calendar sync failed. Retry available." (or "Connect to mirror Workouts" while intervals.icu is not connected) instead of "Up to date".
  User-facing: Retry calendar now stays available after repeated failures and removes the old Plan's workouts at once.

  The calendar drain and the Plan library read one barrier from `readCleanupBarrier`: the active Plan's mirror waits while any cleanup of another Plan is not verified, not only the newest one, and the active card shows that cleanup. A failed cleanup always offers Retry. Retry sends `retryCalendar` on the next `plan.list`, which reopens failed cleanups. Automatic cleanup retries keep the 15-minute wait after five failures, and mirror jobs keep their five-failure budget.

## 0.2.0

### Minor Changes

- 0eb83f7: User-facing: When your OpenRouter account runs out of credits, Chat now says so and offers an Add credits button that opens OpenRouter's credits page. Your message stays in Chat, so you can send it again once you have added credits.

  Core classifies an HTTP 402, or OpenRouter's mid-stream `{ code: 402 }` error part, as the new `payment_required` failure ahead of the message-text heuristics. The engine turns it into the new `openrouter-credits` error kind only when the chat model runs on OpenRouter; a 402 from any other provider, and Telegram and the terminal, keep the generic message. The turn is not retried. Chat shows the message under the kept athlete message with Retry, and Add credits calls the existing main-process `openOpenRouterPage("credits")` bridge, so the renderer never builds a URL. The kind lives only on the in-memory turn, so after a relaunch the failed message shows the usual Retry without the credits text.

## 0.1.7

### Patch Changes

- 2fd6f2e: User-facing: Setup and Settings no longer ask for your injury status, so you can start coaching as soon as your AI and training data are connected.

  The `injury-status` Setup row, its intake draft and persistence in the onboarding controller, the `saveIntake` RPC, the `intake` field of `getSetupStatus`, the kernel intake repository, and the `setup.intake.*` and intake error catalog keys are removed. Setup now has two required items. `PROTOCOL_VERSION` moves from 36 to 37. The `intake_flags` table and any row an earlier version saved stay in the store untouched; nothing reads or writes them anymore, and no migration runs.

## 0.1.6

### Patch Changes

- 29e7393: User-facing: Disconnecting Intervals.icu now also removes Enduragent's access on Intervals.icu, and the app asks you to sign in again if Intervals.icu stops accepting your sign-in.

  Disconnect in Settings now revokes the signed-in token on intervals.icu (`disconnect-app`) through a scoped vault read, then deletes it locally even when the revoke fails, and the result line says which happened. A plain API key is only removed locally. Core tracks bearer credentials that intervals.icu rejects: a 401 marks the credential, a 403 is confirmed with one probe of the athlete endpoint, and any successful response clears it. The runtime config snapshot reports this as `intervals.credential_rejected`, and the renderer shows "Sign in again" on the Intervals.icu row and in the sidebar footer.

## 0.1.5

### Patch Changes

- 922c4ad: User-facing: Setup and Settings now show the latest accepted models while keeping an open model choice stable until you finish.

## 0.1.4

### Patch Changes

- a372f86: User-facing: Send /feedback plus a short note from Telegram or Desktop. It goes to the Enduragent authors, not to the coach.

## 0.1.3

### Patch Changes

- 5ecffcc: Route fixed Telegram, terminal, and coach messages through the shared English catalog and preserve message descriptors alongside existing wire text.

  User-facing: The Telegram bot, the terminal setup, and the coach's fixed replies now use your language, and the terminal setup asks for your language when your computer's language is not one it speaks.

## 0.1.2

### Patch Changes

- 39902fa: User-facing: A reviewed Draft can now become your active Plan. Activating closes any Plan that was running and keeps your answers with the new Plan.
- 09c5ca3: Refresh runtime dependencies, including XML parser security fixes and desktop updater compatibility updates.

  User-facing: This update improves the safety of imported files and refreshes the libraries used for coaching and app updates.

- b2ddccb: User-facing: Plan creation in Chat can now build a Draft from your answers, with every week and Workout laid out under your confirmed limits. The Draft keeps the answers it was built from when you edit them.
- 2d0128c: Add the privileged Chat attachment-admission contract and durable queued-Message attachment identities.
- b38ae00: User-facing: Coach answers can now offer a safe Continue in Plan card, resolve Workout date conflicts, retry failed handoffs without duplicates, and recover a Proposal when a local Plan save fails.

  Chat keeps typed Plan handoffs with their transcript turn, while Plan protects athlete-created Workouts and requires review before applying a new date or replacing a coach-owned Workout.

- d6d960f: Chat can securely rebuild a selected Workout handoff and restore its current Plan status after relaunch.

  The daemon resolves local Workout details instead of trusting renderer-provided snapshots, and durable handoffs can be listed by their source conversation.

- 2d09c46: User-facing: Past chats can now be permanently deleted with clear confirmation while imported activities and Plan work stay intact. Chat also keeps its safety note visible when cards stack up, orders those cards consistently, and closes the compact Training context drawer reliably from the keyboard.
- 9ed12a5: User-facing: The Plan page can now read your unfinished Plan creation, your active Plan, and your closed Plans together.
- ae1cbb1: User-facing: When you ask the coach to change your plan in chat, it understands weekdays, session lengths and weekly hours more reliably.
- 918600a: User-facing: Answer the essential Plan questions one at a time in chat by picking from clear choices or writing your own answer, change an earlier answer with Edit, and come back later to pick up where you left off.
- 9a9665f: Add a confirmation before discarding unfinished Plan Creation work in Chat.

  User-facing: Discard an unfinished Plan you started in chat without affecting your current Plan or your chat history.

- c507634: End an active Plan locally before removing tomorrow-onward Plan-owned Intervals workouts, with durable retry and verify-only recovery that preserves today and athlete-created events.
- e649a25: Add display-only Estimated CP from two eligible recent measured-power efforts, including stale and unavailable states, an explanatory tooltip, evidence and route-assumption drawers, and strict isolation from FTP and Plan mutations.
- f6cacbb: Add forward-only race-readiness projections, explicit unavailable and changed-assumption states, refresh recovery, and taper safety refusal without mutating the active Plan.
- b02a1e8: User-facing: Plans now end automatically after their final date and let athletes record the race as Completed or Not completed without changing their saved Plan.
- b87174d: Replace an active Plan atomically while preserving today, verify tomorrow-onward cleanup of the old Plan before writing the replacement’s next seven days, and keep failures recoverable after relaunch.
- 3ad0c39: Show every active Plan week with phase, purpose, status, and planned time, plus a complete authoritative race-week schedule with separate training, race, and total accounting.
- a52086c: Add Plan-scoped settings with immediate persistence and safely auto-apply eligible future workout duration reductions.
- 6546ba5: User-facing: Active Plans can now show one automatic, score-free review of the latest completed week after a successful sync.
- 2567965: User-facing: Plan coach conversations now collect durable training inputs, show a reviewable summary, and create a complete structured Draft before anything can activate or reach the Intervals calendar.

  The Plan composer stays at the bottom, optional Race Course attachment lives inside it, and interrupted intake saves recover from the conversation after relaunch.

- a415177: Add the internal training-history contract, persisted coverage evidence, calendar-aware capture plan, and state composition wiring.

## 0.1.1

### Patch Changes

- 4f99951: Add strict shared contracts for bounded activity analysis results.
- d22fb9a: User-facing: ChatGPT sign-in now finishes promptly after browser approval, shows clear progress, supports cancellation, and can retry coach activation without another login.
- fc9ed36: Add the engine/UI contract package: CoachEngine interface, request/response
  schemas, the TurnEvent union with a reserved streaming variant, AthleteState,
  PROTOCOL_VERSION, and CLI exit-code constants. Arm the contract dependency
  gate in the root check chain.
- 61a8940: Added desktop PKCE sign-in, daemon-owned OAuth profile storage, and keyless runtime configuration for the ChatGPT subscription provider.
- 78971cb: Adds boundary-scoped archived conversation reads (list plus a cursor-namespaced page reader) through the durable transcript store, daemon RPC registry, main-process IPC, and the validated preload bridge. Current-conversation hydration is untouched; the archived surface has no composer, retry, or resume path. Protocol version moves to 11 because the wire method set grew.
- 1977c1b: Added provider-reported OpenRouter costs and aggregate authenticated spend methods for the desktop client.
- 2e437f8: Add the privileged Desktop Telegram control plane with serialized suspend, resume, and generation-drain authority; truthful mutation outcomes; and one home-bound encrypted token-and-bot profile without exposing token material to the renderer.
- 810b29e: Add bounded, cursor-stable transcript pagination for the canonical Desktop conversation across the durable store, daemon RPC, main-process IPC, and validated preload bridge.
- e09a645: Project verified curve evidence into a bounded Power Progress training contract with independent freshness, stale-last-good failure context, and no raw provider data.
- 67174e9: Add authenticated intake persistence and in-memory runtime configuration operations to the daemon wire.
- aebc383: User-facing: Desktop ride reviews can now save FIT or GPX files, and the visible training plan can be saved as a ZIP of ZWO, MRC, ERG, or FIT workouts.

  Keep export credentials, provider identifiers, file paths, and downloaded bytes in trusted processes; enforce bounded downloads and atomically publish private mode-0600 files selected through the native save dialog.
