# Calendar

## Sub-features

- Owned view and source entry points: **Calendar** in Main navigation (`activeView: "calendar"` in `apps/desktop-renderer/src/app/views.ts`), rendering `apps/desktop-renderer/src/ui/calendar/CalendarView.tsx` (`CalendarGrid.tsx`, `SeasonStrip.tsx`, `WorkoutSheet.tsx`, `TrainingExportControls.tsx`, `MoveDialog.tsx`, `ApproveSheet.tsx`, `ChangeSheet.tsx`, `CleanupBanner.tsx`, `PlanDetailsSheet.tsx`), `apps/desktop-renderer/src/ui/settings/CalendarSection.tsx`, and Plan creation / Plan change / reference cards in `apps/desktop-renderer/src/ui/chat/` (`PlanCreationCards.tsx`, `PlanChangeCards.tsx`, `PlanReferenceCard.tsx`). Plan has no standalone page: Plan creation and Plan changes run in Chat, and the active Plan lives on Calendar.
- Empty Calendar and starting a Plan: no-Plan state (`No Plan yet`, **Start a Plan in Chat**, Activities listed by date); citations `apps/desktop-renderer/tests/calendar-surface.test.tsx`, `apps/desktop/tests/e2e/calendar-start-plan.spec.ts`, and `apps/desktop/tests/e2e/calendar-page.spec.ts`.
- After End Plan: **Plan ended** with what End removed from intervals.icu and what stayed as the athlete's own, and the kept workouts on their days; citations `packages/coach/tests/plan-calendar-ended.test.ts`, `apps/desktop-renderer/tests/calendar-ended-plan-surface.test.tsx`, and `apps/desktop/tests/e2e/calendar-details.spec.ts`.
- Four-week grid, Season strip, Plan details, End/Replace Plan, library refresh, and cleanup banner: library refreshes on opening Chat or Calendar without polling intervals.icu on page switches; failed mirrors/cleanups retry on background runs or explicit **Retry** while active polling runs only for open Approve sending/removing and Cleanup status re-reads while Calendar is visible; citations `apps/desktop-renderer/tests/calendar-grid.test.ts`, `apps/desktop-renderer/tests/calendar-controller.test.ts`, `apps/desktop-renderer/tests/calendar-details.test.ts`, `apps/desktop-renderer/tests/calendar-details-surface.test.tsx`, `apps/desktop-renderer/tests/calendar-cleanup.test.ts`, `apps/desktop-renderer/tests/calendar-cleanup-surface.test.tsx`, `apps/desktop-renderer/tests/plan-controller.test.ts`, `apps/desktop-renderer/tests/plan-library-refresh.test.ts`, `apps/desktop/tests/planning-read-ipc.test.ts`, and Playwright specs `apps/desktop/tests/e2e/calendar-page.spec.ts`, `apps/desktop/tests/e2e/calendar-details.spec.ts`, `apps/desktop/tests/e2e/plan-calendar.spec.ts`, `apps/desktop/tests/e2e/plan-replacement-waits-for-cleanup.spec.ts`, and `apps/desktop/tests/e2e/plan-close-history.spec.ts`.
- Workout sheet, Note for the coach, Ask the coach to change your Plan, and workout archive export (`training.export.workout-formats` for ZWO, MRC, ERG, and FIT ZIPs from **Export this day’s workouts** on synced workouts): citations `apps/desktop-renderer/tests/calendar-workout.test.ts`, `apps/desktop-renderer/tests/calendar-workout-surface.test.tsx`, `apps/desktop-renderer/tests/calendar-workout-opener.test.ts`, `apps/desktop-renderer/tests/calendar-workout-wiring.test.tsx`, `apps/desktop-renderer/tests/calendar-ask-clean-draft.test.tsx`, `apps/desktop-renderer/tests/calendar-note-controller.test.ts`, `apps/desktop-renderer/tests/calendar-coach-note-surface.test.tsx`, `apps/desktop-renderer/tests/training-export-controls.test.tsx`, `apps/desktop-renderer/tests/training-export.test.ts`, `apps/desktop/tests/training-export-ipc.test.ts`, and Playwright specs `apps/desktop/tests/e2e/calendar-workout-card.spec.ts` and `apps/desktop/tests/e2e/calendar-coach-note.spec.ts`.
- Moving workouts, approving weeks (including **Approve each week**, Replace off/on change sets, and **Your FTP** write-at-approve), intervals.icu edit/delete reconciliation, and coach changes over kept edits: citations `apps/desktop-renderer/tests/calendar-move.test.ts`, `apps/desktop-renderer/tests/calendar-move-surface.test.tsx`, `apps/desktop-renderer/tests/calendar-approve.test.ts`, `apps/desktop-renderer/tests/calendar-approve-surface.test.tsx`, `apps/desktop-renderer/tests/calendar-change.test.ts`, `apps/desktop-renderer/tests/calendar-change-surface.test.tsx`, `apps/desktop-renderer/tests/calendar-coach-change.test.ts`, and Playwright specs `apps/desktop/tests/e2e/calendar-move.spec.ts`, `apps/desktop/tests/e2e/calendar-approve.spec.ts`, `apps/desktop/tests/e2e/plan-ftp-at-approve.spec.ts`, `apps/desktop/tests/e2e/calendar-changes.spec.ts`, and `apps/desktop/tests/e2e/plan-change-kept-edit.spec.ts`.
- Chat-to-Calendar links, Plan creation and Plan changes in Chat, and race cards on Calendar: citations `apps/desktop-renderer/tests/calendar-race-surface.test.tsx`, `apps/desktop-renderer/tests/plan-reference-card.test.tsx`, `apps/desktop-renderer/tests/plan-calendar-dialog.test.tsx`, `apps/desktop-renderer/tests/plan-change-cards.test.tsx`, `apps/desktop-renderer/tests/plan-change-controller.test.ts`, `apps/desktop-renderer/tests/plan-change-rpc.test.ts`, `apps/desktop-renderer/tests/plan-creation-ftp.test.tsx`, `apps/desktop-renderer/tests/plan-start-default-surface.test.tsx`, and Playwright specs `apps/desktop/tests/e2e/chat-links-calendar.spec.ts`, `apps/desktop/tests/e2e/race-read.spec.ts`, `apps/desktop/tests/e2e/plan-creation-slice1.spec.ts`–`apps/desktop/tests/e2e/plan-creation-slice5.spec.ts`, `apps/desktop/tests/e2e/plan-creation-commitments.spec.ts`, `apps/desktop/tests/e2e/plan-change.spec.ts`, `apps/desktop/tests/e2e/plan-change-text.spec.ts`, `apps/desktop/tests/e2e/plan-change-daily-choice.spec.ts`, `apps/desktop/tests/e2e/plan-change-events.spec.ts`, `apps/desktop/tests/e2e/plan-change-undo.spec.ts`, `apps/desktop/tests/e2e/plan-change-race-window.spec.ts`, `apps/desktop/tests/e2e/plan-change-sync-age.spec.ts`, `apps/desktop/tests/e2e/plan-change-sync-age-old-ride.spec.ts` (Missed and the Plan Change pause count from the last sync, not the newest ride), and `apps/desktop/tests/e2e/plan-change-ftp.spec.ts`.

