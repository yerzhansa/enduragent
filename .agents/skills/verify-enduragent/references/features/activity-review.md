# Activity review

## Sub-features

- Owned view and source entry points: **Activity review** in Main navigation (`activeView: "activity-review"` in `apps/desktop-renderer/src/app/views.ts`), rendering `apps/desktop-renderer/src/ui/activity-review/ActivityReviewView.tsx` (`RideList.tsx`, `RideDetail.tsx`, `CoachVerdict.tsx`, `WaitingForFile.tsx`, `PlannedDone.tsx`, `RideChart.tsx`, `RaceChart.tsx`, `PowerZones.tsx`, `FtpLine.tsx`, `FtpSheet.tsx`, `RideNext.tsx`, `RideNote.tsx`, `SyncFailed.tsx`), plus the sidebar sync chip (`apps/desktop-renderer/src/ui/sidebar/SyncChip.tsx`) and training controllers (`apps/desktop-renderer/src/training-sync.ts`, `first-sync.ts`, `ride-import.ts`, `training-context/controller.ts`, `training-export/controller.ts`, `apps/desktop/src/main/training-export-ipc.ts`).
- Ride list, Plan workout matching, closed-Plan window, and Ask coach: citations `apps/desktop-renderer/tests/activity-review-rides.test.ts`, `apps/desktop-renderer/tests/activity-review-controller.test.ts`, `apps/desktop-renderer/tests/activity-review-surface.test.tsx`, `apps/desktop-renderer/tests/activity-review-wiring.test.ts`, `apps/desktop-renderer/tests/activity-review-ask-draft.test.tsx`, and Playwright specs `apps/desktop/tests/e2e/activity-review.spec.ts` and `apps/desktop/tests/e2e/activity-review-closed-plan.spec.ts`.
- Coach’s verdict, waiting for ride file, write again, and athlete note: citations `apps/desktop-renderer/tests/activity-review-verdict-controller.test.ts`, `apps/desktop-renderer/tests/activity-review-verdict-surface.test.tsx`, `apps/desktop-renderer/tests/activity-review-verdict-wiring.test.tsx`, and Playwright spec `apps/desktop/tests/e2e/activity-review-verdict.spec.ts`.
- Planned against done, lap alignment, HR-only fallback, and power zones: citations `apps/desktop-renderer/tests/activity-review-detail-controller.test.ts`, `apps/desktop-renderer/tests/activity-review-planned-done-surface.test.tsx`, `apps/desktop-renderer/tests/activity-review-planned-done-languages.test.tsx`, `apps/desktop-renderer/tests/activity-review-power-zones.test.tsx`, and Playwright specs `apps/desktop/tests/e2e/activity-review-planned-done.spec.ts`, `apps/desktop/tests/e2e/activity-review-planned-done-layout.spec.ts`, and `apps/desktop/tests/e2e/activity-review-power-zones.spec.ts`.
- One FTP (ride FTP line, history sheet, eFTP drift proposals, two-step confirmation preserving indoor FTP) and Next card: citations `apps/desktop-renderer/tests/activity-review-ftp-controller.test.ts`, `apps/desktop-renderer/tests/activity-review-ftp-surface.test.tsx`, `apps/desktop-renderer/tests/activity-review-next.test.ts`, `apps/desktop-renderer/tests/activity-review-next-surface.test.tsx`, and Playwright specs `apps/desktop/tests/e2e/one-ftp.spec.ts`, `apps/desktop/tests/e2e/one-ftp-ride-sentence.spec.ts`, and `apps/desktop/tests/e2e/activity-review-next.spec.ts`.
- Race review (goal and supporting-event charts, race-day match card, race verdict): citations `apps/desktop-renderer/tests/activity-review-race-page.test.tsx`, `apps/desktop-renderer/tests/activity-review-race-surface.test.tsx`, and Playwright specs `apps/desktop/tests/e2e/race-page.spec.ts` (3 Activity review tests plus 1 Calendar workout-sheet test) and `apps/desktop/tests/e2e/race-verdict.spec.ts`. Calendar-side race cards and Season strip checks live on [`calendar.md`](calendar.md).
- First sync, training context, sidebar sync chip, Activity-review sync-failed banner, ride import, and retained ride-export contract: owns frozen manifest rows `training.first-sync.provider-backfill`, `training.first-sync.file-only`, `training.first-sync.failure-recovery`, `training.view.context-recovery`, `training.import.picker`, `training.import.drop-routing`, `training.import.progress-results`, `training.export.activity-formats`, `training.export.cancellation-failures`, `training.sync.lifecycle`, `training.sync.retryable-recovery`, `training.sync.protocol-failure`, and `training.sidebar.sync-chip`. Citations: `apps/desktop-renderer/tests/activity-review-sync-failed.test.tsx`, `apps/desktop-renderer/tests/training-context.test.ts`, `apps/desktop-renderer/tests/training-sync.test.ts`, `apps/desktop-renderer/tests/first-sync.test.ts`, `apps/desktop-renderer/tests/sidebar-surface.test.tsx`, `apps/desktop-renderer/tests/sync-failure-time.test.ts`, `apps/desktop-renderer/tests/sync-refusal-stays-retryable.test.ts`, `apps/desktop-renderer/tests/ride-import.test.ts`, `apps/desktop-renderer/tests/ride-import-adapter.test.ts`, `apps/desktop-renderer/tests/training-export.test.ts`, `apps/desktop/tests/training-export-ipc.test.ts`, and Playwright specs `apps/desktop/tests/e2e/activity-review-sync-failed.spec.ts`, `apps/desktop/tests/e2e/ride-analysis-cancel.spec.ts`, `apps/desktop/tests/e2e/sync-refusal-stays-retryable.spec.ts`, `apps/desktop/tests/e2e/window-rereads-after-reconnect.spec.ts`, and `apps/desktop/tests/e2e/quiet-sync-reask-after-reconnect.spec.ts`. Setup training readiness/sign-in rows live on [`setup.md`](setup.md); Calendar workout archive export lives on [`calendar.md`](calendar.md).

