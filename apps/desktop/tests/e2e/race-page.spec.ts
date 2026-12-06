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
const SUPPORTING_S = 4_200;
const HOURLY_WATTS = [219, 216, 210, 196, 184];
const SAMPLE_S = 10;
const WIDTHS: readonly number[] = [1180, 760];

function nameOf(structureJson: string): string | null {
  const structure: unknown = JSON.parse(structureJson);
  return structure !== null &&
    typeof structure === "object" &&
    "name" in structure &&
    typeof structure.name === "string"
    ? structure.name
    : null;
}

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
  const workouts = await backend.physicalWorkouts(planId);
  const event = workouts.find(
    (workout) => kindOf(workout.structureJson) === "event" && workout.dateKey !== null,
  );
  const name = event === undefined ? null : nameOf(event.structureJson);
  if (event?.dateKey == null || name === null) throw new TypeError("Training Plan has no event");
  const dateKey = event.dateKey;
  return {
    id: event.id,
    planId,
    dateKey,
    name,
    workoutsLeft: workouts.some(
      (workout) =>
        workout.id !== event.id && workout.dateKey !== null && workout.dateKey >= dateKey,
    ),
  };
}

function streams(seconds: number, watts: (offsetS: number) => number) {
  const time = Array.from(
    { length: Math.floor(seconds / SAMPLE_S) },
    (_, index) => index * SAMPLE_S,
  );
  return { time, watts: time.map(watts) };
}

function writtenDay(dateKey: number, parts: Intl.DateTimeFormatOptions): string {
  return new Date(`${isoDay(dateKey)}T12:00:00Z`).toLocaleDateString("en-GB", {
    ...parts,
    timeZone: "UTC",
  });
}

