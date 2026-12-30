import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  addCivilDays,
  createPlanWorkoutMatchRepository,
  weekdayForDateKey,
} from "@enduragent/kernel/planning";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import {
  ACTIVE_PLAN_ID,
  activatePlan,
  plannedWorkoutId,
} from "../../../../packages/coach/tests/helpers/active-plan.js";
import { storeRideDaysLikeDesktop0170 } from "../../../../packages/coach/tests/helpers/old-ride-days.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";
import {
  INTERVALS_ICU_MAKER,
  intervalsActivity,
  landRideSyncedFromIntervals,
  rideFit,
  type FixtureRide,
  type Stretch,
} from "../helpers/ride-laps-fixture.js";
import {
  signInToIntervals,
  syncNow,
  WorkoutCalendarFake,
} from "../helpers/workout-calendar-fake.js";

const DAY_MS = 86_400_000;
const ARIZONA = { zone: "America/Phoenix", offset: "-07:00", offsetMs: -7 * 3_600_000 };

function dayBeforeToday(days: number): string {
  return new Date(Date.now() + ARIZONA.offsetMs - days * DAY_MS).toISOString().slice(0, 10);
}

function keyOf(day: string): number {
  return Number(day.replaceAll("-", ""));
}

function eveningRide(id: string, days: number, name: string): FixtureRide & { dateKey: number } {
  const day = dayBeforeToday(days);
  const start = new Date(`${day}T18:30:00${ARIZONA.offset}`).toISOString();
  return {
    id,
    start: start.replace(".000Z", "Z"),
    localStart: `${day}T18:30:00`,
    name,
    dateKey: keyOf(day),
  };
}

const UNPLANNED = eveningRide("i1998611", 8, "Synthetic unplanned ride");
const CONFIRMED = eveningRide("i1998612", 5, "Synthetic confirmed ride");
const SUGGESTED = eveningRide("i1998613", 2, "Synthetic suggested ride");
const RIDES = [UNPLANNED, CONFIRMED, SUGGESTED];
const PLANNED = {
  dayAfterConfirmed: { id: plannedWorkoutId(0), dateKey: addCivilDays(CONFIRMED.dateKey, 1) },
  dayOfSuggested: { id: plannedWorkoutId(1), dateKey: SUGGESTED.dateKey },
  dayAfterSuggested: { id: plannedWorkoutId(2), dateKey: addCivilDays(SUGGESTED.dateKey, 1) },
};
const LAPS: readonly Stretch[] = [
  {
    seconds: 3_600,
    meters: 30_000,
    averagePowerW: 180,
    maxPowerW: 320,
    averageHeartRateBpm: 138,
    maxHeartRateBpm: 162,
  },
];

function planStart(): number {
  const twoWeeksAgo = addCivilDays(keyOf(dayBeforeToday(0)), -14);
  return addCivilDays(twoWeeksAgo, -((weekdayForDateKey(twoWeeksAgo) + 6) % 7));
}

async function matchOnWrongDay(
  store: ReturnType<typeof openSqliteStorage>,
  ride: FixtureRide & { dateKey: number },
  planWorkoutId: string,
  answer: "confirmed" | null,
): Promise<void> {
  const row = await store.get("SELECT session_key FROM source_record WHERE external_id = ?", [
    ride.id,
  ]);
  const matches = createPlanWorkoutMatchRepository(store);
  const stamp = { deviceId: "old-app", hlcPhysicalMs: 1, hlcCounter: 0 };
  const id = `${"0".repeat(24)}M${planWorkoutId.slice(-1)}`;
  await matches.observe({
    id,
    planId: ACTIVE_PLAN_ID,
    planWorkoutId,
    activityId: String(row?.session_key),
    providerActivityId: ride.id,
    providerEventId: null,
    source: "heuristic",
    decision: "suggested",
    activityDateKey: addCivilDays(ride.dateKey, 1),
    activitySport: "cycling",
    activityDurationS: 3_600,
    observedAtMs: 1,
    decidedAtMs: null,
    ...stamp,
  });
  if (answer !== null) await matches.decide({ id, decision: answer, decidedAtMs: 2, ...stamp });
}

