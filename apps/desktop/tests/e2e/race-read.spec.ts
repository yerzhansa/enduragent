import { expect, test, type Locator } from "@playwright/test";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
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

const RACE_S = 17_520;
const BASE_PLAN_RACE = 19980705;

function kindOf(structureJson: string): string | null {
  const structure: unknown = JSON.parse(structureJson);
  return structure !== null &&
    typeof structure === "object" &&
    "kind" in structure &&
    typeof structure.kind === "string"
    ? structure.kind
    : null;
}

async function eventWorkout(backend: PlanCreationBackend, planId: string | null) {
  if (planId === null) throw new TypeError("Training Plan was not activated");
  const event = (await backend.physicalWorkouts(planId)).find(
    (workout) => kindOf(workout.structureJson) === "event" && workout.dateKey !== null,
  );
  if (event?.dateKey == null) throw new TypeError("Training Plan has no event");
  return { ...event, planId, dateKey: event.dateKey };
}

function writtenDay(dateKey: number, parts: Intl.DateTimeFormatOptions): string {
  return new Date(`${isoDay(dateKey)}T12:00:00Z`).toLocaleDateString("en-GB", {
    ...parts,
    timeZone: "UTC",
  });
}

function shortDay(dateKey: number): string {
  return writtenDay(dateKey, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

function dayBefore(dateKey: number): number {
  return Number(
    new Date(Date.parse(`${isoDay(dateKey)}T12:00:00Z`) - 86_400_000)
      .toISOString()
      .slice(0, 10)
      .replaceAll("-", ""),
  );
}

async function themes(scenario: Scenario, name: string, part?: Locator) {
  await snap(scenario, `${name}-light`, part);
  if (process.env.CALENDAR_SHOTS_DIR === undefined) return;
  const html = scenario.page.locator("html");
  await scenario.page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await expect(html).toHaveAttribute("data-theme", "dark");
  await snap(scenario, `${name}-dark`, part);
  await scenario.page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await expect(html).toHaveAttribute("data-theme", "light");
}

async function openActivityReview(scenario: Scenario) {
  await scenario.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(scenario.page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

function raceRow(scenario: Scenario) {
  return scenario.page
    .getByRole("navigation", { name: "Activities" })
    .locator(`[data-ride-id="${rideKey(7)}"]`);
}

test.describe("The race read", () => {
  test("names the race on its day, asks Is this it? once the ride syncs, then reads Race once confirmed", async ({
    playwright,
  }) => {
    let raceDateKey = 0;
    let planId = "";
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTraining({ goal: "event" });
      await backend.calendarIdle();
      const race = await eventWorkout(backend, seed.planId);
      raceDateKey = race.dateKey;
      planId = race.planId;
      backend.setCivilDate(isoDay(race.dateKey));
      return isoDay(race.dateKey);
    });
    try {
      await openCalendar(scenario);
      const day = cell(scenario, raceDateKey);
      await expect(day).toContainText("Local cycling event");
      await expect(
        day,
        "the race-day card shows the placeholder length, not the race",
      ).toContainText("Race · your Plan’s goal");
      await expect(day).not.toContainText("1h 0m");
      await expect(scenario.page.locator("[data-season-strip]")).toContainText(
        `Race ${writtenDay(raceDateKey, { day: "numeric", month: "short" })}`,
      );
      await themes(scenario, "race-day-before");
      await scenario.page.getByRole("button", { name: "Plan details" }).click();
      const sheet = scenario.page.getByRole("complementary", { name: "Plan details" });
      await expect(sheet).toContainText(
        `Race${writtenDay(raceDateKey, { weekday: "short", day: "numeric", month: "short" }).replace(",", "")}`,
      );
      await expect(sheet).not.toContainText("Ends");
      await themes(scenario, "race-plan-details", sheet);
      await sheet.getByRole("button", { name: "Close" }).click();
      await expect(sheet).toBeHidden();

      await scenario.backend.seedCalendarRide({
        key: rideKey(7),
        dateKey: raceDateKey,
        name: "Synthetic race ride",
        movingS: RACE_S,
        distanceM: 142_000,
        averageWatts: 205,
      });
      await openActivityReview(scenario);
      await openCalendar(scenario);
      await expect(day).toContainText("A 4h 52m ride synced");
      await expect(day, "the race day does not ask about the synced ride").toContainText(
        "Is this it?",
      );
      await expect(day).not.toContainText("Missed");
      await themes(scenario, "race-day-ride-synced");

      await openActivityReview(scenario);
      await expect(raceRow(scenario)).toContainText("Is this Local cycling event? Confirm");
      const card = scenario.page.getByRole("region", { name: "Planned workout match" });
      await card.getByRole("button", { name: "Yes, it is" }).click();
      await expect(card).toBeHidden({ timeout: 15_000 });
      await expect(raceRow(scenario), "the confirmed race does not read Race").toContainText(
        /Race$/u,
      );
      await expect(raceRow(scenario)).not.toContainText("Done differently");
      await openCalendar(scenario);
      await expect(day, "the confirmed race-day card does not read Race").toContainText(
        "Race · 4h 52m",
      );
      expect(planId).not.toBe("");
    } finally {
      await close(scenario);
    }
  });

  test("reads Race for a confirmed race in the list, the match line and the Calendar card", async ({
    playwright,
  }) => {
    let raceDateKey = 0;
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTraining({ goal: "event" });
      await backend.calendarIdle();
      const race = await eventWorkout(backend, seed.planId);
      raceDateKey = race.dateKey;
      await backend.seedCalendarRide({
        key: rideKey(7),
        dateKey: race.dateKey,
        name: "Synthetic race ride",
        movingS: RACE_S,
        distanceM: 142_000,
        averageWatts: 205,
        match: { planId: race.planId, planWorkoutId: race.id, decision: "confirmed" },
      });
      backend.setCivilDate(isoDay(race.dateKey));
      return isoDay(race.dateKey);
    });
    try {
      await openActivityReview(scenario);
      await expect(raceRow(scenario)).toContainText("Synthetic race ride");
      await expect(raceRow(scenario), "the confirmed race reads Done differently").toContainText(
        /Race$/u,
      );
      await expect(raceRow(scenario)).not.toContainText("Done differently");
      const weekday = writtenDay(raceDateKey, { weekday: "long" });
      await expect(
        scenario.page.getByText(`Matched to ${weekday}’s Event · confirmed by you`),
        "the match line does not name the Event",
      ).toBeVisible();
      await themes(scenario, "race-confirmed-activity-review");

      await openCalendar(scenario);
      const day = cell(scenario, raceDateKey);
      await expect(day, "the race-day card reads Done differently").toContainText("Race · 4h 52m");
      await expect(day).not.toContainText("Done differently");
      await expect(day.locator('[data-outcome="race"]')).toBeVisible();
      await themes(scenario, "race-confirmed-calendar");
    } finally {
      await close(scenario);
    }
  });

  test("reads Moved to the ride's day on the race-day card for a race ridden the day before, and Race in Activity review", async ({
    playwright,
  }) => {
    let raceDateKey = 0;
    let rideDateKey = 0;
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTraining({ goal: "event" });
      await backend.calendarIdle();
      const race = await eventWorkout(backend, seed.planId);
      raceDateKey = race.dateKey;
      rideDateKey = dayBefore(race.dateKey);
      await backend.seedCalendarRide({
        key: rideKey(7),
        dateKey: rideDateKey,
        name: "Synthetic race ride",
        movingS: RACE_S,
        distanceM: 142_000,
        averageWatts: 205,
        match: { planId: race.planId, planWorkoutId: race.id, decision: "confirmed" },
      });
      backend.setCivilDate(isoDay(race.dateKey));
      return isoDay(race.dateKey);
    });
    try {
      await openActivityReview(scenario);
      await expect(
        raceRow(scenario),
        "the race ridden a day early does not read Race",
      ).toContainText(/Race$/u);
      const weekday = writtenDay(raceDateKey, { weekday: "long" });
      await expect(
        scenario.page.getByText(`Matched to ${weekday}’s Event · confirmed by you`),
        "the match line does not name the Event",
      ).toBeVisible();
      await themes(scenario, "race-moved-activity-review");

      await openCalendar(scenario);
      const day = cell(scenario, raceDateKey);
      await expect(
        day,
        "the race-day card does not say which day the race was ridden",
      ).toContainText(`Moved to ${shortDay(rideDateKey)}`);
      await expect(day).toContainText("Race · your Plan’s goal");
      await expect(day).not.toContainText("Race · 4h 52m");
      await themes(scenario, "race-moved-calendar");
    } finally {
      await close(scenario);
    }
  });

  test("names a Base Plan's race in Plan details, and ends its Season strip on the Plan's last day", async ({
    playwright,
  }) => {
    let lastDateKey = 0;
    const scenario = await launch(playwright, async (backend) => {
      await backend.seedActiveTraining({
        goal: "event",
        event: { name: "Synthetic summer tour", date: isoDay(BASE_PLAN_RACE) },
      });
      await backend.calendarIdle();
      const active = (await backend.library()).active;
      if (active === null) throw new TypeError("Training Plan is not active");
      lastDateKey = Number(active.end.replaceAll("-", ""));
      return "1998-01-05";
    });
    try {
      expect(lastDateKey, "the Plan is not a Base Plan that ends before its race").toBeLessThan(
        BASE_PLAN_RACE,
      );
      await openCalendar(scenario);
      const strip = scenario.page.locator("[data-season-strip]");
      await expect(strip, "a Base Plan's strip has no finish label").toContainText(
        `Ends ${writtenDay(lastDateKey, { day: "numeric", month: "short" })}`,
      );
      await expect(strip).not.toContainText("Race ");
      await themes(scenario, "base-plan-calendar");

      await scenario.page.getByRole("button", { name: "Plan details" }).click();
      const sheet = scenario.page.getByRole("complementary", { name: "Plan details" });
      await expect(sheet, "a Base Plan's details lose the race date").toContainText(
        `Race${shortDay(BASE_PLAN_RACE)}`,
      );
      await expect(sheet).not.toContainText("Ends");
      await themes(scenario, "base-plan-details", sheet);
    } finally {
      await close(scenario);
    }
  });

  test("ends a fitness Plan's Season strip and Plan details on its last day, and names a Supporting Event's card", async ({
    playwright,
  }) => {
    let eventDateKey = 0;
    let lastDateKey = 0;
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTrainingWithManualEvent({
        name: "Synthetic criterium",
        date: "1998-01-10",
        role: "Important",
      });
      await backend.calendarIdle();
      const event = await eventWorkout(backend, seed.planId);
      eventDateKey = event.dateKey;
      const active = (await backend.library()).active;
      if (active === null) throw new TypeError("Training Plan is not active");
      lastDateKey = Number(active.end.replaceAll("-", ""));
      return "1998-01-05";
    });
    try {
      await openCalendar(scenario);
      const strip = scenario.page.locator("[data-season-strip]");
      const ends = writtenDay(lastDateKey, { day: "numeric", month: "short" });
      await expect(strip, "a fitness Plan's strip reads Race at its last day").toContainText(
        `Ends ${ends}`,
      );
      await expect(strip).not.toContainText("Race ");
      const day = cell(scenario, eventDateKey);
      await expect(day).toContainText("Synthetic criterium");
      await expect(day, "the Supporting Event's card shows its length").toContainText(
        "Race · Important",
      );
      await themes(scenario, "fitness-plan-calendar");

      await scenario.page.getByRole("button", { name: "Plan details" }).click();
      const sheet = scenario.page.getByRole("complementary", { name: "Plan details" });
      await expect(sheet).toContainText(
        `Ends${writtenDay(lastDateKey, { weekday: "short", day: "numeric", month: "short" }).replace(",", "")}`,
      );
      await expect(sheet).not.toContainText("Race");
      await themes(scenario, "fitness-plan-details", sheet);
    } finally {
      await close(scenario);
    }
  });
});
