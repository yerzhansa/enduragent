import { expect, type Locator, type Page } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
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
const DAY = new Date(Date.now() + ARIZONA.offsetMs - 2 * DAY_MS).toISOString().slice(0, 10);
const DAY_KEY = Number(DAY.replaceAll("-", ""));
const RIDE: FixtureRide = {
  id: "i1998052",
  start: new Date(`${DAY}T18:30:00${ARIZONA.offset}`).toISOString().replace(".000Z", "Z"),
  localStart: `${DAY}T18:30:00`,
  name: "Synthetic evening ride",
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
const FILE = `/api/v1/activity/${RIDE.id}/fit-file`;

let calendar: WorkoutCalendarFake;

const test = realCoachAppTest({
  timezone: ARIZONA.zone,
  reply: () => "Noted.",
  prepareHome: async (home) => {
    const activity = intervalsActivity(RIDE, LAPS);
    calendar = new WorkoutCalendarFake();
    await calendar.prepare(home);
    calendar.serveActivities(() => [activity]);
    calendar.serve(new RegExp(`^/api/v1/activity/${RIDE.id}$`, "u"), () => activity);
    calendar.serve(new RegExp(`^${FILE}$`, "u"), () =>
      rideFit(RIDE, INTERVALS_ICU_MAKER, LAPS, { localTime: false }),
    );
    await landRideSyncedFromIntervals(home, activity, null);
  },
  launch: () => calendar.launch(),
});

test.afterEach(() => calendar.stop());

async function openCalendar(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Calendar", exact: true })
    .click();
  await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
}

function rideOn(page: Page, dateKey: number): Locator {
  return page
    .locator(`[role="cell"][data-date-key="${dateKey}"] [data-activity-id]`)
    .filter({ hasText: RIDE.name });
}

test("an evening ride stays on its day in the Calendar after its FIT file without a local time lands", async ({
  app,
}, testInfo) => {
  test.setTimeout(180_000);
  expect(RIDE.start.slice(0, 10), "the ride starts on the next day in UTC").not.toBe(DAY);
  await app.onboard();
  await openCalendar(app.page);
  await expect(rideOn(app.page, DAY_KEY), "the ride is on its day before the sync").toBeVisible();

  await signInToIntervals(app.page, calendar);
  await syncNow(app.page, calendar);
  expect(calendar.delivered, "the sync downloaded the ride's file").toContain(FILE);

  await openCalendar(app.page);
  await app.page.screenshot({ path: testInfo.outputPath("calendar-after-sync.png") });
  await expect(rideOn(app.page, DAY_KEY), "the ride is still on its day").toBeVisible();
  await expect(rideOn(app.page, addCivilDays(DAY_KEY, 1)), "the day in UTC").toHaveCount(0);
});
