import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import { close, isoDay, launch, rideKey, snap, type Scenario } from "../helpers/calendar-app.js";
import { createIntervalsCaptureFake } from "../helpers/intervals-capture-fake.js";
import {
  approveIntervalsSignIn,
  IntervalsRuntime,
  logLines,
} from "../helpers/intervals-runtime-fake.js";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const TODAY = 19980820;
const RIDE = rideKey(6);
const SYNTHETIC_PASTED_KEY = "synthetic-pasted-intervals-key-0000";
const PASTED_NOTICE =
  "Sync is paused: pasted API keys no longer work. Sign in with Intervals.icu to keep syncing. Your rides and reviews stay here.";
const PASTED_HEADLINE = "Sign in to Intervals.icu to keep syncing";
const PRIVACY_HREF = "https://enduragent.icu/privacy.html";

async function seed(backend: PlanCreationBackend): Promise<string> {
  const today = isoDay(TODAY);
  backend.setCivilDate(today);
  await backend.seedCalendarRide({
    key: RIDE,
    dateKey: addCivilDays(TODAY, -1),
    name: "Synthetic road ride",
    movingS: 4_440,
    distanceM: 36_000,
    averageWatts: 196,
  });
  await backend.recordSuccessfulSync(Date.parse(`${today}T06:00:00Z`));
  return today;
}

async function intervalsStatus(page: Page) {
  const statuses = await page.evaluate(() => window.enduragentAuth.credentialStatuses());
  return statuses.find((entry) => entry.slot === "intervals-icu");
}

async function openPage(page: Page, name: "Activity review" | "Settings") {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true })
    .click();
}

