import { expect, test, type TestInfo } from "@playwright/test";
import type { PlanMirrorEvent } from "@enduragent/engine";
import {
  cell,
  close,
  isoDay,
  launch,
  openCalendar,
  rideKey,
  snap,
  type Scenario,
} from "../helpers/calendar-app.js";
import {
  CANT_RIDE,
  ONLY_45,
  TIRED,
  openCoach,
  openLifeHappened,
  planEvent,
  popover,
  refreshToday,
  reopenCalendar,
  runningPlan,
  todayCard,
  writes,
} from "../helpers/life-happened.js";
import { TRAINING_INPUTS } from "../helpers/plan-creation-backend.js";
import { recordScreencast } from "../helpers/screencast.js";

const MONDAY = 19980105;
const TUESDAY = 19980106;
const WEDNESDAY = 19980107;
const THURSDAY = 19980108;
const SATURDAY = 19980110;
const SUNDAY = 19980111;
const NEXT_MONDAY = 19980112;
const AFTER_KEEP_EASY = 19980115;
const RACE_DAY = 19980111;

interface StepLine {
  readonly seconds: number;
  readonly target: string;
  readonly times: number;
}

function stepLines(description: string | null | undefined): StepLine[] {
  const steps: StepLine[] = [];
  let times = 1;
  for (const line of (description ?? "").split("\n")) {
    const set = /^(\d+)x$/u.exec(line);
    const step = /^- (\d+)m(\d+)? (.+)$/u.exec(line);
    if (set !== null) times = Number(set[1]);
    else if (line.trim() === "") times = 1;
    else if (step !== null)
      steps.push({
        seconds: Number(step[1]) * 60 + Number(step[2] ?? 0),
        target: step[3] ?? "",
        times,
      });
  }
  return steps;
}

function totalSeconds(steps: readonly StepLine[]): number {
  return steps.reduce((sum, step) => sum + step.seconds * step.times, 0);
}

function handAdded(id: number, dateKey: number): PlanMirrorEvent {
  return {
    id,
    dateKey,
    externalId: null,
    name: "Hill repeats",
    type: "Ride",
    description: null,
    durationS: 3600,
    updated: "1998-01-01T00:00:00.000+00:00",
  };
}

async function recorded<T>(
  scenario: Scenario,
  testInfo: TestInfo,
  name: string,
  body: () => Promise<T>,
): Promise<T> {
  const context = scenario.browser.contexts()[0];
  if (context === undefined) throw new TypeError("No browser context");
  const stopVideo = await recordScreencast(context, scenario.page, { testInfo });
  try {
    return await body();
  } finally {
    await snap(scenario, `${name}-end-light`).catch(() => undefined);
    await stopVideo(testInfo.outputPath(`${name}.webm`)).catch(() => undefined);
    await close(scenario);
  }
}

async function launchOn(
  playwright: Parameters<typeof launch>[0],
  dateKey: number,
): Promise<Scenario> {
  return launch(playwright, async (backend) => {
    await runningPlan(backend);
    await backend.calendarRun();
    backend.setCivilDate(isoDay(dateKey));
    return isoDay(dateKey);
  });
}

async function editTodayInIntervals(
  scenario: Scenario,
  eventId: number,
  durationS: number,
): Promise<void> {
  scenario.calendar.editByAthlete(eventId, { durationS });
  await scenario.backend.calendarRun();
  await reopenCalendar(scenario);
}

