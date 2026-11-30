import { expect, test, type Locator, type Page } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import { close, isoDay, launch, rideKey, snap, type Scenario } from "../helpers/calendar-app.js";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const TODAY = 19980820;
const NEWEST_RIDE = rideKey(6);
const EARLIER_RIDE = rideKey(7);

async function seed(backend: PlanCreationBackend): Promise<string> {
  const today = isoDay(TODAY);
  backend.setCivilDate(today);
  await backend.seedCalendarRide({
    key: NEWEST_RIDE,
    dateKey: addCivilDays(TODAY, -1),
    name: "Synthetic road ride",
    movingS: 4_440,
    distanceM: 36_000,
    averageWatts: 196,
  });
  await backend.seedCalendarRide({
    key: EARLIER_RIDE,
    dateKey: addCivilDays(TODAY, -6),
    name: "Synthetic café ride",
    movingS: 3_300,
    distanceM: 24_000,
    averageWatts: 158,
  });
  await backend.recordSuccessfulSync(Date.parse(`${today}T06:00:00Z`));
  return today;
}

async function openActivityReview(page: Page) {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

async function selectRide(page: Page, key: string) {
  await page
    .getByRole("navigation", { name: "Activities" })
    .locator(`[data-ride-id="${key}"]`)
    .click();
  await expect(page.locator(`[data-ride-detail="${key}"]`)).toBeVisible();
}

async function expectAboveListAndDetail(page: Page, panel: Locator) {
  const panelBox = await panel.boundingBox();
  const listBox = await page.getByRole("navigation", { name: "Activities" }).boundingBox();
  const detailBox = await page.locator("[data-ride-detail]").boundingBox();
  if (panelBox === null || listBox === null || detailBox === null)
    throw new TypeError("The panel, the list or the detail is not laid out");
  expect(panelBox.y + panelBox.height, "the panel is not above the list").toBeLessThanOrEqual(
    listBox.y,
  );
  expect(panelBox.y + panelBox.height, "the panel is not above the detail").toBeLessThanOrEqual(
    detailBox.y,
  );
  expect(panelBox.x, "the panel does not start over the list").toBeLessThanOrEqual(
    listBox.x + listBox.width,
  );
}

async function failedSync(scenario: Scenario, at: string) {
  await scenario.page.clock.setFixedTime(new Date(at));
  scenario.backend.syncFails = true;
}

const THEMES: ReadonlyArray<"light" | "dark"> = ["light", "dark"];

for (const theme of THEMES) {
  test(`shows Sync failed above the rides with Retry, and the panel goes once a sync succeeds (${theme})`, async ({
    playwright,
  }) => {
    let today = "";
    const scenario = await launch(
      playwright,
      async (backend) => {
        today = await seed(backend);
        return today;
      },
      theme,
    );
    try {
      const page = scenario.page;
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
      await scenario.fixture.setViewport(1180, 820);
      await openActivityReview(page);
      const panel = page.locator("[data-sync-failed]");
      const chip = page.locator("[data-sync-chip]");
      await expect(panel, "the panel shows before any sync failed").toHaveCount(0);
      await expect(page.locator(`[data-ride-detail="${NEWEST_RIDE}"]`)).toBeVisible();
      await expect(page.getByText(/· no Plan$/u)).toBeVisible();
      await snap(scenario, `no-plan-ride-1180-${theme}`);

      await failedSync(scenario, `${today}T13:12:00Z`);
      await page.locator("button.sync-chip").click();
      await expect(chip).toHaveAttribute("data-status", "attention");
      await expect(chip.locator("[data-sync-detail]")).toHaveText(
        "We couldn’t complete the training-data check. Your existing data is still available.",
      );
      expect(scenario.backend.syncs, "the sidebar did not run a sync").toBe(1);
      await expect(panel).toBeVisible();
      await expect(panel).toContainText(
        "intervals.icu did not answer at 1:12 PM. Your earlier rides and reviews are still here.",
      );
      const retry = panel.getByRole("button", { name: "Retry" });
      await expect(retry).toBeEnabled();
      await expect(
        panel.getByRole("button", { name: "Sign in again in Settings" }),
        "the Settings link shows while the sign-in still works",
      ).toHaveCount(0);
      await expectAboveListAndDetail(page, panel);
      await snap(scenario, `sync-failed-1180-${theme}`);
      await scenario.fixture.setViewport(760, 820);
      await expect(panel).toBeVisible();
      await expectAboveListAndDetail(page, panel);
      await snap(scenario, `sync-failed-760-${theme}`);
      await scenario.fixture.setViewport(1180, 820);

      await selectRide(page, EARLIER_RIDE);
      await expect(panel, "the panel went with another ride open").toBeVisible();
      await selectRide(page, NEWEST_RIDE);

      await failedSync(scenario, `${today}T13:40:00Z`);
      await retry.click();
      await expect.poll(() => scenario.backend.syncs, { message: "Retry ran no sync" }).toBe(2);
      await expect(panel).toContainText("intervals.icu did not answer at 1:40 PM.");
      await expect(retry).toBeEnabled();

      scenario.backend.syncFails = false;
      await retry.click();
      await expect.poll(() => scenario.backend.syncs, { message: "Retry ran no sync" }).toBe(3);
      await expect(panel, "the panel stayed after a sync succeeded").toHaveCount(0);
      await expect(chip).toHaveAttribute("data-status", "synced");
      await expect(page.locator(`[data-ride-detail="${NEWEST_RIDE}"]`)).toBeVisible();
      await snap(scenario, `sync-succeeded-1180-${theme}`);
    } finally {
      await close(scenario);
    }
  });
}