async function openActivityReview(scenario: Scenario) {
  await scenario.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(scenario.page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

async function shots(scenario: Scenario, name: string, part?: Locator) {
  const html = scenario.page.locator("html");
  for (const theme of ["light", "dark"] as const) {
    await scenario.page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await expect(html).toHaveAttribute("data-theme", theme);
    for (const width of WIDTHS) {
      await scenario.fixture.setViewport(width, 860);
      await snap(scenario, `${name}-${theme}-${width}`, part);
    }
  }
  await scenario.page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await scenario.fixture.setViewport(1280, 860);
}

function detailOf(scenario: Scenario, key: string) {
  return scenario.page.locator(`[data-ride-detail="${key}"]`);
}

test.describe("The race page", () => {
  test("shows the goal race's page: its role, power each hour, the note line, and Next, whose button starts a Chat draft", async ({
    playwright,
  }) => {
    let race: Awaited<ReturnType<typeof eventWorkout>> | undefined;
    const scenario = await launch(
      playwright,
      async (backend) => {
        const seed = await backend.seedActiveTraining({ goal: "event" });
        await backend.calendarIdle();
        race = await eventWorkout(backend, seed.planId);
        await backend.seedCalendarRide({
          key: rideKey(7),
          dateKey: race.dateKey,
          name: "Synthetic race ride",
          movingS: RACE_S,
          distanceM: 142_000,
          averageWatts: 205,
          icu: {
            ftp: 288,
            streams: streams(RACE_S, (offsetS) => HOURLY_WATTS[Math.floor(offsetS / 3_600)] ?? 0),
          },
          match: { planId: race.planId, planWorkoutId: race.id, decision: "confirmed" },
        });
        backend.setCivilDate(isoDay(race.dateKey));
        return isoDay(race.dateKey);
      },
      "light",
      { keepsDraftText: true },
    );
    try {
      if (race === undefined) throw new TypeError("No race was seeded");
      expect(race.workoutsLeft, "the seeded Plan has a workout after its race").toBe(false);
      const page = scenario.page;
      const composer = page.locator("textarea#message");
      await expect(composer).toBeVisible();
      await composer.fill("Keep my existing draft");
      await openActivityReview(scenario);
      const detail = detailOf(scenario, rideKey(7));
      await expect(detail).toBeVisible();
      await expect(
        detail.locator("header"),
        "the race page does not name the race's role",
      ).toContainText("Race · your Plan’s goal");
      const chart = detail.getByRole("figure", { name: "Power each hour, % of FTP", exact: true });
      await expect(chart, "the race page has no hourly chart").toBeVisible();
      await expect(chart.getByRole("img")).toHaveAccessibleName(
        "Power each hour, % of FTP: 0–1 h 76 percent, 1–2 h 75 percent, 2–3 h 73 percent, 3–4 h 68 percent, 4 h–end 64 percent",
      );
      await expect(chart.locator("[data-race-bar]")).toHaveCount(5);
      await expect(detail.getByRole("table", { name: "Planned against done" })).toHaveCount(0);
      await expect(detail.locator("[data-ride-ftp]")).toContainText("FTP 288 W");
      await expect(detail.locator("[data-ride-ftp]")).not.toContainText("Targets use");
      await expect(
        detail.getByText(
          "Place and official time aren’t in the ride file. Add them to your note if you want the coach to know.",
        ),
      ).toBeVisible();
      const next = detail.getByRole("region", { name: "Next", exact: true });
      await expect(next, "the goal race has no race Next").toContainText(
        "The Plan ended today. Ride easy until your legs feel fresh, then pick your next goal with the coach.",
      );
      await shots(scenario, "race-page-goal");
      await next.getByRole("button", { name: "Plan the next goal", exact: true }).click();
      await expect(composer).toHaveValue(
        `Keep my existing draft\n\nI finished ${race.name}. Help me pick my next goal.`,
      );
      await snap(scenario, "race-page-goal-draft-light");
    } finally {
      await close(scenario);
    }
  });

  test("shows a Supporting Event's role and its 20-minute bars, with the normal Next", async ({
    playwright,
  }) => {
    let eventDateKey = 0;
    let workoutsLeft = false;
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTrainingWithManualEvent({
        name: "Synthetic criterium",
        date: "1998-01-10",
        role: "Important",
      });
      await backend.calendarIdle();
      const event = await eventWorkout(backend, seed.planId);
      eventDateKey = event.dateKey;
      workoutsLeft = event.workoutsLeft;
      await backend.seedCalendarRide({
        key: rideKey(8),
        dateKey: event.dateKey,
        name: "Synthetic criterium ride",
        movingS: SUPPORTING_S,
        distanceM: 48_000,
        averageWatts: 236,
        icu: {
          ftp: 288,
          streams: streams(SUPPORTING_S, (offsetS) => (offsetS < 2_400 ? 236 : 222)),
        },
        match: { planId: event.planId, planWorkoutId: event.id, decision: "confirmed" },
      });
      backend.setCivilDate(isoDay(event.dateKey));
      return isoDay(event.dateKey);
    });
    try {
      await openActivityReview(scenario);
      const detail = detailOf(scenario, rideKey(8));
      await expect(
        detail.locator("header"),
        "a Supporting Event's page does not name its role",
      ).toContainText("Race · Important");
      const chart = detail.getByRole("figure", {
        name: "Power each 20 minutes, % of FTP",
        exact: true,
      });
      await expect(chart).toBeVisible();
      await expect(chart.getByRole("img")).toHaveAccessibleName(
        "Power each 20 minutes, % of FTP: 0–20 min 82 percent, 20–40 min 82 percent, 40 min–end 77 percent",
      );
      await expect(detail.getByText(/^Place and official time/u)).toBeVisible();
      expect(workoutsLeft).toBe(true);
      await expect(
        detail.locator("[data-ride-next]"),
        "a Supporting Event's page does not show the normal Next",
      ).toHaveAttribute("data-ride-next", "workout");
      await expect(detail.getByRole("button", { name: "Plan the next goal" })).toHaveCount(0);
      expect(eventDateKey).toBe(19980110);
      await shots(scenario, "race-page-supporting");
    } finally {
      await close(scenario);
    }
  });

  test("says Race day on the race's Workout sheet, not the placeholder length", async ({
    playwright,
  }) => {
    let race: Awaited<ReturnType<typeof eventWorkout>> | undefined;
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTraining({ goal: "event" });
      await backend.calendarIdle();
      race = await eventWorkout(backend, seed.planId);
      backend.setCivilDate(isoDay(race.dateKey));
      return isoDay(race.dateKey);
    });
    try {
      if (race === undefined) throw new TypeError("No race was seeded");
      await openCalendar(scenario);
      await cell(scenario, race.dateKey).locator(`[data-workout-id="${race.id}"]`).click();
      const sheet = scenario.page.getByRole("dialog", { name: race.name, exact: true });
      await expect(sheet, "the race's Workout sheet shows the placeholder length").toContainText(
        "Race day",
      );
      await expect(sheet).not.toContainText("1h 0m");
      await shots(scenario, "race-page-workout-sheet");
    } finally {
      await close(scenario);
    }
  });

  test("says Race day on the race-day match card, not the placeholder length", async ({
    playwright,
  }) => {
    let race: Awaited<ReturnType<typeof eventWorkout>> | undefined;
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTraining({ goal: "event" });
      await backend.calendarIdle();
      race = await eventWorkout(backend, seed.planId);
      await backend.seedCalendarRide({
        key: rideKey(9),
        dateKey: race.dateKey,
        name: "Synthetic race ride",
        movingS: RACE_S,
        distanceM: 142_000,
        averageWatts: 205,
      });
      backend.setCivilDate(isoDay(race.dateKey));
      return isoDay(race.dateKey);
    });
    try {
      if (race === undefined) throw new TypeError("No race was seeded");
      await openActivityReview(scenario);
      const card = scenario.page.getByRole("region", { name: "Planned workout match" });
      const weekday = writtenDay(race.dateKey, { weekday: "long" });
      await expect(card).toContainText(`Is this ${weekday}’s ${race.name}?`);
      const day = writtenDay(race.dateKey, { weekday: "short", day: "numeric" }).replace(",", "");
      await expect(card, "the race-day match card shows the placeholder length").toContainText(
        `Planned workout · ${day} · Event${race.name}Race day`,
        { ignoreCase: true },
      );
      await expect(card).not.toContainText("1h 0m");
      await shots(scenario, "race-page-match");
    } finally {
      await close(scenario);
    }
  });
});
