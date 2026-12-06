---
name: verify-calendar-life-happened
description: Formally verify the Calendar's Life happened feature with TLC TLA+ models - the renderer controller's popovers and busy flag, the coach daemon's tap beside Main Chat's pending Plan Change, Undo, rides and Flexible Plan choices, and Keep it easy until I feel better. Use before or after changing apps/desktop-renderer/src/calendar/life-happened-controller.ts, life-happened-wiring.ts, KeepingEasyBanner.tsx, packages/coach/src/life-happened-tap.ts, life-happened-today.ts, plan-change-kept-edits.ts, plan-change-today.ts, plan-change-rules.ts, plan-calendar-life-happened.ts, or packages/sport-cycling/src/life-happened.ts.
---

# Verify Calendar Life happened (formal verification)

This skill model-checks the Calendar's Life happened feature with **TLC (`tla2tools@1.7.4`)** against flags read from the live TypeScript code:

- the renderer controller (`life-happened-controller.ts`, `life-happened-wiring.ts`): which popover is open, the busy flag, and where a finished action lands;
- a tap in the coach daemon (`life-happened-tap.ts`, `life-happened-today.ts`, `plan-change-kept-edits.ts`): the one `status='preview'` row per Plan shared with Main Chat, Undo, today's ride, and a Flexible Plan's today choice;
- Keep it easy until I feel better (`plan-change-today.ts`, `plan-change-rules.ts`, `restoreAfterKeepEasy` in `sport-cycling`), over several days.

Read every TLC result and trace with the pstack `/statechart` skill. When a rule breaks, `/statechart` shows the shortest counterexample in the athlete's words; when a check passes, it draws how the system moves between states. Each model folder has a `view.ts` for it.

## When to run this skill

Run it whenever a change touches a file in the coverage table below. `check.ts` exits `3` when any fingerprinted function changed since the sync commit; `git log 853811b2f..HEAD -- <covered files>` shows what changed.

## Coverage and sync record

**Last confirmed sync commit:** `853811b2f`