test.describe("Life happened on today's workout", () => {
  test("applies each option with one intervals.icu write, a later option replaces it, and Undo restores the Plan's workout", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchOn(playwright, WEDNESDAY);
    await recorded(scenario, testInfo, "life-happened-taps", async () => {
      await openCalendar(scenario);
      const original = planEvent(scenario, WEDNESDAY);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      await expect(dialog).toHaveAccessibleName("Endurance ride · 1h 40m");
      await expect(dialog.getByText("Life happened?", { exact: true })).toBeVisible();
      await expect(dialog.getByRole("button", { name: ONLY_45 })).toContainText(
        "Same steady ride, cut to 45 min.",
      );
      await expect(dialog.getByRole("button", { name: CANT_RIDE })).toContainText(
        "Rest today; nothing piles onto later days.",
      );
      await expect(dialog.getByRole("button", { name: TIRED })).toContainText(
        "Rest today; you can keep the next days easy.",
      );
      await expect(
        dialog.getByText("Each change goes to intervals.icu at once, with Undo.", { exact: true }),
      ).toBeVisible();
      await snap(scenario, "life-happened-popover-light");

      const start = writes(scenario);
      await dialog.getByRole("button", { name: ONLY_45 }).click();
      await expect(dialog.getByRole("status")).toHaveText(
        "Today's ride is now 45 min, on intervals.icu too.",
      );
      await expect(dialog.getByRole("button", { name: ONLY_45 })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(todayCard(scenario, WEDNESDAY)).toContainText("45m · was 1h 40m");
      await expect.poll(() => writes(scenario)).toEqual({ ...start, updates: start.updates + 1 });
      expect(scenario.calendar.updates.at(-1)).toMatchObject({
        eventId: original.id,
        dateKey: WEDNESDAY,
      });
      expect(planEvent(scenario, WEDNESDAY).durationS).toBeLessThanOrEqual(45 * 60 + 1);
      await snap(scenario, "life-happened-only-45-light");

      await dialog.getByRole("button", { name: CANT_RIDE }).click();
      await expect(dialog.getByRole("status")).toHaveText(
        "Today is now a rest day, on intervals.icu too.",
      );
      await expect(dialog).toHaveAccessibleName("Rest today");
      await expect(dialog.getByText("Was Endurance ride · 1h 40m", { exact: true })).toBeVisible();
      await expect(todayCard(scenario, WEDNESDAY)).toContainText("Rest today");
      await expect(todayCard(scenario, WEDNESDAY)).toContainText("was Endurance ride, 1h 40m");
      await expect
        .poll(() => writes(scenario))
        .toEqual({ ...start, updates: start.updates + 1, deletes: start.deletes + 1 });
      expect(scenario.calendar.deletes.at(-1)).toBe(original.id);
      await expect(
        dialog.getByRole("button", { name: "Keep it easy until I feel better" }),
      ).toHaveCount(0);

      await dialog.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(dialog.getByRole("status")).toHaveCount(0);
      await expect(dialog).toHaveAccessibleName("Endurance ride · 1h 40m");
      await expect
        .poll(() => writes(scenario))
        .toEqual({
          creates: start.creates + 1,
          updates: start.updates + 1,
          deletes: start.deletes + 1,
        });
      expect(scenario.calendar.creates.at(-1)).toMatchObject({ dateKey: WEDNESDAY });
      expect(planEvent(scenario, WEDNESDAY)).toMatchObject({
        name: original.name,
        description: original.description,
      });
      const touched = [
        ...scenario.calendar.creates.slice(start.creates).map((entry) => entry.dateKey),
        ...scenario.calendar.updates.slice(start.updates).map((entry) => entry.dateKey),
      ];
      expect(touched.every((dateKey) => dateKey === WEDNESDAY)).toBe(true);
      await scenario.page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(todayCard(scenario, WEDNESDAY)).toContainText("1h 40m");

      await openCoach(scenario);
      const receipts = scenario.page.locator('[data-coach-card-line="plan-change-receipt"]');
      await expect(receipts).toHaveText([
        "Life happened · Wed 7 Jan is now a 45 min ride",
        "Life happened · Wed 7 Jan is now a rest day",
        "Life happened undone · Wed 7 Jan is back to the Plan’s workout",
      ]);
      await expect(receipts.getByRole("button")).toHaveCount(0);
      await snap(scenario, "life-happened-receipts-light");
    });
  });

  test("opens the Workout sheet from Workout details", async ({ playwright }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchOn(playwright, WEDNESDAY);
    await recorded(scenario, testInfo, "life-happened-details", async () => {
      await openCalendar(scenario);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      const start = writes(scenario);
      await dialog.getByRole("button", { name: "Workout details", exact: true }).click();
      await expect(dialog).toBeHidden();
      const sheet = scenario.page.locator("[data-workout-sheet]");
      await expect(sheet.getByRole("heading", { level: 2 })).toHaveText("Endurance ride");
      await expect(sheet.getByRole("list", { name: "Steps", exact: true })).toBeVisible();
      expect(writes(scenario)).toEqual(start);
      await snap(scenario, "life-happened-details-light");
      await sheet.getByRole("button", { name: "Close", exact: true }).click();
      await expect(sheet).toBeHidden();
      await openLifeHappened(scenario, WEDNESDAY);
    });
  });

  test("keeps an interval workout's sets and targets when Only 45 min cuts it", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, async (backend) => {
      await runningPlan(backend);
      backend.icuFtp.settings = {
        id: 77,
        ftp: 250,
        indoorFtp: null,
        updated: "1998-01-02T08:00:00.000+00:00",
      };
      await backend.syncFtp();
      await backend.calendarRun();
      return isoDay(MONDAY);
    });
    await recorded(scenario, testInfo, "life-happened-intervals", async () => {
      await openCalendar(scenario);
      const original = planEvent(scenario, MONDAY);
      const before = stepLines(original.description);
      expect(before.some((step) => step.times > 1)).toBe(true);
      const dialog = await openLifeHappened(scenario, MONDAY);
      await expect(dialog).toHaveAccessibleName("Controlled effort · 1h 30m");
      await expect(dialog.getByRole("button", { name: ONLY_45 })).toContainText(
        "Same workout, cut to 45 min.",
      );
      const start = writes(scenario);
      await dialog.getByRole("button", { name: ONLY_45 }).click();
      await expect(dialog.getByRole("status")).toHaveText(
        "Today's ride is now 45 min, on intervals.icu too.",
      );
      await expect(todayCard(scenario, MONDAY)).toContainText("45m · was 1h 30m");
      await expect.poll(() => writes(scenario)).toEqual({ ...start, updates: start.updates + 1 });
      expect(scenario.calendar.updates.at(-1)).toMatchObject({ eventId: original.id });

      const after = stepLines(planEvent(scenario, MONDAY).description);
      expect(after.map(({ target, times }) => ({ target, times }))).toEqual(
        before.map(({ target, times }) => ({ target, times })),
      );
      expect(totalSeconds(after)).toBe(45 * 60);
      after.forEach((step, index) =>
        expect(step.seconds).toBeLessThanOrEqual(before[index]?.seconds ?? 0),
      );
      const work = after.find((step) => step.times > 1);
      const rest = after.filter((step) => step.times > 1)[1];
      if (work === undefined || rest === undefined) throw new TypeError("No set after Only 45");
      await snap(scenario, "life-happened-intervals-light");

      await dialog.getByRole("button", { name: "Workout details", exact: true }).click();
      const steps = scenario.page
        .locator("[data-workout-sheet]")
        .getByRole("list", { name: "Steps", exact: true });
      await expect(steps).toContainText(`${work.times} × ${work.seconds / 60}m`);
      await expect(steps).toContainText(`Intervals, ${rest.seconds / 60}m easy after each`);
      await snap(scenario, "life-happened-intervals-sheet-light");
    });
  });

  test("hides Only 45 min on an FTP test day", async ({ playwright }, testInfo) => {
    test.setTimeout(120_000);
    let testDay = 0;
    const scenario = await launch(playwright, async (backend) => {
      const card = await backend.seedTrainingCreation({
        ...TRAINING_INPUTS,
        overrides: { start: isoDay(MONDAY), ftp: { kind: "test-first" } },
      });
      const draft = await backend.previewCreation(card);
      const activated = await backend.activateCreation(card, draft);
      if (activated.status !== "activated") throw new TypeError("Training Plan was not activated");
      const ftpTest = draft.weeks
        .flatMap((week) => week.workouts)
        .find((workout) => workout.kind === "ftp-test");
      if (ftpTest?.date == null) throw new TypeError("The Plan has no FTP test");
      expect(ftpTest.minutes).toBeGreaterThan(45);
      testDay = Number(ftpTest.date.replaceAll("-", ""));
      await backend.calendarRun();
      backend.setCivilDate(ftpTest.date);
      return ftpTest.date;
    });
    await recorded(scenario, testInfo, "life-happened-ftp-test", async () => {
      await openCalendar(scenario);
      const dialog = await openLifeHappened(scenario, testDay);
      await expect(dialog).toHaveAccessibleName("FTP test · 1h 0m");
      await expect(dialog.getByRole("button", { name: CANT_RIDE })).toBeVisible();
      await expect(dialog.getByRole("button", { name: TIRED })).toBeVisible();
      await expect(dialog.getByRole("button", { name: ONLY_45 })).toHaveCount(0);
      await snap(scenario, "life-happened-ftp-test-light");
    });
  });

  test("asks before replacing today's workout edited in intervals.icu, also for a second option", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, async (backend, calendar) => {
      await runningPlan(backend);
      await backend.calendarRun();
      const today = calendar.events.find(
        (event) => event.dateKey === WEDNESDAY && event.externalId !== null,
      );
      if (today === undefined) throw new TypeError("Today's workout was not sent");
      calendar.editByAthlete(today.id, { durationS: 5400 });
      await backend.calendarRun();
      backend.setCivilDate(isoDay(WEDNESDAY));
      return isoDay(WEDNESDAY);
    });
    await recorded(scenario, testInfo, "life-happened-edited", async () => {
      await openCalendar(scenario);
      const edited = planEvent(scenario, WEDNESDAY);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      await expect(dialog).toHaveAccessibleName("Endurance ride · 1h 30m");
      await expect(
        dialog.getByText("Today · you edited it in intervals.icu.", { exact: true }),
      ).toBeVisible();
      const start = writes(scenario);
      await dialog.getByRole("button", { name: ONLY_45 }).click();
      const confirm = dialog.locator('[data-parity="edited-confirm"]');
      await expect(confirm).toContainText("Workout change · needs your OK");
      await expect(confirm.getByText("Today: Endurance ride becomes 45 min")).toBeVisible();
      await expect(
        confirm.getByText("Replaces your intervals.icu edit.", { exact: true }),
      ).toBeVisible();
      expect(writes(scenario)).toEqual(start);
      await snap(scenario, "life-happened-edited-confirm-light");

      await confirm.getByRole("button", { name: "Not now", exact: true }).click();
      await expect(confirm).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: ONLY_45 })).toBeVisible();
      expect(writes(scenario)).toEqual(start);

      await dialog.getByRole("button", { name: ONLY_45 }).click();
      await expect(confirm).toBeVisible();
      await confirm.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(dialog.getByRole("status")).toHaveText(
        "Today's ride is now 45 min, on intervals.icu too.",
      );
      await expect.poll(() => writes(scenario)).toEqual({ ...start, updates: start.updates + 1 });
      expect(scenario.calendar.updates.at(-1)).toMatchObject({
        eventId: edited.id,
        dateKey: WEDNESDAY,
      });
      await scenario.page.keyboard.press("Escape");

      await editTodayInIntervals(scenario, edited.id, 3000);
      const again = await openLifeHappened(scenario, WEDNESDAY);
      await expect(again).toHaveAccessibleName("Endurance ride · 50m");
      await expect(
        again.getByText("Today · you edited it in intervals.icu.", { exact: true }),
      ).toBeVisible();
      const second = writes(scenario);
      await again.getByRole("button", { name: CANT_RIDE }).click();
      await expect(confirm.getByText("Today: Endurance ride becomes a rest day")).toBeVisible();
      await expect(
        confirm.getByText("Replaces your intervals.icu edit.", { exact: true }),
      ).toBeVisible();
      expect(writes(scenario)).toEqual(second);
      await snap(scenario, "life-happened-edited-second-confirm-light");
      await confirm.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(again.getByRole("status")).toHaveText(
        "Today is now a rest day, on intervals.icu too.",
      );
      await expect.poll(() => writes(scenario)).toEqual({ ...second, deletes: second.deletes + 1 });
      expect(scenario.calendar.deletes.at(-1)).toBe(edited.id);
    });
  });

  test("asks before Undo replaces an intervals.icu edit made after the tap", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchOn(playwright, WEDNESDAY);
    await recorded(scenario, testInfo, "life-happened-edited-undo", async () => {
      await openCalendar(scenario);
      const original = planEvent(scenario, WEDNESDAY);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      await dialog.getByRole("button", { name: ONLY_45 }).click();
      await expect(dialog.getByRole("status")).toHaveText(
        "Today's ride is now 45 min, on intervals.icu too.",
      );
      await scenario.page.keyboard.press("Escape");

      await editTodayInIntervals(scenario, original.id, 3000);
      const again = await openLifeHappened(scenario, WEDNESDAY);
      await expect(again).toHaveAccessibleName("Endurance ride · 50m");
      await expect(again.getByRole("status")).toHaveText(
        "Today's ride is now 45 min in your Plan.",
      );
      const start = writes(scenario);
      await again.getByRole("button", { name: "Undo", exact: true }).click();
      const confirm = again.locator('[data-parity="edited-confirm"]');
      await expect(confirm.getByText("Today: back to Endurance ride, 1h 40m")).toBeVisible();
      await expect(
        confirm.getByText("Replaces your intervals.icu edit.", { exact: true }),
      ).toBeVisible();
      expect(writes(scenario)).toEqual(start);
      await snap(scenario, "life-happened-edited-undo-confirm-light");

      await confirm.getByRole("button", { name: "Not now", exact: true }).click();
      await expect(confirm).toHaveCount(0);
      await expect(again.getByRole("status")).toHaveText(
        "Today's ride is now 45 min in your Plan.",
      );
      expect(writes(scenario)).toEqual(start);

      await again.getByRole("button", { name: "Undo", exact: true }).click();
      await confirm.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(again.getByRole("status")).toHaveCount(0);
      await expect(again).toHaveAccessibleName("Endurance ride · 1h 40m");
      await expect.poll(() => writes(scenario)).toEqual({ ...start, updates: start.updates + 1 });
      expect(scenario.calendar.updates.at(-1)).toMatchObject({ eventId: original.id });
      expect(planEvent(scenario, WEDNESDAY)).toMatchObject({
        name: original.name,
        description: original.description,
      });
    });
  });

  test("asks before replacing an intervals.icu edit the athlete kept", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, async (backend, calendar) => {
      await runningPlan(backend);
      await backend.calendarRun();
      const today = calendar.events.find(
        (event) => event.dateKey === WEDNESDAY && event.externalId !== null,
      );
      if (today === undefined) throw new TypeError("Today's workout was not sent");
      calendar.editByAthlete(today.id, { durationS: 5400 });
      await backend.calendarRun();
      backend.setCivilDate(isoDay(WEDNESDAY));
      return isoDay(WEDNESDAY);
    });
    await recorded(scenario, testInfo, "life-happened-kept-edit", async () => {
      await openCalendar(scenario);
      const edited = planEvent(scenario, WEDNESDAY);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      await dialog.getByRole("button", { name: "Workout details", exact: true }).click();
      const change = scenario.page.locator("[data-change-sheet]");
      await expect(change).toHaveAttribute("data-change-sheet", "edited");
      await change.getByRole("button", { name: /^Keep / }).click();
      await expect(change).toBeHidden({ timeout: 15_000 });

      const kept = await openLifeHappened(scenario, WEDNESDAY);
      await expect(kept).toHaveAccessibleName("Endurance ride · 1h 30m");
      await expect(
        kept.getByText("Today · you edited it in intervals.icu.", { exact: true }),
      ).toBeVisible();
      const start = writes(scenario);
      await kept.getByRole("button", { name: ONLY_45 }).click();
      const confirm = kept.locator('[data-parity="edited-confirm"]');
      await expect(confirm.getByText("Today: Endurance ride becomes 45 min")).toBeVisible();
      await expect(
        confirm.getByText("Replaces your intervals.icu edit.", { exact: true }),
      ).toBeVisible();
      expect(writes(scenario)).toEqual(start);
      await snap(scenario, "life-happened-kept-edit-confirm-light");
      await confirm.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(kept.getByRole("status")).toHaveText(
        "Today's ride is now 45 min, on intervals.icu too.",
      );
      await expect.poll(() => writes(scenario)).toEqual({ ...start, updates: start.updates + 1 });
      expect(scenario.calendar.updates.at(-1)).toMatchObject({ eventId: edited.id });
      expect(planEvent(scenario, WEDNESDAY).durationS).toBeLessThanOrEqual(45 * 60 + 1);
    });
  });

  test("ends the result line and Undo when the day rolls over", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchOn(playwright, WEDNESDAY);
    await recorded(scenario, testInfo, "life-happened-next-day", async () => {
      await openCalendar(scenario);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      await dialog.getByRole("button", { name: CANT_RIDE }).click();
      await expect(dialog.getByRole("status")).toHaveText(
        "Today is now a rest day, on intervals.icu too.",
      );
      await expect(dialog.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
      await scenario.page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();

      const start = writes(scenario);
      await refreshToday(scenario, THURSDAY);
      await expect(scenario.page.locator('[data-parity="life-happened-card"]')).toHaveCount(0);
      const yesterday = cell(scenario, WEDNESDAY);
      await expect(yesterday.locator('[data-parity="was-planned-card"]')).toHaveText(
        /^Rest day.*was Endurance ride$/u,
      );
      await expect(yesterday.getByRole("button")).toHaveCount(0);
      await expect(scenario.page.locator('[data-parity="life-happened-result"]')).toHaveCount(0);
      await expect(scenario.page.locator('[data-parity="life-happened-undo"]')).toHaveCount(0);
      expect(writes(scenario)).toEqual(start);
      await snap(scenario, "life-happened-next-day-light");
    });
  });

  test("keeps it easy until the athlete feels better, and ends by itself after its last day", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(180_000);
    const scenario = await launchOn(playwright, WEDNESDAY);
    await recorded(scenario, testInfo, "life-happened-keep-easy", async () => {
      await openCalendar(scenario);
      const hard = planEvent(scenario, NEXT_MONDAY);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      await dialog.getByRole("button", { name: TIRED }).click();
      await expect(dialog.getByRole("status")).toHaveText(
        "Today is now a rest day, on intervals.icu too.",
      );
      const offer = dialog.locator('[data-parity="keep-easy-offer"]');
      await expect(offer).toContainText("Keep it easy until I feel better");
      await expect(offer).toContainText("Hard workouts become easy rides for up to 7 days.");
      await snap(scenario, "life-happened-tired-light");

      const start = writes(scenario);
      await offer.click();
      const keepEasy = dialog.locator('[data-parity="keep-easy-confirm"]');
      await expect(keepEasy).toContainText("Workout change · needs your OK");
      await expect(
        keepEasy.getByText("Keep it easy until Wed 14 Jan", { exact: true }),
      ).toBeVisible();
      await expect(
        keepEasy.getByText("It ends sooner when you tap I feel better.", { exact: true }),
      ).toBeVisible();
      await expect(keepEasy).toContainText("Mon 12 Jan");
      await expect(keepEasy).toContainText("Controlled effort");
      await expect(keepEasy).toContainText("Easy ride, 1h 30m");
      await expect(
        keepEasy.getByText("Goes to intervals.icu after you approve, so your head unit gets it.", {
          exact: true,
        }),
      ).toBeVisible();
      expect(writes(scenario)).toEqual(start);
      await snap(scenario, "life-happened-keep-easy-confirm-light");
      await keepEasy.getByRole("button", { name: "Approve", exact: true }).click();

      const banner = scenario.page.locator('[data-parity="keeping-easy-banner"]');
      await expect(banner).toHaveText(
        /Keeping it easy until Wed 14 Jan: hard workouts are easy rides\./u,
      );
      await expect.poll(() => writes(scenario)).toEqual({ ...start, updates: start.updates + 1 });
      expect(scenario.calendar.updates.at(-1)).toMatchObject({
        eventId: hard.id,
        name: "Easy ride",
      });
      await expect(cell(scenario, NEXT_MONDAY)).toContainText("Easy ride");
      await expect(cell(scenario, NEXT_MONDAY)).toContainText("was Controlled effort");
      await scenario.page.keyboard.press("Escape");
      await snap(scenario, "life-happened-keeping-easy-light");

      await banner.getByRole("button", { name: "I feel better", exact: true }).click();
      const feelBetter = scenario.page.locator('[data-parity="feel-better-confirm"]');
      await expect(feelBetter.getByText("Hard workouts come back", { exact: true })).toBeVisible();
      await expect(feelBetter).toContainText("Mon 12 Jan");
      await expect(feelBetter).toContainText("Controlled effort, 1h 30m");
      expect(writes(scenario)).toEqual({ ...start, updates: start.updates + 1 });
      await snap(scenario, "life-happened-feel-better-confirm-light");
      await feelBetter.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(banner).toHaveCount(0);
      await expect.poll(() => writes(scenario)).toEqual({ ...start, updates: start.updates + 2 });
      expect(scenario.calendar.updates.at(-1)).toMatchObject({
        eventId: hard.id,
        name: "Controlled effort",
      });

      const again = await openLifeHappened(scenario, WEDNESDAY);
      await again.locator('[data-parity="keep-easy-offer"]').click();
      await again
        .locator('[data-parity="keep-easy-confirm"]')
        .getByRole("button", { name: "Approve", exact: true })
        .click();
      await expect(banner).toBeVisible();
      await expect.poll(() => writes(scenario)).toEqual({ ...start, updates: start.updates + 3 });
      await scenario.page.keyboard.press("Escape");

      const beforeEnd = writes(scenario);
      await refreshToday(scenario, AFTER_KEEP_EASY);
      await expect(banner).toHaveCount(0);
      expect(writes(scenario)).toEqual(beforeEnd);

      await openCoach(scenario);
      await expect(
        scenario.page.locator('[data-coach-card-line="plan-change-receipt"]'),
      ).toHaveText([
        "Life happened · Wed 7 Jan is now a rest day",
        "Keep it easy until Wed 14 Jan; hard workouts are easy rides",
        "You feel better; hard workouts are back from Thu 8 Jan",
        "Keep it easy until Wed 14 Jan; hard workouts are easy rides",
        "Keep it easy ended; hard workouts are back from Thu 15 Jan",
      ]);
      await snap(scenario, "life-happened-keep-easy-receipts-light");
    });
  });

  test("changes nothing when the athlete taps Not now on Keep it easy or I feel better", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchOn(playwright, WEDNESDAY);
    await recorded(scenario, testInfo, "life-happened-not-now", async () => {
      await openCalendar(scenario);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      await dialog.getByRole("button", { name: TIRED }).click();
      const offer = dialog.locator('[data-parity="keep-easy-offer"]');
      await expect(offer).toBeVisible();
      const banner = scenario.page.locator('[data-parity="keeping-easy-banner"]');

      const start = writes(scenario);
      await offer.click();
      const keepEasy = dialog.locator('[data-parity="keep-easy-confirm"]');
      await keepEasy.getByRole("button", { name: "Not now", exact: true }).click();
      await expect(keepEasy).toHaveCount(0);
      await expect(offer).toBeVisible();
      await expect(dialog.getByRole("status")).toHaveText(
        "Today is now a rest day, on intervals.icu too.",
      );
      await expect(banner).toHaveCount(0);
      expect(writes(scenario)).toEqual(start);
      await snap(scenario, "life-happened-keep-easy-not-now-light");

      await offer.click();
      await keepEasy.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(banner).toBeVisible();
      await expect.poll(() => writes(scenario)).toEqual({ ...start, updates: start.updates + 1 });
      await scenario.page.keyboard.press("Escape");

      const easy = writes(scenario);
      const feelBetter = scenario.page.locator('[data-parity="feel-better-confirm"]');
      await banner.getByRole("button", { name: "I feel better", exact: true }).click();
      await expect(feelBetter).toContainText("Mon 12 Jan");
      await feelBetter.getByRole("button", { name: "Not now", exact: true }).click();
      await expect(feelBetter).toHaveCount(0);
      await expect(banner).toHaveText(
        /Keeping it easy until Wed 14 Jan: hard workouts are easy rides\./u,
      );
      await expect(cell(scenario, NEXT_MONDAY)).toContainText("Easy ride");
      expect(writes(scenario)).toEqual(easy);
      await snap(scenario, "life-happened-feel-better-not-now-light");

      await openCoach(scenario);
      await expect(
        scenario.page.locator('[data-coach-card-line="plan-change-receipt"]'),
      ).toHaveText([
        "Life happened · Wed 7 Jan is now a rest day",
        "Keep it easy until Wed 14 Jan; hard workouts are easy rides",
      ]);
    });
  });

  test("runs one Keep it easy at a time, and ends it from a planned rest day", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchOn(playwright, WEDNESDAY);
    await recorded(scenario, testInfo, "life-happened-rest-day-feel-better", async () => {
      await openCalendar(scenario);
      const hard = planEvent(scenario, NEXT_MONDAY);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      await dialog.getByRole("button", { name: TIRED }).click();
      await dialog.locator('[data-parity="keep-easy-offer"]').click();
      await dialog
        .locator('[data-parity="keep-easy-confirm"]')
        .getByRole("button", { name: "Approve", exact: true })
        .click();
      const banner = scenario.page.locator('[data-parity="keeping-easy-banner"]');
      await expect(banner).toBeVisible();
      await scenario.page.keyboard.press("Escape");

      const wednesday = await openLifeHappened(scenario, WEDNESDAY);
      await expect(wednesday.getByRole("status")).toHaveText(
        "Today is now a rest day, on intervals.icu too.",
      );
      await expect(wednesday.locator('[data-parity="keep-easy-offer"]')).toHaveCount(0);
      await scenario.page.keyboard.press("Escape");

      await refreshToday(scenario, SATURDAY);
      const saturday = await openLifeHappened(scenario, SATURDAY);
      await saturday.getByRole("button", { name: TIRED }).click();
      await expect(saturday.getByRole("status")).toHaveText(
        "Today is now a rest day, on intervals.icu too.",
      );
      await expect(saturday.locator('[data-parity="keep-easy-offer"]')).toHaveCount(0);
      await expect(banner).toHaveText(
        /Keeping it easy until Wed 14 Jan: hard workouts are easy rides\./u,
      );
      await snap(scenario, "life-happened-one-keep-easy-light");
      await scenario.page.keyboard.press("Escape");

      await refreshToday(scenario, SUNDAY);
      await expect(cell(scenario, SUNDAY)).toContainText("Rest day");
      await expect(scenario.page.locator('[data-parity="life-happened-card"]')).toHaveCount(0);
      const start = writes(scenario);
      await banner.getByRole("button", { name: "I feel better", exact: true }).click();
      const feelBetter = scenario.page.locator('[data-parity="feel-better-confirm"]');
      await expect(feelBetter.getByText("Hard workouts come back", { exact: true })).toBeVisible();
      await expect(feelBetter).toContainText("Mon 12 Jan");
      await expect(feelBetter).toContainText("Controlled effort, 1h 30m");
      await snap(scenario, "life-happened-rest-day-feel-better-light");
      await feelBetter.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(banner).toHaveCount(0);
      await expect.poll(() => writes(scenario)).toEqual({ ...start, updates: start.updates + 1 });
      expect(scenario.calendar.updates.at(-1)).toMatchObject({
        eventId: hard.id,
        name: "Controlled effort",
      });
      await expect(cell(scenario, NEXT_MONDAY)).toContainText("Controlled effort");
    });
  });

  test("offers Life happened only on today's Plan workout, never for or to a workout added in intervals.icu by hand, and hides Only 45 min at 45 min or less", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const added = [handAdded(900, TUESDAY), handAdded(901, WEDNESDAY)];
    const scenario = await launch(playwright, async (backend, calendar) => {
      calendar.events.push(...added.map((event) => ({ ...event })));
      const planId = await runningPlan(backend);
      await backend.calendarRun();
      backend.setCivilDate(isoDay(WEDNESDAY));
      const version = (await backend.library()).active?.version;
      if (version === undefined) throw new TypeError("No active Plan");
      const preview = await backend.previewChange({
        commandId: "seed-wednesday-45-preview",
        planId,
        expectedVersion: version,
        intent: { kind: "weekday-duration", day: 3, minutes: 45 },
      });
      if (preview.status !== "previewed") throw new TypeError("45-minute Wednesday was refused");
      await backend.applyChange({
        commandId: "seed-wednesday-45-apply",
        planId,
        changeId: preview.change.changeId,
        expectedVersion: version,
        decision: "apply",
      });
      await backend.calendarRun();
      for (const event of added)
        expect(
          calendar.lists.some(
            (window) => window.startDateKey <= event.dateKey && event.dateKey <= window.endDateKey,
          ),
        ).toBe(true);
      return isoDay(WEDNESDAY);
    });
    await recorded(scenario, testInfo, "life-happened-where", async () => {
      await openCalendar(scenario);
      const plan = planEvent(scenario, WEDNESDAY);
      await expect(scenario.page.locator('[data-parity="life-happened-card"]')).toHaveCount(1);
      await expect(scenario.page.getByText("Hill repeats")).toHaveCount(0);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      await expect(dialog).toHaveAccessibleName("Endurance ride · 45m");
      await expect(dialog.getByRole("button", { name: ONLY_45 })).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: CANT_RIDE })).toBeVisible();
      await expect(dialog.getByRole("button", { name: TIRED })).toBeVisible();

      const start = writes(scenario);
      const listed = scenario.calendar.lists.length;
      await dialog.getByRole("button", { name: CANT_RIDE }).click();
      await expect(dialog.getByRole("status")).toHaveText(
        "Today is now a rest day, on intervals.icu too.",
      );
      await expect.poll(() => writes(scenario)).toEqual({ ...start, deletes: start.deletes + 1 });
      expect(scenario.calendar.deletes.at(-1)).toBe(plan.id);
      expect(
        scenario.calendar.lists
          .slice(listed)
          .some((window) => window.startDateKey <= WEDNESDAY && WEDNESDAY <= window.endDateKey),
      ).toBe(true);
      expect(scenario.calendar.events.filter((event) => event.externalId === null)).toEqual(added);
      await scenario.page.keyboard.press("Escape");
      await expect(scenario.page.locator('[data-parity="life-happened-card"]')).toHaveCount(1);

      await refreshToday(scenario, TUESDAY);
      await expect(cell(scenario, TUESDAY)).toContainText("Rest day");
      await expect(cell(scenario, TUESDAY)).not.toContainText("Hill repeats");
      await expect(scenario.page.locator('[data-parity="life-happened-card"]')).toHaveCount(0);
      await expect(scenario.page.locator('[data-parity="life-happened-popover"]')).toHaveCount(0);

      await refreshToday(scenario, MONDAY);
      await expect(scenario.page.locator('[data-parity="life-happened-card"]')).toHaveCount(1);
      await expect(todayCard(scenario, MONDAY)).toContainText("Controlled effort");
      expect(scenario.calendar.events.filter((event) => event.externalId === null)).toEqual(added);
    });
  });

  test("does not offer Life happened on race day", async ({ playwright }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTraining({
        goal: "event",
        event: { name: "Valley Gran Fondo", date: isoDay(RACE_DAY) },
      });
      if (seed.planId === null) throw new TypeError("Event Plan was not activated");
      await backend.calendarRun();
      backend.setCivilDate(isoDay(WEDNESDAY));
      return isoDay(WEDNESDAY);
    });
    await recorded(scenario, testInfo, "life-happened-race-day", async () => {
      await openCalendar(scenario);
      await expect(todayCard(scenario, WEDNESDAY)).toHaveAttribute("aria-haspopup", "dialog");
      await refreshToday(scenario, RACE_DAY);
      await expect(scenario.page.locator('[data-parity="life-happened-card"]')).toHaveCount(0);
      await cell(scenario, RACE_DAY).getByRole("button").first().click();
      await expect(scenario.page.locator("[data-workout-sheet]")).toContainText("Race day");
      await expect(scenario.page.locator('[data-parity="life-happened-popover"]')).toHaveCount(0);
    });
  });

  test("puts today's workout back in this week's pool when the athlete can't ride, and Undo brings it back", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTraining({ mode: "flexible" });
      if (seed.planId === null) throw new TypeError("Flexible Plan was not activated");
      const library = await backend.library();
      const chosen = library.active?.todayChoice?.eligible[0];
      const version = library.active?.version;
      if (chosen === undefined || version === undefined)
        throw new TypeError("Today's choice is unavailable");
      const preview = await backend.previewChange({
        commandId: "seed-choose-today-preview",
        planId: seed.planId,
        expectedVersion: version,
        intent: { kind: "choose-workout", workoutId: chosen.workoutId },
      });
      if (preview.status !== "previewed") throw new TypeError("Today's choice was refused");
      await backend.applyChange({
        commandId: "seed-choose-today-apply",
        planId: seed.planId,
        changeId: preview.change.changeId,
        expectedVersion: version,
        decision: "apply",
      });
      await backend.calendarRun();
      return isoDay(MONDAY);
    });
    await recorded(scenario, testInfo, "life-happened-pool", async () => {
      await openCalendar(scenario);
      const chosen = planEvent(scenario, MONDAY);
      const dialog = await openLifeHappened(scenario, MONDAY);
      await expect(dialog).toHaveAccessibleName("Controlled effort · 1h 30m");
      await expect(dialog.getByRole("button", { name: ONLY_45 })).toContainText(
        "Same workout, cut to 45 min.",
      );
      const start = writes(scenario);
      await dialog.getByRole("button", { name: CANT_RIDE }).click();
      await expect(dialog.getByRole("status")).toHaveText(
        "Back in this week's pool, and off intervals.icu too.",
      );
      await expect(todayCard(scenario, MONDAY)).toContainText(
        "Controlled effort is back in the pool",
      );
      await expect.poll(() => writes(scenario)).toEqual({ ...start, deletes: start.deletes + 1 });
      expect(scenario.calendar.deletes.at(-1)).toBe(chosen.id);
      const planId = (await scenario.backend.library()).active?.planId;
      if (planId === undefined) throw new TypeError("No active Plan");
      const dated = async () =>
        (await scenario.backend.physicalWorkouts(planId)).filter(
          (workout) => workout.dateKey !== null,
        );
      expect(await dated()).toHaveLength(0);
      await snap(scenario, "life-happened-pool-light");

      await popover(scenario).getByRole("button", { name: "Undo", exact: true }).click();
      await expect(popover(scenario).getByRole("status")).toHaveCount(0);
      await expect(popover(scenario)).toHaveAccessibleName("Controlled effort · 1h 30m");
      await expect(todayCard(scenario, MONDAY)).toContainText("Controlled effort");
      await expect(todayCard(scenario, MONDAY)).not.toContainText("back in the pool");
      await expect
        .poll(() => writes(scenario))
        .toEqual({ ...start, creates: start.creates + 1, deletes: start.deletes + 1 });
      expect(scenario.calendar.creates.at(-1)).toMatchObject({
        dateKey: MONDAY,
        name: chosen.name,
      });
      expect(planEvent(scenario, MONDAY)).toMatchObject({
        name: chosen.name,
        description: chosen.description,
      });
      expect(await dated()).toHaveLength(1);
      await snap(scenario, "life-happened-pool-undo-light");
    });
  });

  test("ends Life happened for today once a ride for today syncs", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchOn(playwright, WEDNESDAY);
    await recorded(scenario, testInfo, "life-happened-ride-synced", async () => {
      await openCalendar(scenario);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      await dialog.getByRole("button", { name: ONLY_45 }).click();
      await expect(dialog.getByRole("status")).toHaveText(
        "Today's ride is now 45 min, on intervals.icu too.",
      );
      await expect(dialog.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
      await scenario.page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();

      let landed = false;
      scenario.backend.syncCapture = async () => {
        if (landed) return;
        landed = true;
        await scenario.backend.seedCalendarRide({
          key: rideKey(1),
          dateKey: WEDNESDAY,
          name: "Synthetic evening ride",
          movingS: 45 * 60,
          distanceM: 22_000,
        });
      };
      const syncs = scenario.backend.syncs;
      await scenario.page.locator("button.sync-chip").click();
      await expect.poll(() => scenario.backend.syncs).toBe(syncs + 1);
      await expect(scenario.page.locator("[data-sync-chip]")).toHaveAttribute(
        "data-status",
        "synced",
      );
      await reopenCalendar(scenario);
      const today = cell(scenario, WEDNESDAY);
      await expect(today).toContainText("A 45m ride synced");
      await snap(scenario, "life-happened-ride-synced-light");

      await expect(todayCard(scenario, WEDNESDAY)).toHaveCount(0);
      await expect(scenario.page.locator('[data-parity="life-happened-result"]')).toHaveCount(0);
      await expect(scenario.page.locator('[data-parity="life-happened-undo"]')).toHaveCount(0);
      await today.getByRole("button", { name: /^Endurance ride/u }).click();
      const sheet = scenario.page.locator("[data-workout-sheet]");
      await expect(sheet.getByRole("heading", { level: 2 })).toHaveText("Endurance ride");
      await expect(popover(scenario)).toHaveCount(0);
      await expect(scenario.page.getByText("Life happened?", { exact: true })).toHaveCount(0);
    });
  });
});
