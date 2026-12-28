import { expect, type Locator, type Page } from "@playwright/test";
import { realCoachAppTest } from "../helpers/real-coach-app.js";
import {
  CALCULATED_LAP_TABLE,
  EVERY_FIELD_INTERVALS,
  EVERY_FIELD_INTERVAL_TABLE,
  EVERY_FIELD_LAPS,
  EVERY_FIELD_LAP_TABLE,
  SYNCED_INTERVAL_TABLE,
  type ShownTable,
} from "../helpers/ride-laps-every-field.js";
import {
  HEAD_UNIT_MAKER,
  INTERVALS_ICU_MAKER,
  intervalsActivity,
  intervalsAnswer,
  landRideSyncedFromIntervals,
  rideFit,
  type FixtureRide,
  type IntervalStretch,
  type Stretch,
} from "../helpers/ride-laps-fixture.js";
import { signInToIntervals, WorkoutCalendarFake } from "../helpers/workout-calendar-fake.js";

const DAY_MS = 86_400_000;
const RIDE: FixtureRide = {
  id: "i1998033",
  start: `${new Date(Date.now() - DAY_MS).toISOString().slice(0, 10)}T06:00:00Z`,
  name: "Sweet spot 3 x 5",
};

function repeated<Row>(rows: readonly Row[], count: number): Row[] {
  return Array.from({ length: count }, (_, index) => rows[index % rows.length] as Row);
}

interface Scenario {
  readonly deviceFile:
    | "laps"
    | "laps-without-numbers"
    | "no-laps"
    | "none"
    | "broken-once"
    | "held";
  readonly deviceLaps: readonly Stretch[];
  readonly intervals: readonly IntervalStretch[];
  readonly syncedLaps: readonly Stretch[];
}

const USUAL: Scenario = {
  deviceFile: "laps",
  deviceLaps: EVERY_FIELD_LAPS,
  intervals: EVERY_FIELD_INTERVALS,
  syncedLaps: EVERY_FIELD_INTERVALS,
};

const SHOWS_EVERY_FIELD =
  "the ride page shows every field of each lap and each interval, power and heart rate first";
const SHOWS_WORKED_OUT =
  "the ride page shows what intervals.icu works out for each interval, from zone range to strain score";
const SYNCED_COPY =
  "without intervals.icu the ride page shows the intervals it synced and offers a retry for the laps";
const RETRIES = "laps that did not load can be read again from the ride page";
const CALCULATES = "the ride page marks lap numbers it calculated when the device recorded none";
const LONG = "the ride page shows the first 10 rows of a long table until the athlete asks for all";
const NOTHING = "the ride page says why a ride has no laps and no intervals";
const NO_LAPS = "the ride page says when the device recorded no laps";
const LOADING = "the ride page says each table is loading while it is read";

const SCENARIOS: Readonly<Record<string, Scenario>> = {
  [RETRIES]: { ...USUAL, deviceFile: "broken-once" },
  [CALCULATES]: { ...USUAL, deviceFile: "laps-without-numbers", syncedLaps: EVERY_FIELD_LAPS },
  [LONG]: {
    deviceFile: "laps-without-numbers",
    deviceLaps: repeated(EVERY_FIELD_LAPS, 14),
    intervals: repeated(EVERY_FIELD_INTERVALS, 24),
    syncedLaps: repeated(EVERY_FIELD_LAPS, 14),
  },
  [NOTHING]: { ...USUAL, deviceFile: "none", intervals: [] },
  [NO_LAPS]: { ...USUAL, deviceFile: "no-laps" },
  [LOADING]: { ...USUAL, deviceFile: "held" },
};

let calendar: WorkoutCalendarFake;
let fileAnswers = 0;
let releaseFile: () => void = () => undefined;

const test = realCoachAppTest({
  timezone: "UTC",
  reply: () => "Noted.",
  prepareHome: async (home) => {
    const scenario = SCENARIOS[test.info().title] ?? USUAL;
    const activity = intervalsActivity(RIDE, scenario.deviceLaps);
    const deviceFile = rideFit(
      RIDE,
      HEAD_UNIT_MAKER,
      scenario.deviceFile === "no-laps" ? [] : scenario.deviceLaps,
      { lapNumbers: scenario.deviceFile !== "laps-without-numbers" },
    );
    const held = new Promise<void>((resolve) => (releaseFile = resolve));
    fileAnswers = 0;
    calendar = new WorkoutCalendarFake();
    await calendar.prepare(home);
    calendar.serve(/^\/api\/v1\/athlete\/[^/]+\/activities$/u, () => [activity]);
    calendar.serve(new RegExp(`^/api/v1/activity/${RIDE.id}$`, "u"), () => activity);
    calendar.serve(new RegExp(`^/api/v1/activity/${RIDE.id}/file$`, "u"), () => {
      fileAnswers += 1;
      if (scenario.deviceFile === "none") return undefined;
      if (scenario.deviceFile === "broken-once" && fileAnswers === 1) return { error: "busy" };
      if (scenario.deviceFile === "held") return held.then(() => deviceFile);
      return deviceFile;
    });
    calendar.serve(new RegExp(`^/api/v1/activity/${RIDE.id}/intervals$`, "u"), () =>
      intervalsAnswer(RIDE, scenario.intervals),
    );
    await landRideSyncedFromIntervals(
      home,
      activity,
      rideFit(RIDE, INTERVALS_ICU_MAKER, scenario.syncedLaps),
    );
  },
  launch: () => calendar.launch(),
});

