import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { openView, ridesChip, settingsSetup } from "../helpers/coach-setup.js";
import { expect, test } from "./fixtures/chat-desktop.js";

const SAVED_RIDES_SUBTITLE = "Rides saved on this Mac · connect to sync new ones";
const FIRST_TIME_SUBTITLE = "Connect or import ride files.";

async function dropRideFile(page: Page, path: string): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const data = { items: [], files: [path], dragOperationsMask: 1 };
  try {
    for (const type of ["dragEnter", "dragOver", "drop"] as const) {
      await session.send("Input.dispatchDragEvent", { type, x: 400, y: 300, data });
    }
  } finally {
    await session.detach();
  }
}

test.describe("first-run setup without Intervals.icu", () => {
  test.use({ durableTrainingData: false });

  test("a ride import marks the Intervals.icu row ready and Coach stops asking for rides", async ({
    chatDesktop,
  }, info) => {
    const { page } = chatDesktop;
    const chip = ridesChip(page);
    await expect(chip, "Coach asks for rides before any are imported").toBeVisible();
    await openView(page, "Settings");
    const setup = settingsSetup(page);
    const row = setup.locator('[data-setup-row="training"]');

    await expect(row).toHaveAttribute("data-state", "pending");
    await expect(row).toContainText(FIRST_TIME_SUBTITLE);
    await page.screenshot({ path: info.outputPath("setup-before-import.png") });

    const rideDirectory = await mkdtemp(join(tmpdir(), "enduragent-e2e-ride-"));
    try {
      const ride = join(rideDirectory, "synthetic-ride.fit");
      await writeFile(ride, "synthetic ride file\n");
      await dropRideFile(page, ride);
      await expect(
        row,
        "the Intervals.icu row should read ready once the imported rides count",
      ).toHaveAttribute("data-state", "ready");
    } finally {
      await rm(rideDirectory, { recursive: true, force: true });
    }
    await expect(row.locator('[data-setup-disc="ready"]')).toBeVisible();
    await expect(row).toContainText(SAVED_RIDES_SUBTITLE);
    await expect(setup.getByRole("button", { name: "Connect Intervals.icu" })).toBeEnabled();
    await page.screenshot({ path: info.outputPath("setup-after-import.png") });

    await openView(page, "Coach");
    await expect(chip, "Coach stops asking for rides once they are imported").toHaveCount(0);
  });
});

for (const width of [1180, 760]) {
  test(`Settings Setup shows saved rides as ready without Intervals.icu at ${width}`, async ({
    chatDesktop,
  }, info) => {
    const { page } = chatDesktop;
    await page.setViewportSize({ width, height: 820 });
    await expect(page.getByRole("combobox", { name: "Message your coach" })).toBeEnabled();
    const navigation = page.getByRole("navigation", { name: "Main navigation" });
    await navigation.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Setup", exact: true })).toBeVisible();

    const row = page.locator('[data-setup-host="settings"] [data-setup-row="training"]');
    await expect(row).toBeVisible();
    await expect(
      row,
      "the Intervals.icu row should read ready when coaching already runs on saved rides",
    ).toHaveAttribute("data-state", "ready");
    await expect(row.locator('[data-setup-disc="ready"]')).toBeVisible();
    await expect(row).toContainText(SAVED_RIDES_SUBTITLE);
    await expect(row).not.toContainText(FIRST_TIME_SUBTITLE);
    await expect(page.getByRole("button", { name: "Connect Intervals.icu" })).toBeEnabled();
    await page.screenshot({ path: info.outputPath("settings-setup-saved-rides.png") });
  });
}
