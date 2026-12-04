import { expect, test } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import { close, isoDay, launch, rideKey, snap } from "../helpers/calendar-app.js";
import type { DesktopFixtureScript } from "../helpers/desktop-fixture.js";

interface WindowHooks {
  __coachSockets: WebSocket[];
}

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

class HeldSync {
  calls = 0;
  private armed = false;
  readonly requested = deferred();
  private readonly released = deferred();

  arm(): void {
    this.armed = true;
  }

  release(): void {
    this.released.resolve();
  }

  wrap(script: DesktopFixtureScript): DesktopFixtureScript {
    return {
      ...script,
      onRequest: async (request) => {
        if ((request as { readonly method?: unknown }).method === "sync") {
          this.calls += 1;
          if (this.armed) {
            this.armed = false;
            this.requested.resolve();
            await this.released.promise;
          }
        }
        return script.onRequest(request);
      },
    };
  }
}

function trackCoachSockets(): void {
  const hooks = window as unknown as WindowHooks & { WebSocket: typeof WebSocket };
  const Native = hooks.WebSocket;
  hooks.__coachSockets = [];
  hooks.WebSocket = class extends Native {
    constructor(...args: ConstructorParameters<typeof Native>) {
      super(...args);
      hooks.__coachSockets.push(this);
    }
  };
}

function trackedSocketCount(): number {
  return (window as unknown as WindowHooks).__coachSockets.length;
}

function dropCoachSockets(): number {
  const sockets = (window as unknown as WindowHooks).__coachSockets;
  for (const socket of sockets) socket.close();
  return sockets.length;
}

test("after an FTP confirm, a sync cut off by a dropped connection catches up once the window reconnects", async ({
  playwright,
}) => {
  test.setTimeout(120_000);
  const held = new HeldSync();
  let today = 0;
  const scenario = await launch(
    playwright,
    async (backend) => {
      const seed = await backend.seedActiveTraining();
      if (seed.planId === null) throw new TypeError("Training Plan was not activated");
      await backend.calendarIdle();
      today = 19980301;
      backend.setCivilDate(isoDay(today));
      await backend.seedCalendarRide({
        key: rideKey(1),
        dateKey: addCivilDays(today, -1),
        name: "Synthetic road ride",
        movingS: 3_600,
        distanceM: 28_000,
      });
      backend.icuFtp.settings = {
        id: 77,
        ftp: 268,
        indoorFtp: null,
        updated: `${isoDay(addCivilDays(today, -60))}T08:00:00.120+00:00`,
      };
      await backend.syncFtp();
      return isoDay(today);
    },
    "light",
    { wrapScript: (script) => held.wrap(script) },
  );
  try {
    const page = scenario.page;
    const shell = page.locator("[data-shell]");
    await page.context().addInitScript(trackCoachSockets);
    await page.reload();
    await expect(shell).toHaveAttribute("data-onboarding", "settled", { timeout: 30_000 });
    await page.clock.setFixedTime(new Date(`${isoDay(today)}T12:00:00Z`));
    await expect.poll(() => page.evaluate(trackedSocketCount)).toBeGreaterThan(0);

    const activities = page.getByRole("navigation", { name: "Activities" });
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Activity review", exact: true })
      .click();
    await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
    await activities.locator(`[data-ride-id="${rideKey(1)}"]`).click();
    const line = page.locator("[data-ride-ftp]");
    await expect(line).toContainText("FTP 268 W from intervals.icu.");

    await scenario.backend.landIcuEstimates(
      Array.from({ length: 14 }, (_, offset) => addCivilDays(today, -offset)),
      291,
    );
    scenario.backend.icuFtp.settings = {
      id: 77,
      ftp: 282,
      indoorFtp: 274,
      updated: `${isoDay(addCivilDays(today, -20))}T18:02:00.345+00:00`,
    };
    await scenario.backend.syncFtp();
    await line.getByRole("button", { name: "FTP history" }).click();
    const sheet = page.getByRole("complementary", { name: "FTP" });
    await sheet
      .getByRole("region", { name: "The coach’s FTP proposal" })
      .getByRole("button", { name: "Use 288 W from today" })
      .click();
    const confirm = sheet.getByRole("region", { name: "Set your FTP to 288 W in intervals.icu?" });
    await expect(confirm).toBeVisible();
    await snap(scenario, "quiet-sync-confirm");

    let landed = false;
    scenario.backend.syncCapture = async () => {
      if (landed) return;
      landed = true;
      await scenario.backend.seedCalendarRide({
        key: rideKey(4),
        dateKey: today,
        name: "Synthetic evening ride",
        movingS: 2_400,
        distanceM: 20_000,
      });
    };
    held.arm();
    scenario.backend.setSyncClock(Date.parse(`${isoDay(today)}T18:00:00.000Z`));
    await confirm.getByRole("button", { name: "Set 288 W in intervals.icu" }).click();
    await expect(sheet.getByRole("status")).toContainText(
      "Your FTP in intervals.icu is now 288 W.",
    );
    await held.requested.promise;
    const chip = page.locator("[data-sync-chip]");
    await expect(chip).toHaveAttribute("data-status", "syncing");
    await snap(scenario, "quiet-sync-running");

    const dropped = await page.evaluate(dropCoachSockets);
    expect(dropped).toBeGreaterThan(0);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect
      .poll(() => page.evaluate(trackedSocketCount), {
        message: "The window opened a new connection to the coach once the athlete came back to it",
      })
      .toBeGreaterThan(dropped);
    held.release();
    await expect.poll(() => landed, { message: "The coach finished the sync" }).toBe(true);

    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(
      activities.locator(`[data-ride-id="${rideKey(4)}"]`),
      "Activity review shows the ride the finished sync brought, without the athlete pressing anything",
    ).toBeVisible({ timeout: 10_000 });
    await expect(chip).not.toHaveAttribute("data-status", "syncing");
    await expect(page.getByText("Sync needs attention")).toHaveCount(0);
    expect(held.calls, "The window asked the coach for the sync again").toBe(2);
    await snap(scenario, "quiet-sync-caught-up");
  } finally {
    await close(scenario);
  }
});