test.afterEach(async () => {
  releaseFile();
  await calendar.stop();
});

async function openRide(page: Page): Promise<Locator> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
  await page.locator("[data-ride-id]").first().click();
  const detail = page.locator("[data-ride-detail]");
  await expect(detail.getByRole("heading", { name: RIDE.name })).toBeVisible();
  return detail;
}

async function shownTable(section: Locator): Promise<ShownTable> {
  await expect(section.locator("tbody tr")).not.toHaveCount(0, { timeout: 20_000 });
  return section.locator("table").evaluate((table) => ({
    columns: [...table.querySelectorAll("thead th[data-column]")].map(
      (cell) => cell.getAttribute("data-column") ?? "",
    ),
    rows: [...table.querySelectorAll("tbody tr")].map((row) =>
      [...row.querySelectorAll("td")].map((cell) => {
        const shown = cell.cloneNode(true) as HTMLElement;
        for (const hidden of shown.querySelectorAll(".sr-only")) hidden.remove();
        return (shown.textContent ?? "").trim();
      }),
    ),
  }));
}

test(SHOWS_EVERY_FIELD, async ({ app }) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);

  const detail = await openRide(app.page);
  const laps = detail.locator('[data-ride-rows="laps"]');
  const intervals = detail.locator('[data-ride-rows="intervals"]');

  expect(await shownTable(laps), "every field the head unit wrote for each lap").toEqual(
    EVERY_FIELD_LAP_TABLE,
  );
  await expect(laps.locator("[data-ride-rows-source]")).toHaveText("From your device’s ride file");
  expect(await shownTable(intervals), "every field intervals.icu holds for each interval").toEqual(
    EVERY_FIELD_INTERVAL_TABLE,
  );
  await expect(intervals.locator("[data-ride-rows-source]")).toHaveText("From intervals.icu");
  await expect(detail.getByText("Best efforts", { exact: true })).toBeVisible();
  await expect(detail.getByText("Laps and best efforts")).toHaveCount(0);

  await app.page.setViewportSize({ width: 760, height: 820 });
  for (const section of [laps, intervals]) {
    await section.scrollIntoViewIfNeeded();
    const card = await section.locator("[data-ride-rows-scroller]").boundingBox();
    const heartRate = await section.locator('th[data-column="avgHeartRateBpm"]').boundingBox();
    expect(
      (heartRate?.x ?? 0) + (heartRate?.width ?? Infinity),
      "power and heart rate show without scrolling in a narrow window",
    ).toBeLessThanOrEqual((card?.x ?? 0) + (card?.width ?? 0));
  }
});

const WORKED_OUT: readonly (readonly [column: string, heading: string, firstInterval: string])[] = [
  ["maxPowerToWeightWkg", "Max power to weightW/kg", "4.3"],
  ["powerZoneFromW", "Power zone fromW", "147"],
  ["powerZoneToW", "Power zone toW", "199"],
  ["powerVariabilityPct", "5 s power variability%", "1.8"],
  ["decouplingPct", "Decoupling%", "-3.2"],
  ["strainScore", "Strain score", "9.8"],
  ["strainFromCp", "Strain from CP", "9.6"],
  ["strainFromWPrime", "Strain from W′", "0.2"],
  ["strainFromPMax", "Strain from Pmax", "0.0"],
  ["avgGradePct", "Avg grade%", "0.4"],
  ["leftBalancePct", "Left leg%", "51"],
  ["avgStrideM", "Avg stridem", "2.92"],
  ["avgStepLengthM", "Avg step lengthm", "2.92"],
];

test(SHOWS_WORKED_OUT, async ({ app }) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);

  const detail = await openRide(app.page);
  const intervals = detail.locator('[data-ride-rows="intervals"]');
  const table = await shownTable(intervals);
  await intervals.scrollIntoViewIfNeeded();

  for (const [column, heading, firstInterval] of WORKED_OUT) {
    const head = intervals.locator(`th[data-column="${column}"]`);
    await expect(head, `the ${column} column is on the page`).toHaveCount(1);
    await head.scrollIntoViewIfNeeded();
    await expect(head, `${column} is named with its unit`).toHaveText(heading);
    await expect(head).toBeInViewport();
    expect(table.rows[0]?.[table.columns.indexOf(column)], `${column} of the first interval`).toBe(
      firstInterval,
    );
    await app.page.waitForTimeout(350);
  }
});