Supported executors: renderer and desktop `vitest`, and `playwright`; native Windows rows remain `vm-only`.

## How to get to it (user POV)

- Complete Setup, then choose **Activity review** in **Main navigation** to inspect rides from the last 120 days (grouped newest-first by Training Week, closed Plan week, or calendar week).
- Pick a ride in **Activities**. For a suggested match, choose **Yes, it is**, **No, it was something else**, or **It was another day’s workout**; use **Change** on confirmed/Extra rides while active or within 14 days of a closed Plan.
- Read **Coach’s verdict** (or **Waiting for this ride’s file** with **Check now**), save a note under **Your note** (**Save note** does not rewrite the verdict automatically), and use **Write again · 1 reply** to regenerate the verdict with new laps, file, or note.
- Inspect **Planned against done** (table and lap-aligned or by-time power chart, or **Heart rate, no power**), **Time in power zones** (outside a Plan), race hourly/20-minute power charts, **Ride facts** (with **Open in intervals.icu**), **FTP history** (to review/confirm FTP proposals or plan a 20-minute test), **Next**, **Show in calendar**, and **Ask the coach about this ride**.
- Trigger manual sync from the sidebar sync chip (**Sync now** before first sync, **Sync** after, **Try again** on retryable failure, **Sync unavailable** on protocol fault, **Sign in again** on expired Intervals.icu auth, or **· How to fix this** for Strava-hidden rides). After a failed sync, Activity review also shows a sync-failed banner (`[data-sync-failed]`, `"intervals.icu did not answer at …"`) with **Retry** (and **Sign in again in Settings** if auth expired). Import local FIT/TCX/GPX files from Setup or by dropping files onto the window.

## Driving it with verify-enduragent

