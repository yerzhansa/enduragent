# Plan

## Sub-features

- Plan has no page of its own. Plan creation runs in Chat, and the active Plan shows on **Calendar** with **Plan details** for ending it.
- Empty and start: the empty Calendar says **No Plan yet** and offers **Start a Plan in Chat**; live executor `playwright` `apps/desktop/tests/e2e/calendar-start-plan.spec.ts`.
- Library and calendar: the Plan library refreshes when Chat or Calendar opens and polls calendar mirroring while either is shown, and the verified calendar window mirrors to intervals.icu; citations `apps/desktop-renderer/tests/plan-library-refresh.test.ts`, `apps/desktop-renderer/tests/plan-controller.test.ts`, and live executor `playwright` `apps/desktop/tests/e2e/plan-calendar.spec.ts`.
- Workout archive export from the Calendar workout card is proved on the [Training](training.md) page.

Supported executors: renderer `vitest` and Playwright. No windows-parity Plan rows.

## How to get to it (user POV)

- Complete Setup, then choose **Calendar** in Main navigation.
- With no Plan, choose **Start a Plan in Chat**.
- With an active Plan, read its workouts on the Calendar, open **Plan details**, and choose **End Plan** to end it.

## Driving it with verify-enduragent

```bash
pnpm --filter @enduragent/desktop-renderer exec vitest run tests/plan-library-refresh.test.ts tests/plan-controller.test.ts
pnpm --filter @enduragent/desktop test:e2e tests/e2e/calendar-start-plan.spec.ts tests/e2e/plan-calendar.spec.ts
```

Require the renderer run to show the library refresh on opening Chat or Calendar and calendar polling only while one of them is shown. Require Playwright to show **Start a Plan in Chat** on the empty Calendar, calendar progress and the verified window, a retried calendar mirror while the Calendar is open, and today's workout kept after ending the Plan in **Plan details**.

## Gotchas

- Run the skill's Prepare build and Doctor before Playwright. The calendar fixture uses shifted 1998 dates, a scripted engine, and a memory calendar; it does not prove a live intervals.icu calendar or an installed app.
- Failure artifacts live under `apps/desktop/test-results/e2e/`.
