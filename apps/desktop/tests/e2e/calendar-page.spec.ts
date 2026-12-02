import { expect, test, type Locator } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import {
  cell,
  close,
  isoDay,
  launch,
  minutesOf,
  openCalendar,
  rideKey,
  snap,
  type Scenario,
} from "../helpers/calendar-app.js";

function rideTile(scenario: Scenario, dateKey: number, key: string): Locator {
  return cell(scenario, dateKey).locator(`[data-activity-id="${key}"]`);
}

async function expectReviewOf(scenario: Scenario, key: string, name: string): Promise<void> {
  const page = scenario.page;
  await expect(
    page.locator('[data-activity-review-state="ready"]'),
    "choosing a ride on the Calendar does not open Activity review",
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Activity review", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("navigation", { name: "Activities" }).locator(`[data-ride-id="${key}"]`),
    "Activity review does not select the ride chosen on the Calendar",
  ).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
}

async function tabTo(scenario: Scenario, key: string): Promise<void> {
  const page = scenario.page;
  for (let presses = 0; presses < 80; presses += 1) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(
      () => document.activeElement?.getAttribute("data-activity-id") ?? null,
    );
    if (focused === key) return;
  }
  throw new TypeError("Tab never reaches the ride on the Calendar");
}

async function runningPlan(backend: PlanCreationBackend) {
  const seed = await backend.seedActiveTraining();
  if (seed.planId === null) throw new TypeError("Training Plan was not activated");
  await backend.calendarIdle();
  const workouts = (await backend.physicalWorkouts(seed.planId))
    .flatMap((workout) =>
      workout.dateKey === null ? [] : [{ ...workout, dateKey: workout.dateKey }],
    )
    .sort((left, right) => left.dateKey - right.dateKey);
  const first = workouts[0];
  if (first === undefined) throw new TypeError("Training Plan has no workouts");
  const today = addCivilDays(first.dateKey, 9);
  const pastDays = workouts.filter((workout) => workout.dateKey < today);
  const [asPlanned, differently, asked, missed] = pastDays;
  if (missed === undefined) throw new TypeError("Training Plan has too few past workouts");
  backend.setCivilDate(isoDay(today));
  const rides = [
    { workout: asPlanned, decision: "confirmed" as const, ratio: 1.02 },
    { workout: differently, decision: "confirmed" as const, ratio: 0.7 },
    { workout: asked, decision: "suggested" as const, ratio: 0.9 },
  ];
  for (const [index, ride] of rides.entries()) {
    const workout = ride.workout;
    if (workout === undefined) continue;
    const seconds = Math.round(minutesOf(workout.structureJson) * 60 * ride.ratio);
    await backend.seedCalendarRide({
      key: rideKey(index + 1),
      dateKey: workout.dateKey,
      name: "Road ride",
      movingS: seconds,
      distanceM: seconds * 8,
      match: { planId: seed.planId, planWorkoutId: workout.id, decision: ride.decision },
    });
  }
  const restDay = [0, 1, 2, 3, 4, 5, 6]
    .map((offset) => addCivilDays(first.dateKey, offset))
    .find((dateKey) => workouts.every((workout) => workout.dateKey !== dateKey));
  if (restDay !== undefined) {
    await backend.seedCalendarRide({
      key: rideKey(9),
      dateKey: restDay,
      name: "Café ride",
      movingS: 3_300,
      distanceM: 24_000,
    });
  }
  await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
  await backend.calendarRun();
  return { today, asPlanned, differently, asked, missed, restDay };
}

