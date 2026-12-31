import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { openView, settingsSetup } from "../helpers/coach-setup.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";
import {
  INTERVALS_ICU_MAKER,
  intervalsActivity,
  rideFit,
  type FixtureRide,
  type Stretch,
} from "../helpers/ride-laps-fixture.js";
import {
  deferred,
  signInToIntervals,
  syncNow,
  WorkoutCalendarFake,
} from "../helpers/workout-calendar-fake.js";

const DAY_MS = 86_400_000;
const DAY = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
const RIDE: FixtureRide = {
  id: "i1998592",
  start: `${DAY}T08:30:00Z`,
  name: "Synthetic new ride",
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
const SOON_MS = 30_000;
const RECORDS_VIDEO = process.env.ENDURAGENT_E2E_VIDEO === "1";
const STEP_REST_MS = RECORDS_VIDEO ? 2_500 : 0;
const ACTIVITIES = /^\/api\/v1\/athlete\/[^/]+\/activities$/u;

let calendar: WorkoutCalendarFake;
let rides: readonly ReturnType<typeof intervalsActivity>[];
let listMayAnswer: Promise<void>;
let settingsFolder: string;

const test = realCoachAppTest({
  timezone: "UTC",
  reply: () => "OK",
  prepareHome: async (home) => {
    rides = [];
    listMayAnswer = Promise.resolve();
    settingsFolder = join(home, "config");
    calendar = new WorkoutCalendarFake();
    await calendar.prepare(home);
    calendar.serve(ACTIVITIES, async (url) => {
      await listMayAnswer;
      const oldest = (url.searchParams.get("oldest") ?? "").slice(0, 10);
      const newest = (url.searchParams.get("newest") ?? "9999").slice(0, 10);
      return DAY >= oldest && DAY <= newest ? rides : [];
    });
    calendar.serve(new RegExp(`^/api/v1/activity/${RIDE.id}$`, "u"), () => rides[0]);
    calendar.serve(new RegExp(`^/api/v1/activity/${RIDE.id}/fit-file$`, "u"), () =>
      rideFit(RIDE, INTERVALS_ICU_MAKER, LAPS),
    );
  },
  launch: () => calendar.launch(),
});

test.afterEach(async () => {
  await chmod(settingsFolder, 0o700);
  await calendar.stop();
});

const rest = (page: Page) => page.waitForTimeout(STEP_REST_MS);

const newRide = (page: Page) => page.locator("[data-activity-id]").filter({ hasText: RIDE.name });

test.skip(process.platform === "win32", "a read-only folder still takes new files on Windows");

test("a new ride still arrives by itself after a Disconnect that stopped its sync could not be saved", async ({
  app,
}, testInfo) => {
  test.setTimeout(RECORDS_VIDEO ? 300_000 : 180_000);
  const { page } = app;
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  await app.onboard();
  await signInToIntervals(page, calendar);
  await syncNow(page, calendar);
  await openView(page, "Calendar");
  await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
  await expect(newRide(page), "the ride is not there yet").toHaveCount(0);
  await rest(page);

  rides = [intervalsActivity(RIDE, LAPS)];
  const held = deferred();
  listMayAnswer = held.promise;
  const listsBefore = calendar.requestsFor(ACTIVITIES);
  await page.locator("button.sync-chip").click();
  await expect
    .poll(() => calendar.requestsFor(ACTIVITIES), "Sync now asks for the rides")
    .toBeGreaterThan(listsBefore);

  await chmod(settingsFolder, 0o500);
  await openView(page, "Settings");
  await rest(page);
  await settingsSetup(page)
    .locator('[data-setup-row="training"]')
    .getByRole("button", { name: "Disconnect Intervals.icu" })
    .click();
  await rest(page);
  await settingsSetup(page).getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.getByText(/was not deleted\./u).first()).toBeVisible();
  await shot("01-disconnect-failed");
  held.resolve();
  await rest(page);

  await openView(page, "Calendar");
  await rest(page);
  await shot("02-calendar-soon-after");
  await expect(async () => {
    await openView(page, "Coach");
    await openView(page, "Calendar");
    await expect(newRide(page), "the new ride is in the Calendar").toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: SOON_MS });
  await rest(page);
  await shot("03-new-ride");
});
