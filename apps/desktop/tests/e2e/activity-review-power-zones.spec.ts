import { expect, test } from "@playwright/test";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { close, isoDay, launch, rideKey, snap, type Scenario } from "../helpers/calendar-app.js";

const TODAY = 19980401;
const ZONED = rideKey(71);
const UNZONED = rideKey(72);
const WIDTHS = [1180, 760] as const;

function streams(seconds: number, watts: number | null, heartRate: number) {
  const time = Array.from({ length: seconds }, (_, at) => at);
  return { time, watts: time.map(() => watts), heartrate: time.map(() => heartRate) };
}

async function seed(backend: PlanCreationBackend): Promise<string> {
  backend.setCivilDate(isoDay(TODAY));
  await backend.seedCalendarRide({
    key: ZONED,
    dateKey: 19980331,
    name: "Café ride",
    movingS: 3_300,
    distanceM: 24_000,
    averageWatts: 176,
    averageHeartRate: 128,
    load: 41,
    rpe: 3,
    icu: {
      ftp: 282,
      weightedWatts: 184,
      streams: streams(3_300, 176, 128),
      zoneTimes: [
        { id: "Z1", secs: 600 },
        { id: "Z2", secs: 2_100 },
        { id: "Z3", secs: 400 },
        { id: "Z4", secs: 120 },
        { id: "Z5", secs: 50 },
        { id: "Z6", secs: 20 },
        { id: "Z7", secs: 10 },
        { id: "SS", secs: 300 },
      ],
    },
  });
  await backend.seedCalendarRide({
    key: UNZONED,
    dateKey: 19980330,
    name: "Commute",
    movingS: 1_800,
    distanceM: 9_000,
    averageHeartRate: 118,
    icu: { ftp: 282, streams: streams(1_800, null, 118) },
  });
  backend.icuFtp.settings = {
    id: 77,
    ftp: 268,
    indoorFtp: null,
    updated: "1998-02-01T08:00:00.120+00:00",
  };
  await backend.syncFtp();
  backend.icuFtp.settings = {
    id: 77,
    ftp: 282,
    indoorFtp: null,
    updated: "1998-03-12T18:02:00.345+00:00",
  };
  await backend.syncFtp();
  backend.verdictReplies.push(
    "An easy 55-minute ride, almost two thirds of it in Zone 2.",
    "A short, easy commute with no power meter.",
  );
  await backend.recordSuccessfulSync(Date.parse(`${isoDay(TODAY)}T06:00:00Z`));
  return isoDay(TODAY);
}

async function open(scenario: Scenario, key: string) {
  const page = scenario.page;
  await page
    .getByRole("navigation", { name: "Activities" })
    .locator(`[data-ride-id="${key}"]`)
    .click();
  await expect(page.locator(`[data-ride-detail="${key}"]`)).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Coach’s verdict" }).locator("[data-verdict-meta]"),
  ).toBeVisible({ timeout: 15_000 });
}

async function layout(scenario: Scenario) {
  return scenario.page.locator(`[data-ride-detail="${ZONED}"]`).evaluate((detail) => {
    const scroller = detail.closest("[data-page-scroll]");
    const zones = detail.querySelector("[data-power-zones]");
    const ftp = detail.querySelector("[data-ride-ftp]");
    if (scroller === null || zones === null || ftp === null) {
      throw new TypeError("The ride has no page scroller, zones card or FTP line");
    }
    const pane = scroller.getBoundingClientRect();
    const card = zones.getBoundingClientRect();
    const within = (box: DOMRect, outer: DOMRect) =>
      box.left >= outer.left - 1 && box.right <= outer.right + 1;
    const cut = [
      ...[zones, ftp, ...ftp.children].filter(
        (part) => !within(part.getBoundingClientRect(), pane),
      ),
      ...[...zones.querySelectorAll("li, [data-power-zone]")].filter(
        (part) => !within(part.getBoundingClientRect(), card),
      ),
    ].map((part) => part.textContent ?? part.tagName);
    const order = [
      ...detail.querySelectorAll(
        "[data-coach-verdict], [data-power-zones], [data-ride-ftp], [data-ride-note]",
      ),
    ].map((part) =>
      part.hasAttribute("data-power-zones")
        ? "zones"
        : part.hasAttribute("data-ride-ftp")
          ? "ftp"
          : part.hasAttribute("data-ride-note")
            ? "note"
            : "verdict",
    );
    const bar = zones.querySelector('[role="img"]')?.getBoundingClientRect().width ?? 0;
    const segments = [...zones.querySelectorAll("[data-power-zone]")].reduce(
      (sum, segment) => sum + segment.getBoundingClientRect().width,
      0,
    );
    return {
      cut,
      order,
      paneSideways: scroller.scrollWidth - scroller.clientWidth,
      pageSideways: document.documentElement.scrollWidth - window.innerWidth,
      barFilled: bar > 0 && Math.abs(bar - segments) <= 1,
    };
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`shows a ride's time in power zones, its minutes and the FTP the zones use, at 1180 and 760 wide (${theme})`, async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, seed, theme);
    try {
      const page = scenario.page;
      await page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: "Activity review", exact: true })
        .click();
      await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
      for (const width of WIDTHS) {
        await scenario.fixture.setViewport(width, 900);
        await open(scenario, ZONED);
        await snap(scenario, `ride-power-zones-${width}-${theme}`);
        const zones = page.getByRole("region", { name: "Time in power zones" });
        await expect(zones, "the ride shows no time in power zones").toBeVisible();
        await expect(zones.getByRole("img")).toHaveAttribute(
          "aria-label",
          "Zone 1 18 percent, Zone 2 64 percent, Zone 3 12 percent, Zone 4 and above 6 percent",
        );
        await expect(zones.getByRole("listitem")).toHaveText([
          "Zone 1 · 10 min",
          "Zone 2 · 35 min",
          "Zone 3 · 7 min",
          "Zone 4 and above · 3 min",
        ]);
        const ftp = page.locator("[data-ride-ftp]");
        await expect(ftp).toContainText(
          "Zones use FTP 282 W, set by you in intervals.icu on 12 Mar.",
        );
        await expect(ftp.getByRole("button", { name: "FTP history" })).toBeVisible();
        await snap(scenario, `ride-power-zones-card-${width}-${theme}`, zones);
        expect(await layout(scenario)).toEqual({
          cut: [],
          order: ["verdict", "zones", "ftp", "note"],
          paneSideways: 0,
          pageSideways: 0,
          barFilled: true,
        });
      }
      await scenario.fixture.setViewport(WIDTHS[0], 900);
      await open(scenario, UNZONED);
      await expect(page.getByRole("region", { name: "Time in power zones" })).toHaveCount(0);
      await expect(page.locator("[data-ride-ftp]")).toContainText(
        "FTP 282 W, set by you in intervals.icu on 12 Mar.",
      );
      await expect(page.locator("[data-ride-ftp]")).not.toContainText("Zones use");
      await snap(scenario, `ride-power-zones-no-power-1180-${theme}`);
    } finally {
      await close(scenario);
    }
  });
}