test.describe("intervals.icu API terms", () => {
  let directory = "";
  let authorizeLog = "";
  let revokeLog = "";

  test.beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "intervals-api-terms-"));
    authorizeLog = join(directory, "intervals-authorize.log");
    revokeLog = join(directory, "intervals-revoke.log");
  });

  test.afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  test("a pasted API key stops syncing and keeps the rides, sign-in replaces it, and Disconnect revokes it", async ({
    playwright,
  }) => {
    test.setTimeout(180_000);
    const runtime = new IntervalsRuntime();
    const scenario: Scenario = await launch(playwright, seed, "light", {
      extraEnv: {
        LANG: "en_US.UTF-8",
        TZ: "UTC",
        ENDURAGENT_ACCEPTANCE_INTERVALS_AUTHORIZE_LOG: authorizeLog,
        ENDURAGENT_ACCEPTANCE_INTERVALS_REVOKE_LOG: revokeLog,
        ENDURAGENT_ACCEPTANCE_LEGACY_INTERVALS_KEY: SYNTHETIC_PASTED_KEY,
      },
      wrapScript: (script) => runtime.wrap(script),
    });
    try {
      const page = scenario.page;
      const chip = page.locator("[data-sync-chip]");

      expect(await intervalsStatus(page)).toMatchObject({
        state: "configured",
        runtimeState: "retired",
      });
      expect(runtime.configuredWith, "the pasted key reached the Coach").toEqual([]);
      await expect(chip).toHaveAttribute("data-status", "attention");
      await expect(chip.locator("[data-sync-headline]")).toHaveText(PASTED_HEADLINE);
      await snap(scenario, "pasted-key-chip", chip);

      await page.locator("button.sync-chip").click();
      await expect.poll(() => runtime.keylessSyncs).toBeGreaterThan(0);
      expect(scenario.backend.syncs, "a sync ran with the pasted key").toBe(0);
      await expect(chip.locator("[data-sync-headline]")).toHaveText(PASTED_HEADLINE);

      await openPage(page, "Activity review");
      await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
      await expect(page.locator(`[data-ride-detail="${RIDE}"]`)).toBeVisible();
      const notice = page.locator("[data-pasted-key-notice]");
      await expect(notice).toContainText(PASTED_NOTICE);
      await expect(page.locator("[data-sync-failed]")).toHaveCount(0);
      await snap(scenario, "pasted-key-activity-review");

      await notice.getByRole("button", { name: "Sign in", exact: true }).click();
      const signInPanel = page.locator('[data-setup-panel="training"]');
      await expect(
        signInPanel.getByRole("heading", { name: "Sign in to keep syncing" }),
      ).toBeFocused();
      const disclosure = signInPanel.locator("[data-intervals-disclosure]");
      await expect(disclosure).toBeVisible();
      await expect(disclosure.locator("li")).toHaveText([
        "Reads your rides, wellness, calendar and sport settings, such as FTP and zones.",
        "Writes only workouts you approve and an FTP you confirm.",
        "Sends the training numbers a reply needs to the AI that powers your coach, under that service’s terms. Enduragent never uses your data to train AI.",
        "Keeps your rides on this Mac. Disconnect here anytime, or remove Enduragent’s access in your Intervals.icu settings.",
      ]);
      const privacy = disclosure.getByRole("link", { name: "Privacy policy" });
      await expect(privacy).toHaveAttribute("href", PRIVACY_HREF);
      await expect(privacy).toHaveAttribute("target", "_blank");
      expect(await logLines(authorizeLog), "the browser opened before the disclosure").toEqual([]);
      await snap(scenario, "pasted-key-settings-panel");

      await signInPanel
        .getByRole("button", { name: "Sign in with Intervals.icu", exact: true })
        .click();
      await approveIntervalsSignIn(authorizeLog);
      const trainingRow = page.locator('[data-setup-row="training"]');
      await expect(trainingRow).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
      expect(await intervalsStatus(page)).toMatchObject({
        state: "configured",
        runtimeState: "active",
      });
      expect(runtime.configuredWith).toEqual(["oauth"]);
      await expect(chip.locator("[data-sync-headline]")).not.toHaveText(PASTED_HEADLINE);
      await openPage(page, "Activity review");
      await expect(page.locator(`[data-ride-detail="${RIDE}"]`)).toBeVisible();
      await expect(page.locator("[data-pasted-key-notice]")).toHaveCount(0);

      await openPage(page, "Settings");
      await trainingRow.getByRole("button", { name: "Disconnect Intervals.icu" }).click();
      await page.getByRole("button", { name: "Disconnect", exact: true }).click();
      await expect
        .poll(() => logLines(revokeLog))
        .toEqual(["DELETE https://intervals.icu/api/v1/disconnect-app Bearer"]);
      await expect.poll(() => runtime.configuredWith).toEqual(["oauth", "clear"]);
      await expect.poll(async () => (await intervalsStatus(page))?.state).toBe("missing");
      const syncsAfterDisconnect = scenario.backend.syncs + runtime.keylessSyncs;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.waitForTimeout(3_000);
      expect(
        scenario.backend.syncs + runtime.keylessSyncs,
        "Enduragent synced by itself after Disconnect",
      ).toBe(syncsAfterDisconnect);
      await openPage(page, "Activity review");
      await expect(page.locator(`[data-ride-detail="${RIDE}"]`)).toBeVisible();
      await snap(scenario, "after-disconnect-activity-review");
    } finally {
      await close(scenario);
    }
  });

  for (const form of [
    { name: "seconds", retryAfter: () => "15", holdsMs: 15_000, passesMs: 15_000 },
    {
      name: "an HTTP date",
      retryAfter: () => new Date(Date.now() + 16_000).toUTCString(),
      holdsMs: 15_000,
      passesMs: 16_000,
    },
  ] as const) {
    test(`waits out a Retry-After in ${form.name} before asking intervals.icu again`, async ({
      playwright,
    }) => {
      test.setTimeout(120_000);
      const home = join(directory, "home");
      const intervals = createIntervalsCaptureFake(home, {
        apiKey: `synthetic-rate-limit-${form.name.replaceAll(" ", "-")}`,
      });
      intervals.state.rides = [
        { id: "i6101", date: isoDay(addCivilDays(TODAY, -2)), name: "Synthetic tempo ride" },
      ];
      const scenario = await launch(playwright, async (backend) => {
        const today = isoDay(TODAY);
        backend.setCivilDate(today);
        backend.syncCapture = async (store) => {
          try {
            await intervals.capture(store, today);
            backend.syncFails = false;
          } catch {
            backend.syncFails = true;
          }
        };
        return today;
      });
      try {
        const page = scenario.page;
        const chip = page.locator("[data-sync-chip]");
        const syncNow = async (count: number) => {
          await page.locator("button.sync-chip").click();
          await expect.poll(() => scenario.backend.syncs).toBe(count);
          await expect(chip).not.toHaveAttribute("data-status", "syncing");
        };

        await syncNow(1);
        await expect(chip).toHaveAttribute("data-status", "synced");
        const reachedBefore = intervals.state.requests;
        expect(reachedBefore).toBeGreaterThan(0);

        intervals.state.nextRetryAfter = form.retryAfter;
        const limitedAt = Date.now();
        await syncNow(2);
        await expect(chip).toHaveAttribute("data-status", "attention");
        expect(
          intervals.state.requests,
          "retries reached intervals.icu before the Retry-After passed",
        ).toBe(reachedBefore + 1);

        await syncNow(3);
        expect(
          Date.now() - limitedAt,
          "the second sync came too late to prove the hold",
        ).toBeLessThan(form.holdsMs);
        expect(
          intervals.state.requests,
          "a new sync reached intervals.icu before the Retry-After passed",
        ).toBe(reachedBefore + 1);
        await openPage(page, "Activity review");
        await expect(page.locator("[data-sync-failed]")).toBeVisible();
        await snap(scenario, `rate-limited-${form.name.replaceAll(" ", "-")}`);

        await page.waitForTimeout(Math.max(0, limitedAt + form.passesMs + 500 - Date.now()));
        await syncNow(4);
        await expect(chip).toHaveAttribute("data-status", "synced");
        expect(intervals.state.requests).toBeGreaterThan(reachedBefore + 1);
      } finally {
        await close(scenario);
      }
    });
  }
});
