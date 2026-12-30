import { expect, type Locator, type Page } from "@playwright/test";
import { realCoachAppTest } from "../helpers/real-coach-app.js";
import {
  HEAD_UNIT_MAKER,
  INTERVALS_ICU_MAKER,
  intervalsActivity,
  intervalsAnswer,
  landRideSyncedFromIntervals,
  rideFit,
  type FixtureRide,
  type IntervalStretch,
} from "../helpers/ride-laps-fixture.js";
import {
  activityNotFound,
  deferred,
  signInToIntervals,
  syncNow,
  WorkoutCalendarFake,
} from "../helpers/workout-calendar-fake.js";

const DAY_MS = 86_400_000;

function ride(id: string, daysAgo: number, name: string): FixtureRide {
  const day = new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 10);
  return { id, start: `${day}T06:00:00Z`, name };
}

const LEAVES = ride("i1998061", 3, "Synthetic hill repeats");
const STAYS = ride("i1998062", 2, "Synthetic easy spin");
const RIDES = [LEAVES, STAYS];
const LAPS: readonly IntervalStretch[] = [
  {
    type: "WORK",
    seconds: 1_800,
    meters: 15_000,
    averagePowerW: 210,
    maxPowerW: 340,
    averageHeartRateBpm: 148,
    maxHeartRateBpm: 171,
  },
  {
    type: "RECOVERY",
    seconds: 1_200,
    meters: 9_000,
    averagePowerW: 130,
    maxPowerW: 190,
    averageHeartRateBpm: 122,
    maxHeartRateBpm: 150,
  },
];
const NOTE = "Synthetic note: legs felt heavy on the second climb.";
const DEVICE_FILE = `/api/v1/activity/${LEAVES.id}/file`;

let calendar: WorkoutCalendarFake;
let verdicts = 0;
let listed = new Set<string>();
let deviceFile: "busy" | Promise<void> = "busy";
let release: () => void = () => undefined;

const test = realCoachAppTest({
  timezone: "UTC",
  reply: () => "Noted.",
  completion: () => `Synthetic verdict ${String(++verdicts)}.`,
  prepareHome: async (home) => {
    verdicts = 0;
    deviceFile = "busy";
    listed = new Set(RIDES.map(({ id }) => id));
    calendar = new WorkoutCalendarFake();
    await calendar.prepare(home);
    calendar.serveActivities(() =>
      RIDES.filter(({ id }) => listed.has(id)).map((shown) => intervalsActivity(shown, LAPS)),
    );
    for (const shown of RIDES) {
      const path = `^/api/v1/activity/${shown.id}`;
      const activity = intervalsActivity(shown, LAPS);
      const synced = rideFit(shown, INTERVALS_ICU_MAKER, LAPS);
      const original = rideFit(shown, HEAD_UNIT_MAKER, LAPS);
      calendar.serve(new RegExp(`${path}$`, "u"), () =>
        listed.has(shown.id) ? activity : activityNotFound(shown.id),
      );
      calendar.serve(new RegExp(`${path}/fit-file$`, "u"), () => synced);
      calendar.serve(new RegExp(`${path}/intervals$`, "u"), () => intervalsAnswer(shown, LAPS));
      calendar.serve(new RegExp(`${path}/file$`, "u"), async () => {
        if (shown === STAYS) return original;
        if (deviceFile === "busy") return { error: "busy" };
        await deviceFile;
        return original;
      });
      await landRideSyncedFromIntervals(home, activity, synced);
    }
  },
  launch: () => calendar.launch(),
});

test.afterEach(async () => {
  release();
  await calendar.stop();
});

function listedRide(page: Page, shown: FixtureRide): Locator {
  return page.locator("[data-ride-id]").filter({ hasText: shown.name });
}

async function openReview(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

async function openRide(page: Page, shown: FixtureRide): Promise<Locator> {
  await openReview(page);
  await listedRide(page, shown).click();
  const detail = page.locator("[data-ride-detail]");
  await expect(detail.getByRole("heading", { name: shown.name })).toBeVisible();
  return detail;
}

test("a ride that leaves during its file download comes back with its verdict and its note", async ({
  app,
}, testInfo) => {
  test.setTimeout(240_000);
  const { page } = app;
  await app.onboard();
  await signInToIntervals(page, calendar);
  await syncNow(page, calendar);

  const detail = await openRide(page, LEAVES);
  const verdict = detail.locator("[data-verdict-text]");
  const note = detail.locator("[data-ride-note]");
  const laps = detail.locator('[data-ride-rows="laps"]');
  await expect(laps.locator('[data-ride-rows-state="not-read"]')).toBeVisible({ timeout: 20_000 });
  await expect(verdict).toHaveText(/^Synthetic verdict \d+\.$/u, { timeout: 40_000 });
  const written = await verdict.innerText();
  await note.getByRole("textbox").fill(NOTE);
  await note.getByRole("button", { name: "Save note", exact: true }).click();
  await expect(note.getByText("Note saved.")).toBeVisible();

  const held = deferred();
  release = held.resolve;
  deviceFile = held.promise;
  const delivered = () => calendar.delivered.filter((path) => path === DEVICE_FILE).length;
  const deliveredBefore = delivered();
  const askedBefore = calendar.requestsFor(new RegExp(`^${DEVICE_FILE}$`, "u"));
  await laps.getByRole("button", { name: "Retry" }).click();
  await expect
    .poll(() => calendar.requestsFor(new RegExp(`^${DEVICE_FILE}$`, "u")), "the download runs")
    .toBeGreaterThan(askedBefore);

  listed.delete(LEAVES.id);
  await syncNow(page, calendar);
  await openReview(page);
  await expect(listedRide(page, LEAVES), "the ride left the app").toHaveCount(0);
  expect(delivered(), "the download still runs").toBe(deliveredBefore);

  release();
  await expect.poll(delivered, "the file arrived in full").toBeGreaterThan(deliveredBefore);
  const other = await openRide(page, STAYS);
  await expect(other.locator('[data-ride-rows="laps"] tbody tr')).toHaveCount(LAPS.length, {
    timeout: 20_000,
  });
  await syncNow(page, calendar);

  listed.add(LEAVES.id);
  await syncNow(page, calendar);
  await openRide(page, LEAVES);
  await page.screenshot({ path: testInfo.outputPath("ride-is-back.png"), fullPage: true });
  await expect(note.getByRole("textbox"), "the athlete's note").toHaveValue(NOTE);
  await expect(verdict, "the coach's verdict, not a new one").toHaveText(written);
});
