import { expect, test } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import {
  cell,
  close,
  isoDay,
  launch,
  minutesOf,
  openCalendar,
  rideKey,
  snap,
} from "../helpers/calendar-app.js";

function kindOf(structureJson: string): string | null {
  const structure: unknown = JSON.parse(structureJson);
  return structure !== null &&
    typeof structure === "object" &&
    "kind" in structure &&
    typeof structure.kind === "string"
    ? structure.kind
    : null;
}

async function datedWorkouts(backend: PlanCreationBackend, planId: string) {
  return (await backend.physicalWorkouts(planId))
    .flatMap((workout) =>
      workout.dateKey === null ? [] : [{ ...workout, dateKey: workout.dateKey }],
    )
    .sort((left, right) => left.dateKey - right.dateKey);
}

function writtenDay(dateKey: number, parts: Intl.DateTimeFormatOptions): string {
  return new Date(`${isoDay(dateKey)}T12:00:00Z`).toLocaleDateString("en-GB", {
    ...parts,
    timeZone: "UTC",
  });
}

async function openActivityReview(page: Awaited<ReturnType<typeof launch>>["page"]) {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

test.describe("Activity review after a Plan ends", () => {
  test("keeps a race on the Plan's last day in its Plan the next morning, with Confirm and no Show in calendar", async ({
    playwright,
  }) => {
    let raceDateKey = 0;
    let earlierDateKey = 0;
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTraining({ goal: "event" });
      if (seed.planId === null) throw new TypeError("Training Plan was not activated");
      await backend.calendarIdle();
      const workouts = await datedWorkouts(backend, seed.planId);
      const race = workouts.find((workout) => kindOf(workout.structureJson) === "event");
      const earlier = workouts.find((workout) => kindOf(workout.structureJson) === "endurance");
      if (race === undefined || earlier === undefined)
        throw new TypeError("Training Plan has no race or no endurance ride");
      raceDateKey = race.dateKey;
      earlierDateKey = earlier.dateKey;
      await backend.seedCalendarRide({
        key: rideKey(3),
        dateKey: race.dateKey,
        name: "Synthetic race ride",
        movingS: 17_520,
        distanceM: 142_000,
        averageWatts: 211,
      });
      const seconds = Math.round(minutesOf(earlier.structureJson) * 60);
      await backend.seedCalendarRide({
        key: rideKey(4),
        dateKey: earlier.dateKey,
        name: "Synthetic endurance ride",
        movingS: seconds,
        distanceM: seconds * 7,
        averageWatts: 180,
        match: { planId: seed.planId, planWorkoutId: earlier.id, decision: "confirmed" },
      });
      const today = addCivilDays(race.dateKey, 1);
      backend.setCivilDate(isoDay(today));
      const library = await backend.library();
      expect(library.active, "the Plan is still active the day after its last day").toBeNull();
      expect(library.closed.map((plan) => [plan.planId, plan.end])).toEqual([
        [seed.planId, isoDay(race.dateKey)],
      ]);
      await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
      return isoDay(today);
    });
    try {
      const page = scenario.page;
      await openActivityReview(page);
      const list = page.getByRole("navigation", { name: "Activities" });
      const ended = writtenDay(raceDateKey, { day: "numeric", month: "short" });
      await expect(
        list.getByRole("heading", {
          name: `Activities · Local cycling event, ended ${ended} · Training Week 1`,
        }),
        "the closed Plan's group does not name the Plan and its end",
      ).toBeVisible();
      const raceRow = list.locator(`[data-ride-id="${rideKey(3)}"]`);
      await expect(raceRow).toContainText("Synthetic race ride");
      await expect(raceRow, "the closed Plan's ride lost its match").toContainText(
        "Is this Local cycling event? Confirm",
      );
      await expect(page.getByText(/· no Plan$/u)).toBeHidden();
      const card = page.getByRole("region", { name: "Plan Workout match" });
      await expect(card).toContainText("Local cycling event?");
      await expect(card.getByRole("button", { name: "Yes, it is" })).toBeEnabled();
      await expect(card.getByRole("button", { name: "No, it was something else" })).toBeEnabled();
      await expect(page.getByRole("button", { name: "Show in calendar" })).toBeHidden();
      await snap(scenario, "closed-plan-activity-review-light");
      await card.getByRole("button", { name: "Yes, it is" }).click();
      await expect(card).toBeHidden({ timeout: 15_000 });
      const raceDay = writtenDay(raceDateKey, { weekday: "long" });
      await expect(
        page.getByText(`Matched to ${raceDay}’s Plan Workout · confirmed by you`),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Show in calendar" })).toBeHidden();
      await snap(scenario, "closed-plan-race-confirmed-light");
      await page.getByRole("button", { name: "Change" }).click();
      await expect(card, "the confirmed match does not name the event").toContainText(
        "Local cycling event",
      );
      const earlierRow = list.locator(`[data-ride-id="${rideKey(4)}"]`);
      await expect(earlierRow).toContainText("Done as planned");
      await earlierRow.click();
      await expect(page.locator(`[data-ride-detail="${rideKey(4)}"]`)).toContainText(
        "Plan Workout · confirmed by you",
      );
      await expect(page.getByRole("button", { name: "Show in calendar" })).toBeHidden();
      await snap(scenario, "closed-plan-ride-light");
      expect(earlierDateKey).toBeLessThan(raceDateKey);
    } finally {
      await close(scenario);
    }
  });

  test("suggests a Supporting Event for that day's long ride, and the Calendar asks instead of Missed", async ({
    playwright,
  }) => {
    let eventDateKey = 0;
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTrainingWithManualEvent({
        name: "Synthetic criterium",
        date: "1998-01-10",
        role: "Important",
      });
      await backend.calendarIdle();
      const event = (await datedWorkouts(backend, seed.planId)).find(
        (workout) => kindOf(workout.structureJson) === "event",
      );
      if (event === undefined) throw new TypeError("Training Plan has no Supporting Event");
      eventDateKey = event.dateKey;
      await backend.seedCalendarRide({
        key: rideKey(5),
        dateKey: event.dateKey,
        name: "Synthetic criterium day",
        movingS: 11_100,
        distanceM: 96_000,
        averageWatts: 205,
      });
      const today = addCivilDays(event.dateKey, 2);
      backend.setCivilDate(isoDay(today));
      await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
      return isoDay(today);
    });
    try {
      const page = scenario.page;
      await openCalendar(scenario);
      await expect(
        cell(scenario, eventDateKey),
        "the Calendar, opened first, shows the event as missed",
      ).toContainText("Is this it?");
      await expect(cell(scenario, eventDateKey)).not.toContainText("Missed");
      await snap(scenario, "race-day-calendar-first-light");
      await openActivityReview(page);
      const row = page
        .getByRole("navigation", { name: "Activities" })
        .locator(`[data-ride-id="${rideKey(5)}"]`);
      await expect(row).toContainText("Synthetic criterium day");
      await expect(row, "the event day's long ride is not suggested").toContainText(
        "Is this Synthetic criterium? Confirm",
      );
      const card = page.getByRole("region", { name: "Plan Workout match" });
      await expect(card).toContainText("Synthetic criterium?");
      await expect(card.getByRole("button", { name: "Yes, it is" })).toBeEnabled();
      await snap(scenario, "race-day-suggestion-light");
      await page.getByRole("button", { name: "Show in calendar" }).click();
      await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
      await expect(cell(scenario, eventDateKey)).toContainText("Is this it?");
      await expect(cell(scenario, eventDateKey)).not.toContainText("Missed");
      await snap(scenario, "race-day-calendar-light");
    } finally {
      await close(scenario);
    }
  });
});
