import { expect, test } from "@playwright/test";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { close, isoDay, launch, rideKey, snap } from "../helpers/calendar-app.js";

const TODAY = 19980401;
const RIDE = rideKey(81);
const SECONDS = 3_420;

function streams(watts: number, heartRate: number) {
  const time = Array.from({ length: SECONDS }, (_, at) => at);
  return { time, watts: time.map(() => watts), heartrate: time.map(() => heartRate) };
}

async function seed(backend: PlanCreationBackend): Promise<string> {
  backend.setCivilDate(isoDay(TODAY));
  await backend.seedCalendarRide({
    key: RIDE,
    dateKey: 19980331,
    name: "Threshold 4×8, cut short",
    movingS: SECONDS,
    distanceM: 31_200,
    averageWatts: 178,
    averageHeartRate: 143,
    load: 60,
    icu: { ftp: 250, weightedWatts: 198, streams: streams(178, 143) },
  });
  backend.verdictReplies.push("A threshold ride cut short after the third rep.");
  await backend.recordSuccessfulSync(Date.parse(`${isoDay(TODAY)}T06:00:00Z`));
  return isoDay(TODAY);
}

test("shows a ride's average power and gives it to the coach's verdict", async ({ playwright }) => {
  test.setTimeout(120_000);
  const scenario = await launch(playwright, seed);
  try {
    const page = scenario.page;
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Activity review", exact: true })
      .click();
    await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
    await scenario.fixture.setViewport(1180, 900);
    await page
      .getByRole("navigation", { name: "Activities" })
      .locator(`[data-ride-id="${RIDE}"]`)
      .click();
    await expect(page.locator(`[data-ride-detail="${RIDE}"]`)).toBeVisible();
    await expect(page.getByRole("region", { name: "Coach’s verdict" })).toContainText(
      "A threshold ride cut short after the third rep.",
      { timeout: 15_000 },
    );
    const facts = page.locator('dl[aria-label="Ride facts"]');
    await expect(facts).toBeVisible();
    await snap(scenario, "ride-average-power");
    await snap(scenario, "ride-average-power-grid", facts);

    await expect(
      facts.locator("div", { has: page.getByText("Average power", { exact: true }) }).locator("dd"),
    ).toHaveText("178 W");
    expect(scenario.backend.verdictRequests[0]?.ride).toMatchObject({ averagePowerW: 178 });
  } finally {
    await close(scenario);
  }
});
