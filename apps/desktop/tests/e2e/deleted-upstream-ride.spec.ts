import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  cell,
  close,
  isoDay,
  launch,
  openCalendar,
  snap,
  type Scenario,
} from "../helpers/calendar-app.js";
import { createIntervalsCaptureFake } from "../helpers/intervals-capture-fake.js";
import { recordScreencast } from "../helpers/screencast.js";

const TODAY = 19980820;
const KEPT = { id: "i5101", dateKey: addCivilDays(TODAY, -1), name: "Synthetic tempo ride" };
const DELETED = { id: "i5102", dateKey: addCivilDays(TODAY, -3), name: "Synthetic hill repeats" };

function upstream(ride: typeof KEPT) {
  return { id: ride.id, date: isoDay(ride.dateKey), name: ride.name };
}

function listed(page: Page, activityId: string) {
  return page
    .getByRole("navigation", { name: "Activities" })
    .locator(`[data-ride-id="${activityId}"]`);
}

function tile(scenario: Scenario, ride: typeof KEPT) {
  return cell(scenario, ride.dateKey).locator("[data-activity-id]").filter({ hasText: ride.name });
}

async function sync(scenario: Scenario, count: number) {
  await scenario.page.locator("button.sync-chip").click();
  await expect.poll(() => scenario.backend.syncs, { message: "Sync now ran no sync" }).toBe(count);
  await expect(scenario.page.locator("[data-sync-chip]")).toHaveAttribute("data-status", "synced");
}

async function openActivityReview(page: Page) {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

async function recorded(scenario: Scenario, testInfo: TestInfo, run: () => Promise<void>) {
  const context = scenario.browser.contexts()[0];
  if (context === undefined) throw new TypeError("Playwright did not find the Electron context");
  const stop = await recordScreencast(context, scenario.page, { testInfo });
  try {
    await run();
  } finally {
    await stop(testInfo.outputPath("video.webm")).catch(() => undefined);
  }
}

test("a ride deleted on intervals.icu leaves Calendar and Activity review at the next sync", async ({
  playwright,
}, testInfo) => {
  const home = await mkdtemp(join(tmpdir(), "deleted-upstream-ride-"));
  const intervals = createIntervalsCaptureFake(home);
  intervals.state.rides = [upstream(KEPT), upstream(DELETED)];
  const today = isoDay(TODAY);
  let scenario: Scenario | undefined;
  try {
    scenario = await launch(playwright, async (backend) => {
      backend.setCivilDate(today);
      backend.syncCapture = (store) => intervals.capture(store, today);
      return today;
    });
    const running = scenario;
    const page = running.page;
    await recorded(running, testInfo, async () => {
      await sync(running, 1);
      await openCalendar(running);
      await expect(tile(running, DELETED), "the synced ride is not on the Calendar").toBeVisible();
      await expect(tile(running, KEPT)).toBeVisible();
      const deletedId = await tile(running, DELETED).getAttribute("data-activity-id");
      const keptId = await tile(running, KEPT).getAttribute("data-activity-id");
      if (deletedId === null || keptId === null) throw new TypeError("A Calendar ride has no id");
      await snap(running, "calendar-before");
      await tile(running, DELETED).click();
      await expect(
        listed(page, deletedId),
        "the synced ride is not on Activity review",
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { level: 2, name: DELETED.name, exact: true }),
      ).toBeVisible();
      await expect(listed(page, keptId)).toBeVisible();
      await expect(page.getByText("Steady from start to finish, as planned.")).toBeVisible();
      const note = page.locator("[data-ride-note]");
      await note.getByRole("textbox").fill("Synthetic note: legs felt heavy on the second climb.");
      await note.getByRole("button", { name: "Save note", exact: true }).click();
      await expect(note.getByText("Note saved.")).toBeVisible();
      await snap(running, "activity-review-before");

      intervals.state.rides = [upstream(KEPT)];
      await sync(running, 2);
      await openCalendar(running);
      await expect(tile(running, DELETED), "the deleted ride is still on the Calendar").toHaveCount(
        0,
      );
      await expect(tile(running, KEPT)).toBeVisible();
      await snap(running, "calendar-after");
      await openActivityReview(page);
      await expect(
        listed(page, deletedId),
        "the deleted ride is still on Activity review",
      ).toHaveCount(0);
      await expect(
        page.getByRole("heading", { level: 2, name: DELETED.name, exact: true }),
      ).toHaveCount(0);
      await expect(listed(page, keptId)).toBeVisible();
      await snap(running, "activity-review-after");
    });
  } finally {
    try {
      if (scenario !== undefined) await close(scenario);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }
});
