# Plan creation takes three inputs, fills the athlete's week from intervals.icu, and shows a live Plan preview; today's workout gets one-tap "Life happened"

Status: Proposed (2026-12-04). Waiting for operator review. No implementation code until the operator approves this ADR.

**Design boards:** [ADR-0094 30-second Plan creation](https://claude.ai/artifact/JHhy9iodVa8gXyG2L6bshy) (Claude Design canvas, 7 boards; see [Boards](#boards)).
**Amends:** the Plan Creation production spec (`docs/initiatives/plan-page/plan-creation-production-spec-2026-08-30.md`, local), in the places listed under [Spec and ADR amendments](#spec-and-adr-amendments). ADR-0092 (`docs/adr/0092-desktop-calendar-keeps-this-training-week-and-next-on-intervals-icu.md`, local like the spec) stays as written; Life happened uses its conditional write.
**Evidence:** `research_notes/plan-creation-study/plan-builder-benchmark-2026-12.md` (workspace root, outside this repo), and the December 2026 desktop audit ([PR 1404](https://github.com/yerzhansa/enduragent/pull/1404), findings B3-1 and B3-2).

Plan creation on `main` (69b1003cf) is a 10-question intake in the Coach Chat: goal, Plan length, schedule mode, availability, start timing, commitments, baseline, success, Training Restriction and FTP (`PLAN_CREATION_ANSWER_KEYS`, [plan-creation-answer.ts:15](../../packages/coach-contract/src/plan-creation-answer.ts)). The audit counted 10 questions, not 9 (B3-1). It locks the composer until each answer is in. It asks for weekly hours as three fixed ranges, even when intervals.icu holds months of the athlete's rides. Only the race list comes from intervals.icu. The Draft appears only after the last answer, as a list of weeks with no phase overview and no inline edits. Two answers do not change the Plan at all: success and the fitness outcome feed only the input fingerprint. Free-text commitments go through a "Did I read this right?" loop that blocks the preview until the athlete confirms.

## Decisions

- **Three inputs, then a live preview, in one Coach Chat card.** The inputs are Goal, Your usual week, and Anything to plan around. Each step is one question, so the spec's "one unanswered question at a time" still holds. The composer stays unlocked throughout; the athlete can talk to the coach at any step.
- **Goal is one tap.**
  - Races come from the intervals.icu calendar (RACE_A, RACE_B, RACE_C), shown as equal, unselected rows with date, priority and weeks away. Tapping one is the confirmation the spec asks for. "Another event" takes a name and a date.
  - Without a race, the athlete picks a focus: Raise FTP, Endurance, Climbing or General fitness, with an 8 weeks / 12 weeks pill set to 8.
- **Your usual week is filled in from the last 6 weeks of rides, and "Looks right" accepts it.** Hours a week, ride days and longest ride are each shown with their source and stay editable. A "My ride days change from week to week" box switches to a Flexible schedule. With no usable history, the step offers three starting weeks and asks how the athlete has ridden lately (board 2b).
- **Anything to plan around is one optional field, empty by default.** Typed text becomes typed limits, shown at once as removable chips. Only the limits are stored, never the words. An empty field is an explicit "none": its button reads Skip. There is no confirmation loop.
- **The preview builds on every change and needs no model call.** It shows the phase overview, Weeks 1 and 2 in full, and the rest on demand. Start date, hours, days, longest ride and FTP are editable in place. Quick changes ("One less hard day", "Longer weekend ride", "Start a week later") send one message to the same Coach Chat, which answers by changing the same typed inputs.
- **Nothing is asked that the builder ignores.** Success is deleted. Baseline, schedule mode, start date and FTP are derived and shown, not asked.
- **Activate Plan works as before.** Weeks 1 and 2 go to intervals.icu after the athlete approves the Change Set (ADR-0092). "Close and activate?" still guards an active Plan.
- **Life happened is one tap on today's workout.** "Only 45 min today", "Can't ride today" and "Tired or sick" change today's workout at once, show a one-line result, and offer Undo. Anything past today keeps a confirm. This is the only place a training change applies without a separate confirm; see [Life happened](#life-happened). This line is the operator's decision.

## Audit of the 10 answer keys

"Builder use" is what [creation-draft-builder.ts](../../packages/sport-cycling/src/creation-draft-builder.ts), [creation-week-sessions.ts](../../packages/sport-cycling/src/creation-week-sessions.ts) and [plan-builder.ts](../../packages/sport-cycling/src/plan-builder.ts) do with the answer. "intervals.icu" is what the desktop already holds locally after a sync.

| # | Key | Asked today | Builder use | intervals.icu holds | v2 |
|---|---|---|---|---|---|
| 1 | `goal` | Synced events as unselected rows, "Event not listed", "Improve without an event", then a fitness outcome. | Event date sets the end and the taper; events over 24 weeks out become a 12-week base Plan. Fitness `outcome` is not read. | RACE_A/B/C events with name and date, through `eventSources` ([goal-event-candidate-source.ts](../../packages/coach/src/goal-event-candidate-source.ts)). | **Ask, one tap.** Races pre-listed. Focus replaces outcome and now changes the build. |
| 2 | `plan-length` | Fitness only: 4, 8, 12 or 16 weeks. | Number of weeks. | Not applicable. Event Plans compute it from the date. | **Folded into Goal.** An 8 / 12 weeks pill set to 8, visible next to the focus. |
| 3 | `schedule-mode` | Fixed or Flexible. | Fixed places workouts on usable weekdays; Flexible keeps a weekly pool of 3, 4 or 5 by hours. | Ride weekdays over the last 6 weeks. | **Derived, shown.** Fixed when 2 or more weekdays recur; the "days change" box switches to Flexible. |
| 4 | `availability` | Weekly hours as 6 / 8 / 10 h, a typed longest ride, usable weekdays. | `weeklyHoursLimit` sets the volume tier (≤6 low, ≤10 medium, else high) and the weekly cap; `longestWorkoutHours` caps the long ride; weekdays place workouts ([creation-week-sessions.ts:104-119](../../packages/sport-cycling/src/creation-week-sessions.ts)). | Every ride's date, moving time and load, backfilled to 1900 ([backfill.ts:68](../../packages/coach/src/backfill.ts)), read per window by `createTrainingHistoryReader` ([training-history-reader.ts:574](../../packages/kernel/src/store/training-history-reader.ts)). | **Derived, shown, one tap to accept.** Rules below. |
| 5 | `start-timing` | Start now or on a picked date. | `creationStart`. | Not applicable. | **Not asked.** Default is the next first day of the week (ADR-0092); editable in the preview. |
| 6 | `commitments` | Free text, translated, then "Did I read this right?" with confirm, clarify or cancel; the preview waits. | Rules: weekday duration, weekday unavailable, no hard on a weekday, time off. | Nothing reliable. | **Optional Step 3, as chips.** No confirm loop. Adds a group-ride rule. |
| 7 | `baseline` | Regular, occasional, starting again. | `regular` → intermediate, otherwise beginner. That picks the periodization model and the build-to-recovery ratio. | Weeks with rides in the last 6. A `BaselineEvidenceSource` port exists ([plan-creation-operations.ts:67](../../packages/coach/src/plan-creation-operations.ts)), but its default returns `undefined` (line 92) and [composition.ts:509-530](../../packages/coach/src/composition.ts) never passes one, so it is always asked. | **Derived.** Asked only on board 2b, when there is no history. |
| 8 | `success` | Event: finish comfortably, finish fast, race for a result. Fitness: four choices or own words. | **None.** It feeds the fingerprint, and activation copies its label into the Plan's `primaryGoal` text ([plan-creation-operations.ts:594](../../packages/coach/src/plan-creation-operations.ts)). | Not applicable. | **Deleted.** `primaryGoal` becomes the event name or the focus. |
| 9 | `restriction` | None, no training, no hard training, or a maximum duration, each with an optional end date. | Rules in `rulesFor`. | Nothing. | **Optional Step 3, as chips.** Empty is an explicit none. |
| 10 | `ftp` | Asked unless intervals.icu has an FTP: eFTP, test first, typed, by feel. | Sets watts in every step, or places an FTP test. | FTP, or an eFTP estimate, through `createStoredFtpFacts` ([plan-creation-ftp-facts.ts:35](../../packages/coach/src/plan-creation-ftp-facts.ts)). | **Derived.** Without an FTP, the preview's FTP chip shows the eFTP estimate or "by feel"; the athlete can change it there. |

### How the usual week is derived

- **Window.** The last 6 complete Training Weeks before today, starting on the region's first day of the week (ADR-0092). Per-week sums work like `recentWeeksOf` ([plan-calendar-verdict-facts.ts:60](../../packages/coach/src/plan-calendar-verdict-facts.ts)): rides, `movingSeconds ?? elapsedSeconds`, and load.
- **Only covered windows count.** The history is used only when `training_history_coverage_commit` covers the whole window. Otherwise, or with no rides in it, the step shows board 2b.
- **Hours a week:** the mean of the 3 fullest of the 6 weeks, rounded to the nearest half hour. A holiday or sick week should not lower the cap. On the board: 7.1, 7.0 and 6.9 h give 7 h.
- **Ride days:** weekdays with a ride in at least 3 of the 6 weeks. Two or more such days give Fixed; fewer give Flexible, shown with the box ticked.
- **Longest ride:** the longest single ride in the window, rounded to the nearest half hour, at least 1 h. On the board, 3 h 02 gives 3 h.
- **Baseline:** weeks with at least one ride. 5 or 6 → regular, 2 to 4 → occasional, 0 or 1 → starting again.
- **Precedence** follows the spec: an edited value, then an active saved schedule preference (`athlete_preference`), then history, then the 2b presets. The source of each value is stored with it.
- The step shows the 6 weekly bars and one source line per value, so nothing is silently defaulted.

## Benchmark evidence

From `plan-builder-benchmark-2026-12.md`. Tags are the benchmark's own.

- **JOIN asks 3 inputs:** cycling level, goal, and hours per day ([help](https://help.join.cc/hc/en-150/articles/4402679265809), edited 2026-08-28) `[PRIMARY-DOC]`. It derives level and eFTP from 42 days of Strava history `[PRIMARY-DOC]`. This ADR keeps three inputs and derives more of them.
- **TrainerRoad pre-fills nearly every value and marks it "Recommended"**, then offers "Restore Schedule" after an edit `[OBSERVED]`. Its review shows a vertical phase timeline before "Add to Calendar" `[OBSERVED]`. This ADR uses the same pattern for the usual week and the preview's phase overview.
- **TrainerRoad users asked twice in 2026 to be asked about availability before the schedule** ([forum, 2026-02-19](https://www.trainerroad.com/forum/t/plan-builder-should-ask-about-your-availability-before-creating-the-schedule/111290)) `[USER-REPORT]`. So the week is a step of its own that "Looks right" accepts, not a silent default.
- **Athletica asks for a target time and free text, then says neither shapes the plan** ([2026-09-17](https://forum.athletica.ai/t/how-much-does-athletica-actually-use-the-race-target-time/5036), [2026-09-03](https://forum.athletica.ai/t/new-plan-builder-question/5019)) `[PRIMARY-DOC]` staff. Enduragent's success answer has the same flaw (row 8), so it goes.
- **Athletica's plan generation takes "a few minutes" up to "overnight"** ([2026-01-03](https://forum.athletica.ai/t/plan-builder-got-broken/4575)) `[PRIMARY-DOC]` staff. Enduragent's builder is deterministic and local, so the preview can rebuild on every change.
- **"I only have 45 minutes today" is one tap or one click elsewhere.**
  - JOIN: "Adjust availability for: Complete week / This day"; a day's override always wins ([help](https://help.join.cc/hc/en-150/articles/4404769608721)) `[OBSERVED]`, `[PRIMARY-DOC]`.
  - TrainerRoad: Workout Alternates, "Shorter", then "Replace" ([help](https://support.trainerroad.com/hc/en-us/articles/4402284012571)) `[PRIMARY-DOC]`.
  - Athletica: Workout Wizard "Short on Time" `[PRIMARY-DOC]`.
- **Illness:** JOIN's "Sick or Injured" plans 2 rest days `[PRIMARY-DOC]`; TrainerRoad has "Illness" in Training Adjustments `[PRIMARY-DOC]`; Athletica has none `[USER-REPORT]`.
- **All three apply day-to-day changes without asking** ([TrainerRoad blog, 2026-11-02](https://www.trainerroad.com/blog/how-does-trainerroad-adjust-your-training-plan-automatically/)) `[PRIMARY-DOC]`. Athletica users complain of cuts "with no reason given" ([2026-11-12](https://forum.athletica.ai/t/reduced-sessions-but-no-reason-given-and-an-argument-with-the-coach/5113)) `[USER-REPORT]`. So Life happened applies only what the athlete tapped, says what changed in one line, and offers Undo.

## v2 data contract

In [plan-creation.ts](../../packages/coach-contract/src/plan-creation.ts) and [plan-creation-answer.ts](../../packages/coach-contract/src/plan-creation-answer.ts). Shapes are written as TypeScript types for review; the code uses Zod schemas, as today.

```ts
export const PLAN_CREATION_INPUT_KEYS = ["goal", "week", "limits", "overrides"] as const;

type PlanCreationGoal =
  | { kind: "event-candidate"; candidateId: string } // a synced race; the tap is the confirmation
  | { kind: "event-manual"; name: string; date: CivilDate }
  | { kind: "focus"; focus: "raise-ftp" | "endurance" | "climbing" | "general"; weeks: 8 | 12 };

type PlanCreationWeek = {
  mode: "fixed" | "flexible";
  weeklyHoursLimit: number; // 1 to 30, half-hour steps
  longestWorkoutHours: number; // 1 to 8, half-hour steps
  usableWeekdays: Weekday[]; // fixed only; 1 to 7 days
  baseline: "regular" | "occasional" | "starting-again";
  source:
    | { kind: "history"; windowStart: CivilDate; windowEnd: CivilDate }
    | { kind: "preference"; preferenceId: string }
    | { kind: "preset"; preset: "3-days-4h" | "4-days-6h" | "5-days-8h" }
    | { kind: "athlete" };
};

type PlanCreationLimitRule =
  | { kind: "weekday-duration"; day: Weekday; minutes: number }
  | { kind: "weekday-unavailable"; day: Weekday }
  | { kind: "hard-weekday"; day: Weekday } // no hard workout on this weekday
  | { kind: "fixed-ride"; day: Weekday; minutes: number; effort: "easy" | "hard" } // new: group ride
  | { kind: "time-off"; start: CivilDate; end: CivilDate }
  | { kind: "date-duration"; date: CivilDate; minutes: number } // new: Life happened
  | { kind: "no-training" | "no-hard-training"; start?: CivilDate; end?: CivilDate }
  | { kind: "max-duration"; minutes: number; start?: CivilDate; end?: CivilDate };

type PlanCreationLimits = { rules: PlanCreationLimitRule[] }; // [] is an explicit "none"

type PlanCreationOverrides = {
  start?: CivilDate;
  ftp?: { kind: "eftp" | "typed"; watts: number } | { kind: "test-first" | "by-feel" | "intervals-ftp" };
  maxHardSessionsPerWeek?: 1 | 2 | 3; // "One less hard day"
};

type PlanCreationInput = {
  version: 2;
  goal: PlanCreationGoal;
  week: PlanCreationWeek;
  limits: PlanCreationLimits;
  overrides: PlanCreationOverrides;
  history: { weeks: { start: CivilDate; rides: number; seconds: number }[]; longestRideSeconds: number } | null;
};
```

- **The Draft carries its input.** `PlanCreationDraft` gains `input: PlanCreationInput`. `answeredSummaries` becomes optional and is written only by legacy Drafts. `inputFingerprint` hashes the canonical `input`, the builder id and version, and today.
- **One reader for confirmed limits.** A new `draftLimitsOf(draft)` returns availability, restriction and rules from `input`, or from `answeredSummaries` for a legacy Draft. It replaces the direct reads in [plan-change-rules.ts:4](../../packages/coach/src/plan-change-rules.ts), [plan-change-operations.ts:147 and 594](../../packages/coach/src/plan-change-operations.ts) and [plan-start-ftp.ts:44-56](../../packages/coach/src/plan-start-ftp.ts). Active Plans stored in `plan_revision.snapshot_json` keep parsing and keep working with Plan Change.
- **No migration.**
  - `plan_creation_answer.answer_key` is free text and `value_json` is JSON ([029_planning_domain.sql](../../packages/kernel/src/store/migrations/029_planning_domain.sql)), so v2 writes `goal`, `week`, `limits` and `overrides` rows into the same append-only table.
  - `planning_command.command_name` is a CHECK list, and SQLite cannot change a CHECK without rebuilding the table. So v2 adds no command name: `set` is recorded as `plan_creation.answer`, `activate` and `discard` keep theirs, and the two queries are not recorded.
  - `plan_creation` and `plan_creation_draft_revision` keep their columns.
- **`review` is retired for v2 creations.** A v2 creation stays `in-progress` until Activate, which writes its first Draft revision and sets `activated` in one update. The table's CHECK allows that, and its triggers block only updates to finished rows and deletes (migration lines 635-646). `review` stays valid for legacy rows. Because a revision is written only at activation, live edits do not grow the append-only revision table.
- **Operations.**
  - `plan_creation.start`, `discard` and `plan.close`: unchanged.
  - `plan_creation.set {key, value}` replaces the answer operation and keeps its command name. It stores one input and returns the card model with a fresh preview.
  - `plan_creation.read_limits {text}` is a query. It runs one bounded `translateIntent` call against the `PlanCreationLimitRule[]` schema and returns the rules, plus `unread: true` if part of the text matched nothing. It stores nothing. The client then calls `set limits`.
  - `plan_creation.preview` becomes a pure query. It builds in memory and stores nothing.
  - `plan_creation.activate {outputFingerprint}` rebuilds from the stored inputs. If the fingerprint matches, it stores the Draft revision and activates in one transaction. If not, it returns `draft-changed` with the new preview, for example after a sync.
  - Rejections: `not-ready` (no goal or week), `no-workouts`, `draft-changed`. `commitments-pending` is deleted.
- **Card model.** `{ status, step: "goal" | "week" | "limits" | "preview", goal?, week: { value, prefill }, limits, overrides, preview: PlanCreationDraft | null, history }`. `openQuestion`, `pendingCheck`, `pendingCommitment`, `readiness` and `answeredSummaries` leave the card model.
- **Unfinished v1 creations convert on read.** Goal stays. `schedule-mode`, `availability` and `baseline` become `week` (source `athlete`). A confirmed `commitments` answer and `restriction` become `limits` rules. `plan-length` becomes the focus weeks (4 → 8, 16 → 12) with focus `general`. `success` and `start-timing` are dropped. A creation in `review` keeps that status; its next preview is a v2 build, and Activate writes the next revision. The append-only v1 rows stay as they are.

## What gets deleted

About 3,500 lines go, before their replacements. All of it lands in slice 3.

- **Coach** ([packages/coach/src](../../packages/coach/src)):
  - `plan-creation-answer-flow.ts` (232 lines): question order, goal-run and schedule-mode-run invalidation, `asksFtp`.
  - `plan-creation-checks.ts` (391): the answer checks for commitments, authored success and typed event names.
  - `plan-creation-answers.ts` (788): question copy, summaries, `earlierDraftAnswers` and the open-question projection. Replaced by a small `plan-creation-input.ts`.
  - `plan-creation-start.ts` (97): the start-timing question. `goalEventDate` moves to `plan-creation-input.ts`.
  - The answer, check and commitment branches of `plan-creation-operations.ts` (701).
- **Contract:** the 10 answer schemas and `PLAN_CREATION_ANSWER_KEYS`; `PlanCreationOpenQuestionSchema` and its "question N of 10" counter; `PlanCreationPendingCommitmentSchema`; the `check-submit`, `check-action`, `commitments-interpret`, `commitments-confirm` and `commitments-cancel` inputs; the `commitments-pending` rejection.
- **Renderer** ([apps/desktop-renderer/src/ui/chat](../../apps/desktop-renderer/src/ui/chat)):
  - `PlanCreationQuestionCard.tsx` (728), `PlanCreationHeader.tsx` (122), `PlanCreationSummary.tsx` (69), `plan-creation-choices.tsx` (158), `plan-creation-progress.ts` (42).
  - `PlanCreationCards.tsx` (435) and `PlanCreationDraftCards.tsx` (483), replaced by the flow card and the preview card.
  - The Plan creation use of `AnswerCheckCard.tsx`; Plan Change keeps its own use.
  - The composer lock: "Finish the Plan question above" and the untranslated "Finish the correction above" ([state/adapters/chat.ts:678-682](../../apps/desktop-renderer/src/state/adapters/chat.ts), `ui/chat/copy.ts:78-81`).
  - The `answeredSummaries` reads in `chat/controller.ts`, `page-wiring.ts` and `plan/creation-title.ts` move to `input`.
- **End-to-end specs:** `plan-creation-slice1` to `slice5`, `commitments`, `draft-honours-answers` and `synced-race-goal` are replaced by the v2 specs in slice 3.
- **Verification model:** `verification/models/verify-calendar-wiring` checks `planCreationEditingKey === "ftp"`. Slice 3 updates its facts to the FTP chip.
- Audit findings B3-1 (10 questions) and B3-2 (Continue under the composer at 760 px) go away with these files.

## How the builder uses the input and the history

`buildCreationDraft` takes `PlanCreationInput` in place of `CreationDraftInput`. Unchanged: weeks capped at 24, events over 24 weeks out start with a 12-week base Plan, the pinned event workout, FTP-test placement, and the Flexible pool size (3, 4 or 5 by hours).

- **Volume and caps** come from `week`, as today: weekly cap, volume tier, long-ride cap, usable weekdays or the Flexible pool.
- **Starting point** comes from `week.baseline`, now derived from history. `regular` keeps mapping to intermediate and the rest to beginner, so derived and answered baselines build the same Plan.
- **Focus changes the build.** Today a fitness goal always means `goalType: "general"`, and the outcome is ignored. `selectPeriodizationModel` ([periodization.ts:136](../../packages/sport-cycling/src/periodization.ts)) gives beginners the linear model, and any other Plan of 8 weeks or less the reverse linear model, which opens with VO2max.
  - For fitness Plans, focus picks the model for every non-beginner: Raise FTP → block (aerobic, threshold, VO2max); Endurance → polarized; Climbing → pyramidal; General fitness → pyramidal. So an 8-week fitness Plan no longer opens with VO2max.
  - Beginners keep the linear model for every focus; focus changes only their workout mix.
  - Two workout-mix features are new: Endurance grows the long ride week by week inside its cap, and Climbing uses longer threshold intervals.
  - Event Plans keep today's model choice.
  - A builder test proves that the same week with each focus gives a different phase mix.
- **Limits.**
  - Rules apply through `rulesFor` as today.
  - `restriction` becomes a list; when windows overlap, the strictest rule wins.
  - `fixed-ride` places a pinned "Group ride" on its weekday every week and counts its minutes against the weekly cap. When `effort` is `hard`, it counts as one of that week's hard sessions.
  - `date-duration` caps one date.
- **Overrides.** `start` replaces the default start; `ftp` replaces the derived FTP; `maxHardSessionsPerWeek` caps `hardSessionCount` ([creation-week-sessions.ts:207](../../packages/sport-cycling/src/creation-week-sessions.ts)).
- **The preview text is the builder's output.** The phase overview, totals and weekly bars come from the Draft, with no model call. On the Preview board, the 16 weeks, the Base, Build and Peak blocks, the easier weeks 4, 8 and 12, and the Week 1 and 2 workouts are this builder's output for the board's inputs.

## Life happened

Today's workout on the Calendar opens a small popover (board 5). Each option is one Plan Change from a fixed list, so no text has to be interpreted.

| Option | Plan Change | Result |
|---|---|---|
| Only 45 min today | `date-duration {date: today, minutes: 45}` | The same kind of ride, cut to 45 min. |
| Can't ride today | `time-off {start: today, end: today}` | Rest today. Nothing moves onto later days; the spec's no-stacking rule stays. |
| Tired or sick | `time-off` today. A second button, "Keep it easy until I feel better", proposes `no-hard-training {start: tomorrow}`. | Rest today. The second button lists the hard workouts that become easy rides and needs its own tap. The restriction lasts at most 7 days and ends when the athlete taps "I feel better". Only the restriction is stored, never a symptom. |

- **A missed workout needs no action.** The Plan never moves it to a later day. If today is a rest day, the missed card in this Training Week offers "Ride it today". It changes a past date, so it is a normal Plan Change with its confirm. Board 5 does not draw this card.
- **These rules are the same types as the creation limits.** Plan Change applies them with the builder's `rulesFor` to the affected dates only. Undo is the existing `inverse` Plan Change. Both write through ADR-0092's conditional write. No second rule language is needed.
- **The confirm line (operator's decision).**
  - A Life happened option that changes only today's workout applies on tap. The tap is the confirm, because the athlete picked the exact change from a fixed list.
  - The result shows as one line ("Today's ride is now 45 min, on intervals.icu too.") with Undo. Undo works until the athlete rides or the day ends, and it puts back the earlier workout with the same conditional write.
  - If today's workout was changed in intervals.icu, the tap opens the normal confirm with "Replaces your intervals.icu edit" instead.
  - Everything else keeps its confirm: anything past today (the rest of "Tired or sick", "Ride it today"), FTP, goal, events, the weekly limits, recurring rules, and anything typed in the Coach Chat ("I only have 45 minutes today" in Chat is a proposal with one Apply).
  - If the operator keeps "no Auto-apply in any form", each option opens a one-line confirm in the same popover, which makes it two taps. Nothing else in this ADR changes.
- **Weekly.** "Away this week" is `time-off` over the dates. A "Busy week" hours cap for one Training Week would be a `week-duration` rule with the same shape. It is left out until it is asked for.

## Spec and ADR amendments

| Spec rule (line) | Change |
|---|---|
| "Ask for usable weekdays only when reliable availability is missing." (226); "Derive a Crucial fact only from reliable synchronized or saved data." (103) | Six covered weeks of synced rides count as reliable. The schedule mode is derived from ride-day regularity and shown with a box to change it. The benchmark's conflict 2 had said it cannot be derived. |
| Success: "Require one explicit success choice before Draft preview." (164-170) | Deleted. The builder never read it. Focus replaces the fitness outcome. |
| Commitments: interpret, confirm, clarify, block generation until resolved (215-222) | Replaced by chips: the limits show at once and can be removed with one tap. A part that matched nothing shows one line, "Not used: …", and the text is not kept. |
| Start date: "Default to the next valid Plan day." (157) | The default is the next first day of the week (ADR-0092), editable in the preview. |
| "Require explicit confirmation before every training mutation. There is no Auto-apply." (345); "Do not add Auto-apply in any form." (589) | Exception: the three Life happened options apply on tap to today's workout only, with a one-line result and Undo. Their effects past today, and "Ride it today", keep a confirm. Operator's call. |
| "Never silently default a Crucial fact." (105); the benchmark's fields table ("None preselected" for Plan length) | The fitness Plan length starts on 8 weeks. It sits next to the focus tiles, the focus tap confirms both, and the preview shows it with Change. |
| "Require confirmation for a synchronized candidate." (189) | Tapping a synced race row is that confirmation; there is no second confirm. The rows stay unselected, so nothing is inferred from proximity or priority. |
| "Ask Fitness outcome, Plan length, and explicit success in Fitness mode." (194) | Focus replaces outcome and success; Plan length is the 8 / 12 weeks pill. |
| Vocabulary (line 64) | Plan creation keeps "new Plan", "close" and "activate" ("Activate Plan", "Close and activate?"). The shipped Calendar's "Replace Plan" and "End Plan" are out of scope here; the benchmark's conflict 4 stays open. |

## Considered options

- **Keep the 10 questions and pre-fill them from history.** This is fewer taps but the same structure. It keeps success and the commitment loop, and it still shows nothing until the end. Rejected.
- **One form with every field on it.** This is the fastest on paper. It breaks "one unanswered question at a time" and the benchmark's "too many controls" trap (Athletica). Rejected.
- **Show the derived week without a confirm step.** This is TrainerRoad's 2024-25 pattern, and its users asked twice to be asked first. Rejected; the week is a step that "Looks right" accepts.
- **Keep success as an optional field.** That is Athletica's trap 3. Rejected until the builder uses it.
- **Store the commitment text and re-read it later.** The spec stores operational limits only. Rejected.
- **Apply Life happened without Undo, like the competitors.** Their users complain about changes they did not see. Rejected; every change shows one line and offers Undo.

## Consequences

- The happy path is 4 taps: the race, "Looks right", Skip, "Activate Plan". It is 5 to the head unit, with ADR-0092's Approve, and one more when a Plan is already active.
- The 30 seconds is a target, not a measurement. Slice 3's end-to-end spec measures from the first card to the preview and fails if it takes more than 30 seconds with a fake intervals.icu.
- The preview rebuilds on every edit, so the build must stay fast. Slice 2 adds a builder timing test for a 24-week Plan.
- A Plan built from history depends on sync freshness. Activation re-checks the fingerprint, so a sync between preview and activation shows the changed Draft instead of activating a stale one.
- Plan Change keeps working on every Plan activated before v2, through `draftLimitsOf`.
- Usage events: ADR-0091's catalog is not in the code yet. When it lands, Plan creation's events are step reached, input source (history, preset, athlete) and activate. They never carry limit text or Plan content.
- This ADR leaves ADR-0093 (one Coach Chat) unchanged. The boards keep New chat and Past chats in the rail.

## Implementation plan

Four PRs. Each one passes its own tests and is shippable alone. Slices 1 and 2 change nothing the athlete sees. Slice 4 needs only slice 1, so it can land before slice 3.

1. **Contract and history evidence** (`coach-contract`, `coach`).
   - v2 schemas and `draftLimitsOf`, with the Plan Change and Plan-start FTP readers switched to it.
   - `deriveUsualWeek(history, coverage, preference, today)` as a pure function. Wire the baseline and week evidence sources in `composition.ts`.
   - Check: unit tests for full, gapped, uncovered and holiday windows; legacy `plan_revision` snapshot fixtures parse and feed Plan Change; existing e2e specs stay green.
2. **Builder v2** (`sport-cycling`).
   - `buildCreationDraft(PlanCreationInput)`: focus models, Endurance long-ride growth, Climbing's longer threshold intervals, the `fixed-ride` and `date-duration` rules, restriction lists, `maxHardSessionsPerWeek`, and the ADR-0092 start default.
   - The v1 adapter stays until slice 3 so the old intake keeps working.
   - Check: golden Drafts per focus, rule tests, and the 24-week timing test.
3. **Three inputs, live preview, and the deletions** (`coach`, renderer).
   - The new operations, `review` retired for v2, the flow card, the preview card with inline edits and quick changes, `read_limits`, v1 conversion, and every deletion above.
   - Check:
     - new e2e specs: race, focus, no history, limits, inline edit, `draft-changed`, and the 30-second timing, run red then green;
     - design parity against boards 1 to 4 with `desktop/verification/models/verify-design-parity/scripts/{render-boards,dom-sampler,audit-parity}.ts`;
     - WCAG contrast;
     - the 760 px width.
4. **Life happened** (`coach` Plan Change, Calendar).
   - The popover, the three options, the "Keep it easy" follow-up, "Ride it today" as a confirmed Plan Change, Undo through `inverse`, and the edited-in-intervals.icu fallback.
   - Check:
     - e2e with a fake intervals.icu proving one write per tap and one per Undo, and no write past today without a confirm;
     - the `verification/models/verify-calendar-machines` TLA+ models and rule-to-test table updated for the new transitions of a workout's intervals.icu copy (tap and Undo);
     - design parity against board 5.

## Boards

Canvas: <https://claude.ai/artifact/JHhy9iodVa8gXyG2L6bshy>. They are built from `@enduragent/ui` tokens (type 12/14/16/20/24 px, radii 3/6/12/9999 px, `--*` colours) and from hidden-app screenshots of `main` 69b1003cf. Race, history and FTP are synthetic.

| Board | What it shows |
|---|---|
| [1 · Goal](https://claude.ai/artifact/JHhy9iodVa8gXyG2L6bshy#artboard-Main.dc.html) | Two intervals.icu races, "Another event", four focus tiles, 8 / 12 weeks. |
| [2 · Your usual week](https://claude.ai/artifact/JHhy9iodVa8gXyG2L6bshy#artboard-Week.dc.html) | 6 weekly bars, 7 h, Tue · Thu · Sat · Sun, longest 3 h, the "days change" box, Looks right. |
| [2b · No ride history](https://claude.ai/artifact/JHhy9iodVa8gXyG2L6bshy#artboard-NoHistory.dc.html) | Three starting weeks, "Set my own", and "How have you ridden lately?". |
| [3 · Anything to plan around](https://claude.ai/artifact/JHhy9iodVa8gXyG2L6bshy#artboard-Limits.dc.html) | The field, three limit chips, quick-add chips, Continue or Skip. |
| [4 · Live Plan preview](https://claude.ai/artifact/JHhy9iodVa8gXyG2L6bshy#artboard-Preview.dc.html) | Answers with Change, inline-edit chips, the 16-week phase chart, Weeks 1 and 2, quick changes, Activate Plan. |
| [5 · Life happened](https://claude.ai/artifact/JHhy9iodVa8gXyG2L6bshy#artboard-LifeHappened.dc.html) | Today's workout popover with three options, and the result with Undo. |
| [0 · Today on main](https://claude.ai/artifact/JHhy9iodVa8gXyG2L6bshy#artboard-Before.dc.html) | Four screenshots: question 1 of 10, question 4 of 10, the Draft review, and the Calendar. |

### Where the boards differ from the brief

- Step 2 adds the "My ride days change from week to week" box, because the builder needs Fixed or Flexible and history cannot always tell.
- Board 2b adds a fourth input, "How have you ridden lately?", shown only with no history.
- The 8 / 12 weeks pill starts on 8 weeks; it is visible next to the focus tiles.
- The preview footer keeps ADR-0092's approval: "Weeks 1 and 2 go to intervals.icu after you approve them."
- Board 5 draws the popover on today's workout only; the missed-workout card ("Ride it today") is not drawn.
- Board 5's "Tired or sick" line reads "Easy rides or rest until you feel better." Under this ADR the tap changes only today; the days after need the "Keep it easy until I feel better" button, which the board does not draw.
- The goal-fit line (benchmark, "copy" item 3) is not drawn. It needs its own rule first.
- The Training context panel is shown closed, and the rail keeps New chat and Past chats (ADR-0093 is separate).
- The copy follows the one-sentence UI copy rule from the unmerged `feat/ui-copy-standard` branch. "Plan Workout" stays allowed.
