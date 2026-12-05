import { expect, test, type Locator, type TestInfo } from "@playwright/test";
import type { PlanMirrorEvent } from "@enduragent/engine";
import {
  cell,
  close,
  isoDay,
  launch,
  openCalendar,
  snap,
  type Scenario,
} from "../helpers/calendar-app.js";
import { recordScreencast } from "../helpers/screencast.js";

const MONDAY = 19980105;
const TUESDAY = 19980106;
const WEDNESDAY = 19980107;
const NEXT_MONDAY = 19980112;
const AFTER_KEEP_EASY = 19980115;
const RACE_DAY = 19980111;

const ONLY_45 = /^Only 45 min today/u;
const CANT_RIDE = /^Can't ride today/u;
const TIRED = /^Tired or sick/u;

interface Writes {
  readonly creates: number;
  readonly updates: number;
  readonly deletes: number;
}

function writes(scenario: Scenario): Writes {
  return {
    creates: scenario.calendar.creates.length,
    updates: scenario.calendar.updates.length,
    deletes: scenario.calendar.deletes.length,
  };
}

function planEvent(scenario: Scenario, dateKey: number): PlanMirrorEvent {
  const event = scenario.calendar.events.find(
    (entry) => entry.dateKey === dateKey && entry.externalId !== null,
  );
  if (event === undefined) throw new TypeError(`No Plan workout on intervals.icu on ${dateKey}`);
  return event;
}

function todayCard(scenario: Scenario, dateKey: number): Locator {
  return cell(scenario, dateKey).locator('[data-parity="life-happened-card"]');
}

function popover(scenario: Scenario): Locator {
  return scenario.page.locator('[data-parity="life-happened-popover"]');
}

async function openLifeHappened(scenario: Scenario, dateKey: number): Promise<Locator> {
  const card = todayCard(scenario, dateKey);
  await expect(card).toHaveAttribute("aria-haspopup", "dialog");
  await card.click();
  await expect(card).toHaveAttribute("aria-expanded", "true");
  const dialog = popover(scenario);
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openCoach(scenario: Scenario): Promise<void> {
  await scenario.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
}

async function refreshToday(scenario: Scenario, dateKey: number): Promise<void> {
  scenario.backend.setCivilDate(isoDay(dateKey));
  await scenario.page.clock.setFixedTime(new Date(`${isoDay(dateKey)}T12:00:00Z`));
  await scenario.page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(scenario.page.locator('[data-calendar-state="ready"]')).toBeVisible();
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

async function runningPlan(backend: Scenario["backend"]) {
  const seed = await backend.seedActiveTraining();
  if (seed.planId === null) throw new TypeError("Training Plan was not activated");
  return seed.planId;
}

test.describe("Life happened on today's workout", () => {
  test("applies each option with one intervals.icu write, a later option replaces it, and Undo restores the Plan's workout", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launch(playwright, async (backend) => {
      await runningPlan(backend);
      await backend.calendarRun();
      backend.setCivilDate(isoDay(WEDNESDAY));
      return isoDay(WEDNESDAY);
    });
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
      const receipts = scenario.page.locator('[data-parity="plan-change-receipt"]');
      await expect(receipts).toHaveText([
        "Life happened · Wed 7 Jan is now a 45 min ride",
        "Life happened · Wed 7 Jan is now a rest day",
        "Life happened undone · Wed 7 Jan is back to the Plan's workout",
      ]);
      await expect(receipts.getByRole("button")).toHaveCount(0);
      await snap(scenario, "life-happened-receipts-light");
    });
  });

  test("asks before replacing today's workout edited in intervals.icu", async ({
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
    });
  });

  test("keeps it easy until the athlete feels better, and ends by itself after its last day", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(180_000);
    const scenario = await launch(playwright, async (backend) => {
      await runningPlan(backend);
      await backend.calendarRun();
      backend.setCivilDate(isoDay(WEDNESDAY));
      return isoDay(WEDNESDAY);
    });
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
      await expect(scenario.page.locator('[data-parity="plan-change-receipt"]')).toHaveText([
        "Life happened · Wed 7 Jan is now a rest day",
        "Keep it easy until Wed 14 Jan; hard workouts are easy rides",
        "You feel better; hard workouts are back from Thu 8 Jan",
        "Keep it easy until Wed 14 Jan; hard workouts are easy rides",
        "Keep it easy ended; hard workouts are back from Thu 15 Jan",
      ]);
      await snap(scenario, "life-happened-keep-easy-receipts-light");
    });
  });

  test("offers Life happened only on today's Plan workout, and hides Only 45 min at 45 min or less", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, async (backend, calendar) => {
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
      calendar.events.push({
        id: 900,
        dateKey: TUESDAY,
        externalId: null,
        name: "Hill repeats",
        type: "Ride",
        description: null,
        durationS: 3600,
        updated: "1998-01-01T00:00:00.000+00:00",
      });
      return isoDay(WEDNESDAY);
    });
    await recorded(scenario, testInfo, "life-happened-where", async () => {
      await openCalendar(scenario);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      await expect(dialog).toHaveAccessibleName("Endurance ride · 45m");
      await expect(dialog.getByRole("button", { name: ONLY_45 })).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: CANT_RIDE })).toBeVisible();
      await expect(dialog.getByRole("button", { name: TIRED })).toBeVisible();
      await scenario.page.keyboard.press("Escape");
      await expect(scenario.page.locator('[data-parity="life-happened-card"]')).toHaveCount(1);

      await refreshToday(scenario, TUESDAY);
      await expect(cell(scenario, TUESDAY)).toContainText("Rest day");
      await expect(scenario.page.locator('[data-parity="life-happened-card"]')).toHaveCount(0);
      await expect(scenario.page.locator('[data-parity="life-happened-popover"]')).toHaveCount(0);

      await refreshToday(scenario, MONDAY);
      await expect(scenario.page.locator('[data-parity="life-happened-card"]')).toHaveCount(1);
      await expect(todayCard(scenario, MONDAY)).toContainText("Controlled effort");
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

  test("puts today's workout back in this week's pool when the athlete can't ride", async ({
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
      const dated = (await scenario.backend.physicalWorkouts(planId)).filter(
        (workout) => workout.dateKey !== null,
      );
      expect(dated).toHaveLength(0);
      await snap(scenario, "life-happened-pool-light");
    });
  });
});
