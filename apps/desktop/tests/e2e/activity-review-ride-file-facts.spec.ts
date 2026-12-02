import { expect, test, type Page } from "@playwright/test";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { close, isoDay, launch, snap } from "../helpers/calendar-app.js";

const TODAY = 19980401;

const INTERVALS_ACTIVITY = {
  id: "i199831",
  name: "Threshold 4×8, cut short",
  type: "Ride",
  source: "UPLOAD",
  file_type: "fit",
  start_date: "1998-03-31T06:00:00Z",
  start_date_local: "1998-03-31T06:00:00",
  moving_time: 3_420,
  elapsed_time: 3_420,
  distance: 31_200,
  device_watts: true,
  has_heartrate: true,
  icu_training_load: 60,
  icu_ftp: 250,
  icu_average_watts: 178,
  icu_weighted_avg_watts: 198,
  icu_joules: 608_814,
  icu_zone_times: [
    { id: "Z1", secs: 1_141 },
    { id: "Z2", secs: 1_066 },
    { id: "Z3", secs: 25 },
    { id: "Z4", secs: 1_189 },
    { id: "Z5", secs: 0 },
    { id: "Z6", secs: 0 },
    { id: "Z7", secs: 0 },
    { id: "SS", secs: 0 },
  ],
  icu_hr_zone_times: [1_728, 565, 179, 949, 0, 0, 0],
  average_heartrate: 143,
  icu_rpe: null,
};

let ride = "";

async function seed(backend: PlanCreationBackend): Promise<string> {
  backend.setCivilDate(isoDay(TODAY));
  ride = await backend.landIntervalsRideWithFile(INTERVALS_ACTIVITY);
  backend.icuFtp.settings = {
    id: 77,
    ftp: 262,
    indoorFtp: null,
    updated: "1998-03-12T18:02:00.345+00:00",
  };
  await backend.syncFtp();
  backend.verdictReplies.push("A threshold ride cut short after the third rep.");
  await backend.recordSuccessfulSync(Date.parse(`${isoDay(TODAY)}T06:00:00Z`));
  return isoDay(TODAY);
}

function stat(page: Page, label: string) {
  return page
    .locator('dl[aria-label="Ride facts"] > div', { has: page.getByText(label, { exact: true }) })
    .locator("dd");
}

test("keeps a ride's weighted power, zones and FTP once its FIT file lands", async ({
  playwright,
}) => {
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
      .locator(`[data-ride-id="${ride}"]`)
      .click();
    await expect(page.locator(`[data-ride-detail="${ride}"]`)).toBeVisible();
    await expect(page.getByRole("region", { name: "Coach’s verdict" })).toContainText(
      "A threshold ride cut short after the third rep.",
      { timeout: 15_000 },
    );
    await expect(page.locator('dl[aria-label="Ride facts"]')).toBeVisible();
    await snap(scenario, "ride-file-facts");
    await snap(scenario, "ride-file-facts-grid", page.locator('dl[aria-label="Ride facts"]'));

    await expect(stat(page, "Weighted average power")).toHaveText("198 W");
    await expect(page.locator("[data-ride-ftp]")).toContainText(
      "Zones use FTP 250 W from intervals.icu.",
    );
    await expect(
      page.getByRole("region", { name: "Time in power zones" }).getByRole("listitem"),
    ).toHaveText([
      "Zone 1 · 19 min",
      "Zone 2 · 18 min",
      "Zone 3 · 0 min",
      "Zone 4 and above · 20 min",
    ]);
  } finally {
    await close(scenario);
  }
});