| Model | Scope | Covered files and functions |
| --- | --- | --- |
| `model/controller/LifeHappenedController.tla` | Popover switches while busy, I feel better while a Today action runs, `run()`'s busy guard, Approve and Not now routing, teardown | `apps/desktop-renderer/src/calendar/life-happened-controller.ts` (`run`, `confirmOpen`, `open`, `close`, `observe`, `tap`, `keepEasy`, `feelBetter`, `approve`, `notNow`); `life-happened-wiring.ts` (controller deps, `bindLifeHappenedActions`, `dispose`); `apps/desktop-renderer/src/ui/calendar/KeepingEasyBanner.tsx` (`PopoverTrigger`) |
| `model/tap/LifeHappenedTap.tla` | The pending Main Chat change read before the tap's transaction and proposed again after it, the intervals.icu confirm fallback, a Keep it easy confirm next to the tap, chained taps and Undo, today's ride, a Flexible Plan's today choice, stale taps | `packages/coach/src/life-happened-tap.ts` (`tapInside`, `lifeHappenedTap`); `life-happened-today.ts` (`standingEpisode`, `lifeHappenedToday`, `readLifeHappenedToday`); `plan-change-kept-edits.ts` (`reproposable`, `pendingCoachChange`, `approveChange`); `plan-change-operations.ts` (`projectTodayChoice`); `plan-calendar-life-happened.ts` (`readLifeHappenedView`) |
| `model/keep-easy/KeepItEasy.tla` | One running Keep it easy window, the banner ending by itself after its end date, I feel better from a stale read, what `restoreAfterKeepEasy` puts back | `packages/coach/src/plan-change-today.ts` (`DAY_BOUND`, `runningKeepEasy`, `keepEasyRefusal`, `keepEasyEnded`); `plan-change-rules.ts` (`keepEasyWindows`); `plan-change-operations.ts` (the preview's `keepEasyRefusal` call); `packages/sport-cycling/src/life-happened.ts` (`restoreAfterKeepEasy`); `plan-calendar-life-happened.ts` (`readLifeHappenedView`) |

## One command

```sh
node verification/models/verify-calendar-life-happened/scripts/check.ts
```

Useful flags:

```sh
node verification/models/verify-calendar-life-happened/scripts/check.ts --model controller
node verification/models/verify-calendar-life-happened/scripts/check.ts --model tap
node verification/models/verify-calendar-life-happened/scripts/check.ts --model keep-easy
node verification/models/verify-calendar-life-happened/scripts/check.ts --trace TapNeverDropsMainChatChange
node verification/models/verify-calendar-life-happened/scripts/check.ts --confirm
```

Exit codes: `0` models, code facts, witnesses and broken variants agree (open findings are reported and expected); `1` a flag read from the code disagrees with a `.cfg`, a rule broke with no known cause, or a witness or broken variant failed; `2` Java or TLC missing; `3` covered code changed since `853811b2f`.

For each model `check.ts` runs the holding rules together, each open rule alone (printing its trace), a fixed variant with every finding flag fixed, each rule's witness (it must fail, or the rule is vacuous), and each rule's broken variants (they must break).

## Rules in plain English

### Open findings at `853811b2f`

Each finding was reproduced live with a scratch Vitest test against the real code at `853811b2f` (named in the last column, deleted before commit).

| Finding | Rule | Harm | Counterexample | Live repro |
| --- | --- | --- | --- | --- |
| `LH-1` | `RunEndsOnItsOwnSurface` | After the athlete switches popovers while an action runs, the old action closes the popover they just opened or shows its error there. | 1. Athlete clicks I feel better; its preview runs. 2. Athlete opens the Life happened popover under today's workout. 3. The preview fails (or Not now on the banner finishes). 4. `run()` puts the error on, or closes, Today's popover. | renderer `LH-surface`: Today's popover ends `open: "none"` after the banner's Not now; a failed banner preview ends `{ open: "today", error: "changed" }`. |
| `LH-2` | `FeelBetterAlwaysGetsItsConfirm` | I feel better clicked while a Today action runs opens the popover but never sends its preview, so Approve and Not now stay disabled with no message. | 1. Athlete taps a Life happened option. 2. While it runs, athlete clicks I feel better: `feelBetter()` sets `open: "banner"`, then `run()` returns because busy. 3. The tap ends. | renderer `LH-feel-better`: state `{ open: "banner", busy: false, error: null }`, previews sent `0`. |
| `LH-3` | `TapNeverDropsMainChatChange` | A tap that needs the intervals.icu confirm silently withdraws the change the athlete was discussing in Main Chat. | 1. Main Chat proposes a Plan Change. 2. Athlete edits today's workout in intervals.icu. 3. Athlete taps Only 45 min: the tap's preview retires Main Chat's preview and `lifeHappenedTap()` returns `life-happened-confirm` before it proposes Main Chat's change again. | coach `LH-confirm`: pending before `['weekly-duration']`, after `['life-happened']`. |
| `LH-4` | `TapNeverDropsMainChatChange`, `TapNeverRevivesCancelledChange` | Main Chat changes made while a tap runs are lost, replaced, or come back after Not now. | (a) Main Chat proposes; athlete taps; the tap reads the proposal outside its transaction; athlete says Not now; the tap commits and proposes it again. (b) Athlete taps; the tap reads nothing; Main Chat proposes; the tap's transaction retires it. (c) Main Chat proposes A; athlete taps; the tap commits; Main Chat proposes B; the tap proposes A again over B. | coach `LH-race-cancel`: pending after `['weekly-duration']` (cancelled). `LH-race-new`: pending after `[]`. `LH-race-repropose`: pending after `['weekly-duration']`, not `'hard-weekday'`. |
| `LH-5` | `KeepEasyConfirmOnlyWhileTiredOrSick` | After Undo, or after replacing Tired or sick, the Keep it easy confirm comes back for a day the athlete no longer marks as tired. | 1. Athlete taps Tired or sick, then Keep it easy (confirm pending). 2. Athlete taps Undo (or Only 45 min). 3. `pendingCoachChange()` counts the `no-hard-training` preview as Main Chat's and the tap proposes it again. | coach `LH-keep-easy`: after Undo `applied null`, pending `['no-hard-training']`. `LH-keep-easy-replace`: option `only-45-min` with the Keep it easy confirm still pending. |
| `LH-6` | `EveryAppliedTapCanBeUndone` | A tap applied after today's ride synced moves or removes today's workout with no Undo. | (a) Today's ride syncs; with no tap yet, `lifeHappenedToday()` still offers every option; athlete taps Can't ride today; it applies with `undo: false`. (b) Athlete edits today in intervals.icu and taps, getting the confirm; the ride syncs; athlete approves; `approveChange()` applies it with `undo: false`. | coach `LH-rode`: applied `{ option: "cant-ride", undo: false }`, options `[]`. `LH-rode-confirm`: `change-approved`, then `{ option: "cant-ride", undo: false }`. |
| `LH-7` | `TodayHoldsOneWorkout` | In a Flexible Plan, Undo after choosing another pool workout for today puts two workouts on today. | 1. Athlete chooses workout 1 for today, then taps Can't ride today. 2. Athlete chooses workout 2 for today. 3. Athlete taps Undo: workout 1 comes back next to workout 2. | coach `LH-flex`: today after Undo `['Endurance ride', 'Controlled effort']`. |

A fix counts only when:

- `LH-1`: `run()` keeps the popover it started from and leaves `open` and `error` alone when the athlete is on another one, or `open()` and `feelBetter()` both refuse to switch while busy.
- `LH-2`: `feelBetter()` checks `state.busy` before it opens the banner popover, or the banner's trigger is disabled while busy.
- `LH-3`: `tapInside()` looks at Main Chat's pending change before it falls back to the intervals.icu confirm and leaves that change pending. Proposing it again after the confirm does not count: the one preview row cannot hold both, so it would retire the confirm.
- `LH-4`: the tap reads Main Chat's change and proposes it again inside the same transaction as its preview and apply. Moving only the read closes (a) and (b), not (c).
- `LH-5`: `reproposable()` (or the tap) leaves out `no-hard-training`.
- `LH-6`: both `lifeHappenedToday()`'s no-episode branch and `approveChange()` refuse once today's ride synced. Fixing one leaves the other path open.
- `LH-7`: Undo and the other options close while another workout sits on today, or the today choice is refused while a Life happened change stands.

Why `LH-3` is a finding while Keep it easy replacing Main Chat's preview is not: `lifeHappenedTap()` deliberately proposes Main Chat's change again after an applied tap, so the tap is meant to keep it; Keep it easy and I feel better are previews the athlete asked for, which replace the one preview row like any other Plan Change.

### Holding regression guards

- `OneActionAtATime`: the controller never runs two actions at once (`run()` returns while busy; only `feelBetter()` reaches it while busy).
- `ConfirmActsOnShownSurface`: Approve and Not now act on the confirm of the popover that is open (`confirmOpen()`).
- `NoActionAfterDispose`: no Calendar control starts an action after teardown (`bindLifeHappenedActions(null)`).
- `UndoRestoresOriginal`: Undo after chained taps, with unrelated Plan Changes in between, brings back the workout planned before the first tap (`standingEpisode()`).
- `StaleTapNeverApplies`: a tap from a Calendar read older than the Plan's version is refused (`tapInside()`).
- `OneKeepEasyRunsAtATime`: a second Keep it easy is refused while one runs (`keepEasyRefusal()`).
- `KeepEasyEndsByItself`: the banner shows only a window still on; it ends by itself after its end date, with nothing written (`runningKeepEasy()`).
- `FeelBetterNeverOverwritesAnEdit`: I feel better skips a workout the athlete changed after Keep it easy (`restoreAfterKeepEasy()` digest check).
- `HardComesBackOnlyAfterToday`: I feel better ends Keep it easy today and puts hard workouts back only after today.
- `FeelBetterOnlyEndsRunningWindow`: I feel better from a stale read cannot end a window that already ended.

## Mutation proof at `853811b2f`

Each row is a scratch edit to the product code, `check.ts --model <model>` on it, then `git checkout` of the file and the same command again. Finding rows apply a fix; guard rows break a guard. Every edit made `check.ts` exit `1` with exactly one `.cfg disagrees with the code on <Flag>` problem, naming its flag (guard rows also report the rule that regressed), and every revert exited `0`.

| Model | Flag | Scratch edit | `check.ts` | After revert |
| --- | --- | --- | --- | --- |
| `controller` | `SurfaceSwitchWaitsForRun` | fix LH-1: run() keeps `const surface = state.open` and returns `patch({ busy: false })` when `state.open !== surface` | exit 1, `.cfg disagrees with the code on SurfaceSwitchWaitsForRun` | exit 0 |
| `controller` | `FeelBetterChecksBusyFirst` | fix LH-2: feelBetter() returns on `state.busy` before `patch({ open: "banner" })` | exit 1, `.cfg disagrees with the code on FeelBetterChecksBusyFirst` | exit 0 |
| `controller` | `RunGuardsBusy` | break guard: delete `if (state.busy) return;` from run() | exit 1, `.cfg disagrees with the code on RunGuardsBusy` | exit 0 |
| `controller` | `ConfirmRoutesBySurface` | break guard: confirmOpen() always reads `todayConfirm(read, library)` | exit 1, `.cfg disagrees with the code on ConfirmRoutesBySurface` | exit 0 |
| `controller` | `DisposeUnbindsActions` | break guard: dispose() no longer calls `bindLifeHappenedActions(null)` | exit 1, `.cfg disagrees with the code on DisposeUnbindsActions` | exit 0 |
| `tap` | `TapConfirmKeepsMainChatChange` | fix LH-3: tapInside() returns before its preview when `coach !== null` and today's copy was kept in intervals.icu | exit 1, `.cfg disagrees with the code on TapConfirmKeepsMainChatChange` | exit 0 |
| `tap` | `TapReadsMainChatChangeInTransaction` | fix LH-4: `pendingCoachChange()` moves into the `deps.store.transaction()` callback | exit 1, `.cfg disagrees with the code on TapReadsMainChatChangeInTransaction` | exit 0 |
| `tap` | `TapReproposesInTransaction` | fix LH-4: tapInside() proposes the Main Chat change again after its apply | exit 1, `.cfg disagrees with the code on TapReproposesInTransaction` | exit 0 |
| `tap` | `TapReproposesOnlyMainChatChanges` | fix LH-5: reproposable() also leaves out `"no-hard-training"` | exit 1, `.cfg disagrees with the code on TapReproposesOnlyMainChatChanges` | exit 0 |
| `tap` | `NoOptionsOnceRidden` | fix LH-6: lifeHappenedToday() returns null with no episode once `input.rodeToday` | exit 1, `.cfg disagrees with the code on NoOptionsOnceRidden` | exit 0 |
| `tap` | `TapConfirmRefusedOnceRidden` | fix LH-6: approveChange() returns change-updated for a Life happened confirm once `rodeToday` | exit 1, `.cfg disagrees with the code on TapConfirmRefusedOnceRidden` | exit 0 |
| `tap` | `ReplaceAndUndoNeedFreeToday` | fix LH-7: the episode branch closes options and Undo when another workout sits on `input.date` | exit 1, `.cfg disagrees with the code on ReplaceAndUndoNeedFreeToday` | exit 0 |
| `tap` | `UndoStartsFromFirstTap` | break guard: delete the `while (first > 0 && ...)` walk-back in standingEpisode() | exit 1, `.cfg disagrees with the code on UndoStartsFromFirstTap` | exit 0 |
| `tap` | `TapChecksExpectedVersion` | break guard: delete the `active.version !== request.expectedVersion` return in tapInside() | exit 1, `.cfg disagrees with the code on TapChecksExpectedVersion` | exit 0 |
| `keep-easy` | `KeepEasyRefusedWhileRunning` | break guard: keepEasyRefusal() returns null for no-hard-training while one runs | exit 1, `.cfg disagrees with the code on KeepEasyRefusedWhileRunning` | exit 0 |
| `keep-easy` | `FeelBetterRefusedForEndedWindow` | break guard: delete the `running?.changeId !== intent.changeId` refusal | exit 1, `.cfg disagrees with the code on FeelBetterRefusedForEndedWindow` | exit 0 |
| `keep-easy` | `FeelBetterEndsToday` | break guard: keepEasyRefusal() accepts any `end` for end-no-hard-training | exit 1, `.cfg disagrees with the code on FeelBetterEndsToday` | exit 0 |
| `keep-easy` | `FeelBetterRestoresOnlyLaterDays` | break guard: `later()` compares `workout.date >= input.end` | exit 1, `.cfg disagrees with the code on FeelBetterRestoresOnlyLaterDays` | exit 0 |
| `keep-easy` | `FeelBetterRestoresOnlyUntouched` | break guard: drop `!untouched \|\|` from the skip in restoreAfterKeepEasy() | exit 1, `.cfg disagrees with the code on FeelBetterRestoresOnlyUntouched` | exit 0 |
| `keep-easy` | `RunningEndsAfterEndDate` | break guard: runningKeepEasy() drops `today <= window.end` | exit 1, `.cfg disagrees with the code on RunningEndsAfterEndDate` | exit 0 |

## Telling a real bug from a modeling error

1. Run `--trace <Rule>` and read the shortest path with `/statechart`.
2. Replay each step against the real code. A step that the code cannot take means the model is wrong; fix the model, never the rule.
3. Prove a real bug with a failing Vitest test in the owning package before reporting it.

Never weaken a rule or a witness to make TLC pass.

## Updating the verification and advancing the sync commit

Use `/maintain-formal-verification-skill` after a change to a covered file: re-read each stale function against its model, update the `.tla`, `.cfg`, `view.ts` and `scripts/facts.ts`, commit the product change, run `--confirm`, and only then advance **Last confirmed sync commit** here.

When a finding is fixed, its flag reads `TRUE`, `check.ts` exits `1` on the `.cfg`, and the `.cfg` value changes to `TRUE` in the same PR as the fix.

## Scope, bounds and exclusions

- **Controller bounds:** one Calendar, popovers `none`, `today` and `banner`, one preview row as the Calendar shows it, one action in flight, and any RPC or refresh may fail.
- **Tap bounds:** two Main Chat proposals, the Keep it easy confirm, the tap's intervals.icu confirm, three options plus Undo, one ride sync, one intervals.icu edit, one other Flexible Plan workout, and Plan versions up to 4. Each step is one SQLite transaction or one read outside a transaction; `store.transaction()` queues transactions, so another RPC can commit only between steps.
- **Keep it easy bounds:** days 0 to 3, a window of 2 days (7 in the code), two Keep it easy changes, and a hard workout on each of days 1 to 3.
- **Not covered:** the intervals.icu write of a tap and its confirm on an edited copy (modeled in `verify-calendar-machines`, `model/icu`), the result line's sending state (`planChangeIntervals`), which edits `keptRows` and `handBack` treat as kept, completed workouts in `restoreAfterKeepEasy`, and how the Calendar renders each state.
- **Noted, not findings:** `observe()` skips closing a popover whose card went away while busy, and the next publish closes it. An action in flight at teardown still publishes once; `boot.ts` tears the Calendar down once, on `pagehide`. Undo puts back today's planned workout over an unrelated change to that same workout, as ADR-0094 says. After a ride syncs, Undo and the options close but the result line stays, and an existing coach test asserts that.