Supported executors: renderer and desktop `vitest`, and `playwright`. There are no windows-parity Plan or Calendar rows beyond the workout-archive export row cited above.

## How to get to it (user POV)

- Complete Setup, then choose **Calendar** in **Main navigation** (or choose **Open Calendar**, **Open Plan details**, or **Open workout** from Chat).
- With no Plan, Calendar shows **No Plan yet** and **Start a Plan in Chat**, while synced Activities still appear by date.
- After **End Plan**, the same card says **Plan ended**; once the cleanup on intervals.icu has finished it adds, for example, "4 workouts removed from intervals.icu; 1 kept as your own." Workouts the athlete changed on intervals.icu stay on their days, marked **Kept as your own**, until a new Plan starts.
- With an active Plan, navigate the four-week grid with **Previous week**, **Today**, **Next week**, or the Season strip, and open **Plan details** to inspect progress/history, **Replace Plan**, or **End Plan** (confirming removal from tomorrow on, keeping today's and past workouts on intervals.icu, with an optional checkbox to also remove athlete-edited intervals.icu workouts).
- When a new Plan or Replacement activates (or a later week is held behind **Approve each week** in **Settings** → **Calendar**), review the Approve sheet (including any **Your FTP** block) and choose **Approve …** (for example **Approve N workouts** or **Approve M off, N on**) or **Not now**; if removing an old Plan's workouts fails, use the cleanup banner's **Retry** or **Open intervals.icu**.
- Open a workout card to inspect Load/Zone/Steps/Why, edit **Note for the coach** (autosaved for the coach only, never sent to intervals.icu), choose **Move…** (or drag a future workout onto another day, choosing **Swap** or **Keep both** on clashes), choose **Ask the coach to change your Plan** (drafts "Please change my <weekday> rides:" and sets aside any earlier Chat draft), or choose **Export this day’s workouts** (ZWO, MRC, ERG, or FIT ZIP) on workouts already on intervals.icu.
- When workouts change or are deleted in intervals.icu, open the flagged card to compare **In your Plan** vs **In intervals.icu now** and choose **Keep…** or **Put … back** / **Put back …**; if a later Chat Plan change conflicts with a kept edit, approve all changes or choose **Approve, keep my …**.

## Driving it with verify-enduragent

```bash
pnpm --filter @enduragent/desktop-renderer exec vitest run \
  tests/calendar-grid.test.ts tests/calendar-controller.test.ts tests/calendar-surface.test.tsx \
  tests/calendar-approve.test.ts tests/calendar-approve-surface.test.tsx \
  tests/calendar-cleanup.test.ts tests/calendar-cleanup-surface.test.tsx \
  tests/calendar-change.test.ts tests/calendar-change-surface.test.tsx tests/calendar-coach-change.test.ts \
  tests/calendar-move.test.ts tests/calendar-move-surface.test.tsx \
  tests/calendar-details.test.ts tests/calendar-details-surface.test.tsx \
  tests/calendar-workout.test.ts tests/calendar-workout-surface.test.tsx \
  tests/calendar-workout-opener.test.ts tests/calendar-workout-wiring.test.tsx \
  tests/calendar-ask-clean-draft.test.tsx tests/calendar-note-controller.test.ts tests/calendar-coach-note-surface.test.tsx \
  tests/calendar-race-surface.test.tsx tests/plan-controller.test.ts tests/plan-library-refresh.test.ts \
  tests/plan-reference-card.test.tsx tests/training-export-controls.test.tsx tests/training-export.test.ts
pnpm --filter @enduragent/desktop exec vitest run tests/planning-read-ipc.test.ts tests/training-export-ipc.test.ts
pnpm --filter @enduragent/desktop check:verification-catalog
```

When touching Plan creation or Plan changes in Chat, also run the renderer Vitest specs `tests/plan-calendar-dialog.test.tsx`, `tests/plan-creation-ftp.test.tsx`, `tests/plan-start-default-surface.test.tsx`, `tests/plan-change-cards.test.tsx`, `tests/plan-change-controller.test.ts`, and `tests/plan-change-rpc.test.ts`.

After the skill's Prepare build and Doctor, run the focused hidden Playwright Calendar suite (or scope to the affected spec(s)):

```bash
ENDURAGENT_ACCEPTANCE_HIDDEN=1 pnpm --filter @enduragent/desktop test:e2e --workers=1 \
  tests/e2e/calendar-page.spec.ts tests/e2e/calendar-workout-card.spec.ts tests/e2e/calendar-details.spec.ts \
  tests/e2e/calendar-move.spec.ts tests/e2e/calendar-approve.spec.ts tests/e2e/calendar-changes.spec.ts \
  tests/e2e/calendar-coach-note.spec.ts tests/e2e/chat-links-calendar.spec.ts
```

Add targeted extended specs only when touching that area: `tests/e2e/calendar-start-plan.spec.ts`, `tests/e2e/plan-calendar.spec.ts`, `tests/e2e/plan-replacement-waits-for-cleanup.spec.ts`, `tests/e2e/plan-ftp-at-approve.spec.ts`, `tests/e2e/plan-change-kept-edit.spec.ts`, `tests/e2e/plan-close-history.spec.ts`, `tests/e2e/race-read.spec.ts`, `tests/e2e/plan-creation-slice1.spec.ts`–`slice5`, `tests/e2e/plan-creation-commitments.spec.ts`, and `tests/e2e/plan-change*.spec.ts`.

Require Vitest to prove grid/regional week boundaries, library refresh on Chat/Calendar open without library polling, Calendar workout archive export in every format (ZWO/MRC/ERG/FIT), cleanup polling only while Calendar is visible, move/approve/change/coach-change/note controllers, and trusted Planning/export IPC. Require Playwright to prove running and no-Plan Calendar views, workout sheet inspection/Ask/Move/coach-note persistence, Plan details and End Plan keeping today's and edited workouts, week approval, intervals.icu change reconciliation, and Chat-to-Calendar links.

## Gotchas

- Run the skill's Prepare build and Doctor before Playwright. Calendar and Plan specs run `PlanCreationBackend` (real local SQLite migrations and coach planning operations behind `launchDesktopFixture`) with shifted 1998 civil dates, an in-memory calendar, fake intervals.icu sport settings, and scripted answer checking; they do not prove a live intervals.icu account, real LLM replies, or a packaged install.
- Opening Calendar or switching between Chat and Calendar never calls intervals.icu or auto-retries a failed mirror or cleanup; retries happen on background runs or explicit **Retry**.
- `CalendarGrid` starts rows on the platform's first day of week (Monday-first shows `Week N`; Sunday-first can show `Week 1 → 2` crossing rows).
- Multi-appearance specs (`calendar-start-plan.spec.ts`, `plan-close-history.spec.ts`, and several `plan-creation-*` / `plan-change-*` specs) relaunch Electron across light/dark and narrow/wide viewports; prefer the focused single-appearance specs above for fast smoke checks.
- Keep `ENDURAGENT_ACCEPTANCE_HIDDEN=1` and `--workers=1`. Failure artifacts live under `apps/desktop/test-results/e2e/`.