```bash
pnpm --filter @enduragent/desktop-renderer exec vitest run \
  tests/activity-review-rides.test.ts tests/activity-review-controller.test.ts tests/activity-review-surface.test.tsx \
  tests/activity-review-wiring.test.ts tests/activity-review-ask-draft.test.tsx \
  tests/activity-review-verdict-controller.test.ts tests/activity-review-verdict-surface.test.tsx tests/activity-review-verdict-wiring.test.tsx \
  tests/activity-review-detail-controller.test.ts tests/activity-review-planned-done-surface.test.tsx tests/activity-review-planned-done-languages.test.tsx \
  tests/activity-review-power-zones.test.tsx tests/activity-review-ftp-controller.test.ts tests/activity-review-ftp-surface.test.tsx \
  tests/activity-review-next.test.ts tests/activity-review-next-surface.test.tsx \
  tests/activity-review-race-page.test.tsx tests/activity-review-race-surface.test.tsx tests/activity-review-sync-failed.test.tsx \
  tests/training-context.test.ts tests/training-sync.test.ts tests/first-sync.test.ts \
  tests/sidebar-surface.test.tsx tests/sync-failure-time.test.ts tests/sync-refusal-stays-retryable.test.ts \
  tests/ride-import.test.ts tests/ride-import-adapter.test.ts tests/training-export.test.ts
pnpm --filter @enduragent/desktop exec vitest run tests/training-export-ipc.test.ts
pnpm --filter @enduragent/desktop check:verification-catalog
```

After the skill's Prepare build and Doctor, run the focused hidden Playwright Activity review suite (or scope to the affected spec(s)):

```bash
ENDURAGENT_ACCEPTANCE_HIDDEN=1 pnpm --filter @enduragent/desktop test:e2e --workers=1 \
  tests/e2e/activity-review.spec.ts tests/e2e/activity-review-verdict.spec.ts \
  tests/e2e/activity-review-planned-done.spec.ts tests/e2e/activity-review-power-zones.spec.ts \
  tests/e2e/activity-review-next.spec.ts tests/e2e/activity-review-sync-failed.spec.ts
```

Add targeted extended specs when touching those areas: `tests/e2e/activity-review-closed-plan.spec.ts`, `tests/e2e/one-ftp.spec.ts`, `tests/e2e/one-ftp-ride-sentence.spec.ts`, `tests/e2e/race-page.spec.ts`, `tests/e2e/race-verdict.spec.ts`, `tests/e2e/ride-analysis-cancel.spec.ts`, `tests/e2e/sync-refusal-stays-retryable.spec.ts`, `tests/e2e/window-rereads-after-reconnect.spec.ts`, `tests/e2e/quiet-sync-reask-after-reconnect.spec.ts`, and `tests/e2e/activity-review-planned-done-layout.spec.ts` (multi-language table layout matrix).

Require Vitest to prove ride grouping/matching, verdict/note flows, planned-vs-done/power-zones/FTP/Next/race states, training-context recovery, sidebar sync chip states and disabled-chip focus fallback, ride import stages and counts, retained ride-export/IPC contracts, provider-backed and file-only first sync, and catalog validation. Require Playwright to prove match confirmation reflected on Calendar, verdict write/rewrite with athlete note, planned-vs-done charts and fallbacks, power zones outside a Plan, Next card navigation, and sync-failed banner recovery.

## Gotchas

- Run the skill's Prepare build and Doctor before Playwright. Activity review specs use `calendar-app.ts` (`PlanCreationBackend` over local SQLite with fake intervals.icu/verdict backends and shifted 1998 civil dates); sync-refusal and reconnect specs use scripted RPC backends. None hit live intervals.icu or a real LLM.
- `apps/desktop/tests/e2e/activity-review-planned-done-layout.spec.ts` runs 10 multi-language/multi-width Electron cases (240s timeout each); run it only when changing planned-vs-done table layout, typography, or i18n formatting.
- Ride-file export has no button on `ActivityReviewView`; it is a retained controller/IPC contract proved deterministically by `training-export.test.ts` and `training-export-ipc.test.ts`.
- `training.windows.ride-import-native` and `training.windows.export-native` remain `vm-only` and require an installed Windows VM with native file-chooser, drag-and-drop, and Save dialogs.
- Keep `ENDURAGENT_ACCEPTANCE_HIDDEN=1` and `--workers=1`. Failure artifacts live under `apps/desktop/test-results/e2e/`.