async function leaveTheStoreOfAnOlderApp(home: string): Promise<void> {
  for (const ride of RIDES) {
    await landRideSyncedFromIntervals(
      home,
      intervalsActivity(ride, LAPS),
      rideFit(ride, INTERVALS_ICU_MAKER, LAPS, { localTime: false }),
    );
  }
  const store = openSqliteStorage(join(home, "store", "store.db"));
  try {
    const moved = await storeRideDaysLikeDesktop0170(store);
    expect(moved, "every ride is stored on the next day").toHaveLength(RIDES.length);
    await activatePlan(store, planStart(), Object.values(PLANNED));
    await matchOnWrongDay(store, CONFIRMED, PLANNED.dayAfterConfirmed.id, "confirmed");
    await matchOnWrongDay(store, SUGGESTED, PLANNED.dayAfterSuggested.id, null);
  } finally {
    await store.close();
  }
}

let calendar: WorkoutCalendarFake;

const test = realCoachAppTest({
  timezone: ARIZONA.zone,
  reply: () => "Noted.",
  prepareHome: async (home) => {
    calendar = new WorkoutCalendarFake();
    await calendar.prepare(home);
    calendar.serveActivities(() => RIDES.map((ride) => intervalsActivity(ride, LAPS)));
    for (const ride of RIDES) {
      calendar.serve(new RegExp(`^/api/v1/activity/${ride.id}$`, "u"), () =>
        intervalsActivity(ride, LAPS),
      );
      calendar.serve(new RegExp(`^/api/v1/activity/${ride.id}/fit-file$`, "u"), () =>
        rideFit(ride, INTERVALS_ICU_MAKER, LAPS, { localTime: false }),
      );
    }
    await leaveTheStoreOfAnOlderApp(home);
  },
  launch: () => calendar.launch(),
});

test.afterEach(() => calendar.stop());

function cell(page: Page, dateKey: number): Locator {
  return page.locator(`[role="cell"][data-date-key="${dateKey}"]`);
}

function planned(page: Page, workout: { readonly id: string; readonly dateKey: number }): Locator {
  return cell(page, workout.dateKey).locator(`[data-workout-id="${workout.id}"]`);
}

test("rides that an older app stored on the next day are back on their day after a sync, with their planned workouts", async ({
  app,
}, testInfo) => {
  test.setTimeout(180_000);
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  await syncNow(app.page, calendar);

  await app.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Calendar", exact: true })
    .click();
  await expect(app.page.locator('[data-calendar-state="ready"]')).toBeVisible();
  await expect(planned(app.page, PLANNED.dayAfterSuggested)).toBeVisible();
  await app.page.screenshot({ path: testInfo.outputPath("calendar-after-sync.png") });

  const unplanned = app.page.locator("[data-activity-id]").filter({ hasText: UNPLANNED.name });
  await expect(cell(app.page, UNPLANNED.dateKey).locator(unplanned)).toBeVisible();
  await expect(unplanned, "the ride is on no other day").toHaveCount(1);
  await expect(
    planned(app.page, PLANNED.dayAfterConfirmed),
    "the workout the athlete confirmed keeps its ride",
  ).toHaveAttribute("data-outcome", "moved");
  await expect(planned(app.page, PLANNED.dayAfterConfirmed)).toContainText(
    new RegExp(`Moved to \\w+ ${CONFIRMED.dateKey % 100}\\b`, "u"),
  );
  await expect(planned(app.page, PLANNED.dayOfSuggested)).toHaveAttribute(
    "data-outcome",
    "is-this-it",
  );
  await expect(
    planned(app.page, PLANNED.dayAfterSuggested),
    "the workout of the next day is not suggested any more",
  ).toHaveAttribute("data-outcome", "missed");
});