test(SYNCED_COPY, async ({ app }) => {
  await app.onboard();

  const detail = await openRide(app.page);
  const laps = detail.locator('[data-ride-rows="laps"]');
  const intervals = detail.locator('[data-ride-rows="intervals"]');

  await expect(laps.locator('[data-ride-rows-state="not-read"]')).toContainText(
    "The laps did not load from your ride file.",
  );
  await expect(laps.getByRole("button", { name: "Retry" })).toBeEnabled();
  await intervals.scrollIntoViewIfNeeded();
  await intervals.locator('th[data-column="leftBalancePct"]').scrollIntoViewIfNeeded();
  await app.page.waitForTimeout(700);
  expect(
    await shownTable(intervals),
    "the synced intervals show grade in percent and the left leg's share",
  ).toEqual(SYNCED_INTERVAL_TABLE);
  await expect(intervals.locator("[data-ride-rows-source]")).toHaveText(
    "From intervals.icu, as last synced",
  );
});

test(RETRIES, async ({ app }) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);

  const detail = await openRide(app.page);
  const laps = detail.locator('[data-ride-rows="laps"]');
  await expect(laps.locator('[data-ride-rows-state="not-read"]')).toBeVisible({ timeout: 20_000 });

  await laps.getByRole("button", { name: "Retry" }).click();

  expect(await shownTable(laps)).toEqual(EVERY_FIELD_LAP_TABLE);
});

test(CALCULATES, async ({ app }) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);

  const detail = await openRide(app.page);
  const laps = detail.locator('[data-ride-rows="laps"]');

  expect(await shownTable(laps)).toEqual(CALCULATED_LAP_TABLE);
  await expect(laps.locator("[data-calculated]")).toHaveCount(EVERY_FIELD_LAPS.length * 4);
  await expect(laps.locator("[data-ride-rows-calculated]")).toContainText(
    "* Calculated from this ride’s recording.",
  );
  await laps.getByRole("button", { name: "How these are calculated" }).click();
  await expect(
    app.page.getByText("Average power counts every second of the lap, including zeros."),
  ).toBeVisible();
  await expect(detail.locator('[data-ride-rows="intervals"] [data-calculated]')).toHaveCount(0);
});

test(LONG, async ({ app }) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);

  const detail = await openRide(app.page);
  const laps = detail.locator('[data-ride-rows="laps"]');
  const intervals = detail.locator('[data-ride-rows="intervals"]');

  await expect(laps.locator("tbody tr")).toHaveCount(10, { timeout: 20_000 });
  await expect(intervals.locator("tbody tr")).toHaveCount(10);

  const showAll = laps.getByRole("button", { name: "Show all 14 laps" });
  await showAll.focus();
  await app.page.keyboard.press("Enter");
  await expect(laps.locator("tbody tr")).toHaveCount(14);
  await expect(laps.getByRole("button", { name: "Show first 10" })).toBeFocused();
  await expect(laps.locator("[data-ride-rows-calculated]")).toBeVisible();

  await intervals.getByRole("button", { name: "Show all 24 intervals" }).click();
  await expect(intervals.locator("tbody tr")).toHaveCount(24);
  await intervals.getByRole("button", { name: "Show first 10" }).click();
  await expect(intervals.locator("tbody tr")).toHaveCount(10);
});

test(NOTHING, async ({ app }) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);

  const detail = await openRide(app.page);

  await expect(
    detail.locator('[data-ride-rows="laps"] [data-ride-rows-state="no-file"]'),
  ).toHaveText("This ride has no device file, so it has no laps.", { timeout: 20_000 });
  await expect(
    detail.locator('[data-ride-rows="intervals"] [data-ride-rows-state="not-recorded"]'),
  ).toHaveText("intervals.icu has no intervals for this ride.");
});

test(NO_LAPS, async ({ app }) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);

  const detail = await openRide(app.page);

  await expect(
    detail.locator('[data-ride-rows="laps"] [data-ride-rows-state="not-recorded"]'),
  ).toHaveText("Your device recorded no laps on this ride.", { timeout: 20_000 });
  expect(await shownTable(detail.locator('[data-ride-rows="intervals"]'))).toEqual(
    EVERY_FIELD_INTERVAL_TABLE,
  );
});

test(LOADING, async ({ app }) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);

  const detail = await openRide(app.page);
  const laps = detail.locator('[data-ride-rows="laps"]');
  const intervals = detail.locator('[data-ride-rows="intervals"]');

  await expect(laps.locator('[data-ride-rows-state="loading"]')).toHaveText("Loading laps…");
  await expect(intervals.locator('[data-ride-rows-state="loading"]')).toHaveText(
    "Loading intervals…",
  );

  releaseFile();

  expect(await shownTable(laps)).toEqual(EVERY_FIELD_LAP_TABLE);
  expect(await shownTable(intervals)).toEqual(EVERY_FIELD_INTERVAL_TABLE);
});