test.describe("Calendar page", () => {
  test("shows a running Plan by Training Week with each workout's outcome", async ({
    playwright,
  }) => {
    let plan: Awaited<ReturnType<typeof runningPlan>> | undefined;
    const scenario = await launch(playwright, async (backend) => {
      plan = await runningPlan(backend);
      return isoDay(plan.today);
    });
    try {
      if (plan === undefined) throw new TypeError("Plan seed did not run");
      await openCalendar(scenario);
      const page = scenario.page;
      await expect(page.getByText(/Training Week 2 of \d+$/u)).toBeVisible();
      await expect(page.locator("[data-season-strip]")).toBeVisible();
      const { asPlanned, differently, asked, missed, restDay, today } = plan;
      if (asPlanned === undefined || differently === undefined || asked === undefined)
        throw new TypeError("Plan seed is incomplete");
      if (missed === undefined) throw new TypeError("Plan seed is incomplete");
      await expect(cell(scenario, asPlanned.dateKey)).toContainText("Done as planned");
      await expect(cell(scenario, differently.dateKey)).toContainText("Done differently");
      await expect(cell(scenario, asked.dateKey)).toContainText("Is this it?");
      await expect(cell(scenario, missed.dateKey)).toContainText("Missed");
      await expect(cell(scenario, today)).toContainText("Today");
      if (restDay !== undefined) {
        await expect(cell(scenario, restDay)).toContainText("Café ride");
        await expect(cell(scenario, restDay)).toContainText("Extra");
      }
      const firstDay = await page.evaluate(
        () =>
          (window as unknown as { enduragentAuth: { platform: { firstDayOfWeek: number } } })
            .enduragentAuth.platform.firstDayOfWeek,
      );
      if (firstDay === 1) {
        await expect(page.getByRole("rowheader").filter({ hasText: "Week 1" })).toContainText(
          "ride to confirm",
        );
        await expect(page.getByRole("rowheader").filter({ hasText: "Week 3" })).toContainText(
          "On intervals.icu",
        );
        const fourth = page.getByRole("rowheader").filter({ hasText: "Week 4" });
        await expect(fourth).toContainText("Plan only");
        await expect(fourth).toContainText("Goes out");
      } else {
        await expect(page.getByRole("rowheader").filter({ hasText: "Week 1 → 2" })).toContainText(
          "Week 2 starts",
        );
      }
      await snap(scenario, "calendar-running-light");
      await page.getByRole("button", { name: "Next week" }).click();
      await expect(cell(scenario, addCivilDays(today, 21))).toBeVisible();
      await page.getByRole("button", { name: "Today", exact: true }).click();
      await expect(cell(scenario, today)).toContainText("Today");
    } finally {
      await close(scenario);
    }
  });

  test("shows the athlete's Activities by date when there is no Plan", async ({ playwright }) => {
    const today = 19980114;
    const scenario = await launch(playwright, async (backend) => {
      backend.setCivilDate(isoDay(today));
      await backend.seedCalendarRide({
        key: rideKey(1),
        dateKey: addCivilDays(today, -2),
        name: "Road ride",
        movingS: 3_900,
        distanceM: 32_000,
      });
      await backend.seedCalendarRide({
        key: rideKey(2),
        dateKey: today,
        name: "Indoor ride",
        movingS: 2_700,
        distanceM: 0,
      });
      return isoDay(today);
    });
    try {
      await openCalendar(scenario);
      const page = scenario.page;
      await expect(page.getByText("No Plan · your Activities from intervals.icu")).toBeVisible();
      await expect(page.getByRole("heading", { name: "No Plan yet" })).toBeVisible();
      await expect(cell(scenario, addCivilDays(today, -2))).toContainText("1h 5m · 32 km");
      await expect(cell(scenario, today)).toContainText("Indoor ride");
      await expect(page.getByRole("columnheader", { name: "Week", exact: true })).toBeVisible();
      await snap(scenario, "calendar-no-plan-light");
    } finally {
      await close(scenario);
    }
  });

  test("opens a ride's Activity review from the Calendar when there is no Plan, by click and by keyboard", async ({
    playwright,
  }) => {
    const today = 19980114;
    const road = addCivilDays(today, -2);
    const gravel = addCivilDays(today, -4);
    const scenario = await launch(playwright, async (backend) => {
      backend.setCivilDate(isoDay(today));
      await backend.seedCalendarRide({
        key: rideKey(3),
        dateKey: gravel,
        name: "Gravel ride",
        movingS: 5_400,
        distanceM: 41_000,
      });
      await backend.seedCalendarRide({
        key: rideKey(1),
        dateKey: road,
        name: "Road ride",
        movingS: 3_900,
        distanceM: 32_000,
      });
      await backend.seedCalendarRide({
        key: rideKey(2),
        dateKey: today,
        name: "Indoor ride",
        movingS: 2_700,
        distanceM: 0,
      });
      return isoDay(today);
    });
    try {
      await openCalendar(scenario);
      const page = scenario.page;
      await expect(page.getByRole("heading", { name: "No Plan yet" })).toBeVisible();
      const roadTile = rideTile(scenario, road, rideKey(1));
      await expect(roadTile).toContainText("Road ride");
      await snap(scenario, "calendar-ride-no-plan");
      await roadTile.click();
      await expectReviewOf(scenario, rideKey(1), "Road ride");
      await snap(scenario, "calendar-ride-opened-review");

      await openCalendar(scenario);
      const gravelTile = rideTile(scenario, gravel, rideKey(3));
      await expect(gravelTile).toHaveRole("button");
      await expect(gravelTile).toHaveAccessibleName(/^Open Gravel ride on .+ in Activity review$/u);
      await tabTo(scenario, rideKey(3));
      await expect(gravelTile).toBeFocused();
      await snap(scenario, "calendar-ride-focused", cell(scenario, gravel));
      await page.keyboard.press("Enter");
      await expectReviewOf(scenario, rideKey(3), "Gravel ride");
    } finally {
      await close(scenario);
    }
  });

  test("opens an extra ride's Activity review from a running Plan's Calendar", async ({
    playwright,
  }) => {
    let plan: Awaited<ReturnType<typeof runningPlan>> | undefined;
    const scenario = await launch(playwright, async (backend) => {
      plan = await runningPlan(backend);
      return isoDay(plan.today);
    });
    try {
      if (plan?.restDay === undefined) throw new TypeError("Plan seed has no rest day");
      await openCalendar(scenario);
      const tile = rideTile(scenario, plan.restDay, rideKey(9));
      await expect(tile).toContainText("Café ride");
      await expect(tile).toContainText("Extra");
      await snap(scenario, "calendar-ride-extra");
      await tile.click();
      await expectReviewOf(scenario, rideKey(9), "Café ride");
      await expect(
        scenario.page
          .getByRole("navigation", { name: "Activities" })
          .locator("[data-ride-id]")
          .first(),
        "the extra ride is the newest ride, so the default selection would hide a miss",
      ).not.toHaveAttribute("data-ride-id", rideKey(9));
      await snap(scenario, "calendar-ride-extra-opened-review");
    } finally {
      await close(scenario);
    }
  });

  test("keeps the calendar readable in the dark theme", async ({ playwright }) => {
    let today = 0;
    const scenario = await launch(
      playwright,
      async (backend) => {
        const plan = await runningPlan(backend);
        today = plan.today;
        return isoDay(plan.today);
      },
      "dark",
    );
    try {
      await openCalendar(scenario);
      await expect(cell(scenario, today)).toContainText("Today");
      await snap(scenario, "calendar-running-dark");
    } finally {
      await close(scenario);
    }
  });
});
