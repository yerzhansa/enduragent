import { expect, test, type Locator } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { close, isoDay, launch, rideKey, snap, type Scenario } from "../helpers/calendar-app.js";
import { recordScreencast } from "../helpers/screencast.js";

const FTP = 268;
const WATCH_MS = 3_000;

type Step = {
  readonly part: "warm-up" | "main" | "interval" | "recovery" | "cool-down";
  readonly seconds: number;
  readonly target:
    | { readonly kind: "steady"; readonly percent: number }
    | { readonly kind: "range"; readonly low: number; readonly high: number }
    | { readonly kind: "ramp"; readonly from: number; readonly to: number };
};

function content(
  zone: "endurance" | "sweet-spot",
  load: number,
  blocks: readonly (
    | { readonly kind: "step"; readonly step: Step }
    | { readonly kind: "repeat"; readonly times: number; readonly steps: readonly [Step, Step] }
  )[],
) {
  return {
    version: 1,
    zone,
    load,
    why: zone === "endurance" ? "endurance" : "sustained-power",
    blocks,
  };
}

function threshold(shape: {
  readonly load: number;
  readonly reps: number;
  readonly workS: number;
  readonly restS: number;
  readonly warmUp: Step;
  readonly coolDownS: number;
}) {
  const { reps, workS, restS, warmUp, coolDownS } = shape;
  return content("sweet-spot", shape.load, [
    { kind: "step", step: warmUp },
    {
      kind: "repeat",
      times: reps,
      steps: [
        { part: "interval", seconds: workS, target: { kind: "range", low: 94, high: 99 } },
        { part: "recovery", seconds: restS, target: { kind: "steady", percent: 50 } },
      ],
    },
    {
      kind: "step",
      step: { part: "cool-down", seconds: coolDownS, target: { kind: "steady", percent: 45 } },
    },
  ]);
}

const THRESHOLD_4X8 = threshold({
  load: 104,
  reps: 4,
  workS: 480,
  restS: 240,
  warmUp: { part: "warm-up", seconds: 1_200, target: { kind: "ramp", from: 55, to: 75 } },
  coolDownS: 720,
});
const THRESHOLD_5X5 = threshold({
  load: 70,
  reps: 5,
  workS: 300,
  restS: 180,
  warmUp: { part: "warm-up", seconds: 600, target: { kind: "range", low: 45, high: 65 } },
  coolDownS: 600,
});
const LONG_ENDURANCE = content("endurance", 120, [
  {
    kind: "step",
    step: { part: "warm-up", seconds: 600, target: { kind: "range", low: 45, high: 65 } },
  },
  {
    kind: "step",
    step: { part: "main", seconds: 7_800, target: { kind: "range", low: 56, high: 75 } },
  },
  {
    kind: "step",
    step: { part: "cool-down", seconds: 600, target: { kind: "steady", percent: 45 } },
  },
]);

interface Lap {
  readonly seconds: number;
  readonly watts: number | ((offsetS: number) => number | null) | null;
}

function laps(list: readonly Lap[]) {
  const time: number[] = [];
  const watts: (number | null)[] = [];
  let at = 0;
  for (const lap of list) {
    for (let offset = 0; offset < lap.seconds; offset += 1) {
      time.push(at + offset);
      watts.push(typeof lap.watts === "function" ? lap.watts(offset) : lap.watts);
    }
    at += lap.seconds;
  }
  return { laps: list.map((lap) => lap.seconds), streams: { time, watts } };
}

const warmUpRamp = (offset: number) => Math.round(141 + (70 * offset) / 1_199);

const FITS = laps([
  { seconds: 1_200, watts: warmUpRamp },
  { seconds: 480, watts: 258 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 261 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 263 },
  { seconds: 240, watts: 148 },
  { seconds: 370, watts: 255 },
  { seconds: 660, watts: 131 },
]);
const ALL_FOUR = laps([
  { seconds: 1_200, watts: warmUpRamp },
  { seconds: 480, watts: 258 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 261 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 263 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 255 },
  { seconds: 660, watts: 131 },
]);
const DONT_FIT = laps([
  { seconds: 300, watts: 150 },
  { seconds: 1_800, watts: 230 },
  { seconds: 2_520, watts: 180 },
]);
const OFF_PLAN = laps([
  { seconds: 600, watts: 150 },
  { seconds: 300, watts: 259 },
  { seconds: 180, watts: 148 },
  { seconds: 300, watts: 262 },
  { seconds: 180, watts: 148 },
  { seconds: 380, watts: 262 },
  { seconds: 180, watts: 148 },
  { seconds: 260, watts: 236 },
]);
const POWER_DROPOUT = laps([
  { seconds: 1_200, watts: warmUpRamp },
  { seconds: 480, watts: 258 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: (offset) => (offset < 120 ? null : 261) },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 263 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 255 },
  { seconds: 660, watts: 131 },
]);
const HEART_RATE_ONLY = laps([
  { seconds: 600, watts: null },
  { seconds: 7_440, watts: null },
  { seconds: 600, watts: null },
]);

function withoutPower(seconds: number, heartRate: number | null) {
  const time = Array.from({ length: seconds }, (_, at) => at);
  return {
    time,
    watts: time.map(() => null),
    ...(heartRate === null ? {} : { heartrate: time.map(() => heartRate) }),
  };
}

const MAIN_ROWS = [
  ["Planned against done", "Planned", "Done", "Difference"],
  ["Warm-up", "20 min, 147 → 201 W", "20 min, 176 W", "As planned"],
  ["Reps 1 to 3", "8 min at 252–265 W", "8 min at 258, 261, 263 W", "As planned"],
  ["Rep 4", "8 min at 252–265 W", "6 min 10 s at 255 W", "1 min 50 s short"],
  ["Recoveries", "3 × 4 min easy", "3 × 4 min, 148 W", "As planned"],
  ["Cool-down", "16 min easy", "11 min, 131 W", "5 min short"],
  ["Whole ride", "1h 20m · Load 104", "1h 14m · Load 96", "6 min short"],
];

interface Seeded {
  readonly key: string;
  readonly dateKey: number;
  readonly external: string;
}

type RideName =
  | "fits"
  | "dontFit"
  | "unknownFtp"
  | "offPlan"
  | "heartRate"
  | "noLaps"
  | "failed"
  | "noFile"
  | "noOriginalFile"
  | "noPower"
  | "averagePowerOnly"
  | "noZones";

type SeedOptions = Omit<
  Parameters<PlanCreationBackend["seedCalendarRide"]>[0],
  "key" | "dateKey" | "match"
>;

const RIDES: readonly {
  readonly name: RideName;
  readonly content: ReturnType<typeof content>;
  readonly minutes: number;
  readonly ride: SeedOptions;
}[] = [
  {
    name: "fits",
    content: THRESHOLD_4X8,
    minutes: 80,
    ride: {
      name: "Threshold 4×8",
      movingS: 4_440,
      distanceM: 38_200,
      averageWatts: 214,
      averageHeartRate: 152,
      load: 96,
      rpe: 7,
      file: { laps: FITS.laps },
      icu: { ftp: FTP, weightedWatts: 229, streams: FITS.streams },
    },
  },
  {
    name: "dontFit",
    content: THRESHOLD_4X8,
    minutes: 80,
    ride: {
      name: "Threshold with long laps",
      movingS: 4_620,
      distanceM: 39_000,
      averageWatts: 205,
      load: 99,
      file: { laps: DONT_FIT.laps },
      icu: { ftp: FTP, weightedWatts: 221, streams: DONT_FIT.streams },
    },
  },
  {
    name: "unknownFtp",
    content: THRESHOLD_4X8,
    minutes: 80,
    ride: {
      name: "Threshold, no FTP",
      movingS: 4_620,
      distanceM: 38_900,
      averageWatts: 212,
      load: 99,
      file: { laps: ALL_FOUR.laps },
      icu: { weightedWatts: 226, streams: ALL_FOUR.streams },
    },
  },
  {
    name: "offPlan",
    content: THRESHOLD_5X5,
    minutes: 60,
    ride: {
      name: "Threshold 5×5",
      movingS: 2_400,
      distanceM: 19_000,
      averageWatts: 198,
      load: 45,
      file: { laps: OFF_PLAN.laps },
      icu: { ftp: FTP, weightedWatts: 214, streams: OFF_PLAN.streams },
    },
  },
  {
    name: "heartRate",
    content: LONG_ENDURANCE,
    minutes: 150,
    ride: {
      name: "Long endurance",
      movingS: 8_640,
      distanceM: 64_000,
      averageHeartRate: 138,
      load: 110,
      file: { laps: HEART_RATE_ONLY.laps },
      icu: {
        ftp: FTP,
        heartRateZoneSeconds: [1_700, 6_048, 892],
        streams: withoutPower(8_640, 138),
      },
    },
  },
  {
    name: "noLaps",
    content: THRESHOLD_4X8,
    minutes: 80,
    ride: {
      name: "Threshold, file without laps",
      movingS: 4_390,
      distanceM: 37_800,
      averageWatts: 210,
      load: 95,
      file: { laps: [] },
      icu: { ftp: FTP, weightedWatts: 225, streams: FITS.streams },
    },
  },
  {
    name: "failed",
    content: THRESHOLD_4X8,
    minutes: 80,
    ride: {
      name: "Threshold, file not downloaded",
      movingS: 4_440,
      distanceM: 38_200,
      averageWatts: 214,
      load: 96,
      file: { laps: FITS.laps, fails: true },
      icu: { ftp: FTP, weightedWatts: 229, streams: FITS.streams },
    },
  },
  {
    name: "noFile",
    content: THRESHOLD_4X8,
    minutes: 80,
    ride: {
      name: "Typed-in ride",
      movingS: 4_200,
      distanceM: 36_000,
      averageWatts: 200,
      load: 90,
      source: "MANUAL",
      file: { laps: null },
      icu: { ftp: FTP },
    },
  },
  {
    name: "noOriginalFile",
    content: THRESHOLD_4X8,
    minutes: 80,
    ride: {
      name: "Threshold, no original file",
      movingS: 4_440,
      distanceM: 38_200,
      averageWatts: 214,
      load: 96,
      file: { laps: null, held: true },
      icu: { ftp: FTP, weightedWatts: 229, streams: FITS.streams },
    },
  },
  {
    name: "noPower",
    content: THRESHOLD_4X8,
    minutes: 80,
    ride: {
      name: "Threshold, no power or heart rate",
      movingS: 4_440,
      distanceM: 38_200,
      file: { laps: FITS.laps },
      icu: { ftp: FTP, streams: withoutPower(4_440, null) },
    },
  },
  {
    name: "averagePowerOnly",
    content: THRESHOLD_4X8,
    minutes: 80,
    ride: {
      name: "Threshold, average power only",
      movingS: 4_440,
      distanceM: 38_200,
      averageWatts: 214,
      averageHeartRate: 152,
      load: 96,
      file: { laps: FITS.laps },
      icu: {
        ftp: FTP,
        heartRateZoneSeconds: [600, 1_400, 1_740, 700],
        streams: withoutPower(4_440, 152),
      },
    },
  },
  {
    name: "noZones",
    content: THRESHOLD_4X8,
    minutes: 80,
    ride: {
      name: "Threshold, heart rate without zones",
      movingS: 4_440,
      distanceM: 38_200,
      averageHeartRate: 151,
      load: 92,
      file: { laps: FITS.laps },
      icu: { ftp: FTP, streams: withoutPower(4_440, 151) },
    },
  },
];

async function workoutDays(backend: PlanCreationBackend) {
  const seed = await backend.seedActiveTraining();
  const planId = seed.planId;
  if (planId === null) throw new TypeError("Training Plan was not activated");
  await backend.calendarIdle();
  const workouts = (await backend.physicalWorkouts(planId))
    .flatMap((workout) =>
      workout.dateKey === null ? [] : [{ ...workout, dateKey: workout.dateKey }],
    )
    .sort((left, right) => left.dateKey - right.dateKey || left.id.localeCompare(right.id))
    .filter((workout, index, sorted) => sorted[index - 1]?.dateKey !== workout.dateKey);
  return { planId, workouts };
}

async function seedRides(
  backend: PlanCreationBackend,
): Promise<{ readonly today: string; readonly rides: ReadonlyMap<RideName, Seeded> }> {
  const { planId, workouts } = await workoutDays(backend);
  const last = workouts[RIDES.length - 1];
  if (last === undefined) throw new TypeError("Training Plan has too few workout days");
  const today = addCivilDays(last.dateKey, 1);
  backend.setCivilDate(isoDay(today));
  const rides = new Map<RideName, Seeded>();
  for (const [index, planned] of RIDES.entries()) {
    const workout = workouts[index];
    if (workout === undefined) throw new TypeError("Training Plan has too few workout days");
    await backend.setWorkoutContent(workout.id, planned.content, planned.minutes);
    const key = rideKey(30 + index);
    await backend.seedCalendarRide({
      ...planned.ride,
      key,
      dateKey: workout.dateKey,
      match: { planId, planWorkoutId: workout.id, decision: "confirmed" },
    });
    rides.set(planned.name, {
      key,
      dateKey: workout.dateKey,
      external: `i${key.slice(0, 6)}${workout.dateKey}`,
    });
  }
  await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
  return { today: isoDay(today), rides };
}

async function openActivityReview(scenario: Scenario) {
  await scenario.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(scenario.page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

async function select(scenario: Scenario, ride: Seeded) {
  await scenario.page
    .getByRole("navigation", { name: "Activities" })
    .locator(`[data-ride-id="${ride.key}"]`)
    .click();
  await expect(scenario.page.locator(`[data-ride-detail="${ride.key}"]`)).toBeVisible();
}

async function seenWhileOpening(scenario: Scenario, ride: Seeded) {
  await scenario.page.evaluate(
    ({ key, watchMs }) => {
      const seen = { table: false, reading: false, targets: false };
      const look = () => {
        const shown = document.querySelector(`[data-ride-detail="${key}"]`);
        if (shown === null) return;
        seen.table ||= shown.querySelector("[data-planned-done]") !== null;
        seen.reading ||= shown.querySelector('[data-planned-done-line="reading"]') !== null;
        seen.targets ||= (shown.querySelector("[data-ride-ftp]")?.textContent ?? "").includes(
          "Targets use",
        );
      };
      const observer = new MutationObserver(look);
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      Reflect.set(
        window,
        "seenWhileOpening",
        new Promise((resolve) => {
          setTimeout(() => {
            observer.disconnect();
            look();
            resolve(seen);
          }, watchMs);
        }),
      );
    },
    { key: ride.key, watchMs: WATCH_MS },
  );
  await select(scenario, ride);
  return scenario.page.evaluate(() => Reflect.get(window, "seenWhileOpening"));
}

function table(scenario: Scenario): Locator {
  return scenario.page.getByRole("table", { name: "Planned against done" });
}

async function rows(scenario: Scenario): Promise<string[][]> {
  const found = await table(scenario).getByRole("row").all();
  return Promise.all(
    found.map(async (row) =>
      (await row.locator("th, td").allInnerTexts()).map((text) =>
        text
          .replace(/\u2060/gu, "")
          .replace(/\s+/gu, " ")
          .trim(),
      ),
    ),
  );
}

async function valuesBrokenAcrossLines(scenario: Scenario): Promise<string[]> {
  return table(scenario).evaluate((element) => {
    const broken: string[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      for (const match of text.matchAll(/\d+(?:[\s\u2060]*[–→][\s\u2060]*\d+)?\s?(?:W|%)/gu)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
        if (lines.size > 1) broken.push(match[0]);
      }
    }
    return broken;
  });
}

async function expectRows(scenario: Scenario, expected: readonly (readonly string[])[]) {
  await expect.poll(() => rows(scenario), { timeout: 20_000 }).toEqual(expected);
}

function whole(planned: string, done: string, difference: string) {
  return [
    ["Planned against done", "Planned", "Done", "Difference"],
    ["Whole ride", planned, done, difference],
  ];
}

function detail(scenario: Scenario): Locator {
  return scenario.page.locator("[data-ride-detail]");
}

function lapsStatus(scenario: Scenario): Locator {
  return detail(scenario).getByRole("status").and(scenario.page.locator("[data-laps-status]"));
}

async function expectFtpWithoutTargets(scenario: Scenario) {
  const line = detail(scenario).locator("[data-ride-ftp]");
  await expect(line).toContainText("FTP 268 W from intervals.icu.");
  await expect(line).not.toContainText("Targets use");
  await expect(line.getByRole("button", { name: "FTP history" })).toBeVisible();
}

async function expectLengthOnly(scenario: Scenario, done: string, line: string) {
  await expect(detail(scenario).locator("[data-planned-done-line]")).toHaveText(line, {
    timeout: 20_000,
  });
  await expectRows(scenario, whole("1h 20m · Load 104", done, "6 min short"));
  await expect(detail(scenario).locator("[data-ride-chart]")).toHaveCount(0);
  await expect(table(scenario).getByText("As planned")).toHaveCount(0);
  await expectFtpWithoutTargets(scenario);
}

async function expectTimeChart(scenario: Scenario) {
  const figure = scenario.page.locator('[data-ride-chart="time"]');
  await expect(
    figure.getByRole("img", { name: "Chart: planned steps shaded with done power as a line." }),
  ).toBeVisible();
  await expect(figure.locator("strong")).toHaveText(
    "Planned steps and your power, by time from the start",
  );
  await expect(figure.locator("figcaption")).toHaveText(
    "Not lined up by lap, so a stop or a long warm-up shifts the line.",
  );
}

for (const theme of ["light", "dark"] as const) {
  test(`shows planned against done, the chart and eight facts for confirmed rides (${theme})`, async ({
    playwright,
  }) => {
    test.setTimeout(240_000);
    let seeded: ReadonlyMap<RideName, Seeded> = new Map();
    const scenario = await launch(
      playwright,
      async (backend) => {
        const result = await seedRides(backend);
        seeded = result.rides;
        return result.today;
      },
      theme,
    );
    try {
      const ride = (name: RideName): Seeded => {
        const found = seeded.get(name);
        if (found === undefined) throw new TypeError(`The ${name} ride was not seeded`);
        return found;
      };
      await scenario.fixture.setViewport(1180, 1900);
      await openActivityReview(scenario);
      const page = scenario.page;

      await select(scenario, ride("fits"));
      await expectRows(scenario, MAIN_ROWS);
      const chart = page.getByRole("img", {
        name: "Chart: planned steps shaded with done power as a line.",
      });
      await expect(chart).toBeVisible();
      await expect(detail(scenario)).toContainText("Planned steps and your power, lined up by lap");
      await expect(detail(scenario)).toContainText("1:50 short");
      await expect(detail(scenario)).toContainText(
        "Steps line up with your laps, so a long warm-up or a stop doesn’t shift the reps.",
      );
      await expect(detail(scenario)).toContainText("Targets use FTP 268 W from intervals.icu.");
      const facts = page.locator('dl[aria-label="Ride facts"]');
      await expect(facts.locator("dt")).toHaveText([
        "Riding time",
        "Distance",
        "Load",
        "Average power",
        "Weighted average power",
        "Average heart rate",
        "Perceived exertion",
        "Best efforts",
      ]);
      await expect(facts.locator("dd").nth(4)).toHaveText("229 W");
      await expect(facts.getByRole("link", { name: "Open in intervals.icu" })).toHaveAttribute(
        "href",
        `https://intervals.icu/activities/${ride("fits").external}`,
      );
      await expect(page.getByText(/Normalized power/u)).toHaveCount(0);
      expect(await valuesBrokenAcrossLines(scenario)).toEqual([]);
      await snap(scenario, `planned-vs-done-1-fits-${theme}`);

      await select(scenario, ride("offPlan"));
      await expectRows(scenario, [
        ["Planned against done", "Planned", "Done", "Difference"],
        ["Warm-up", "10 min, 121–174 W", "10 min, 150 W", "As planned"],
        ["Reps 1 and 2", "5 min at 252–265 W", "5 min at 259, 262 W", "As planned"],
        ["Rep 3", "5 min at 252–265 W", "6 min 20 s at 262 W", "1 min 20 s long"],
        ["Rep 4", "5 min at 252–265 W", "4 min 20 s at 236 W", "40 s short · 16 W below"],
        ["Rep 5", "5 min at 252–265 W", "Not done", "Not done"],
        ["Recoveries", "3 × 3 min easy", "3 × 3 min, 148 W", "As planned"],
        ["Recovery 4", "3 min easy", "Not done", "Not done"],
        ["Recovery 5", "3 min easy", "Not done", "Not done"],
        ["Cool-down", "10 min easy", "Not done", "Not done"],
        ["Whole ride", "1h 0m · Load 70", "40 min · Load 45", "20 min short"],
      ]);
      await expect(detail(scenario)).toContainText("+1:20");
      expect(await valuesBrokenAcrossLines(scenario)).toEqual([]);
      await snap(scenario, `planned-vs-done-2-difference-wording-${theme}`);

      await select(scenario, ride("dontFit"));
      await expectRows(scenario, whole("1h 20m · Load 104", "1h 17m · Load 99", "As planned"));
      await expect(detail(scenario)).toContainText(
        "Your laps don’t match the planned steps, so only the whole ride is compared.",
      );
      await expectTimeChart(scenario);
      await expect(detail(scenario)).not.toContainText("your power, lined up by lap");
      await snap(scenario, `planned-vs-done-3-laps-dont-fit-${theme}`);

      await select(scenario, ride("unknownFtp"));
      await expectRows(scenario, [
        ["Planned against done", "Planned", "Done", "Difference"],
        ["Warm-up", "20 min, 55 → 75%", "20 min, 176 W", "As planned"],
        ["Reps 1 to 4", "8 min at 94–99%", "8 min at 258, 261, 263, 255 W", "As planned"],
        ["Recoveries", "3 × 4 min easy", "3 × 4 min, 148 W", "As planned"],
        ["Cool-down", "16 min easy", "11 min, 131 W", "5 min short"],
        ["Whole ride", "1h 20m · Load 104", "1h 17m · Load 99", "As planned"],
      ]);
      await expect(chart).toHaveCount(0);
      await expect(detail(scenario)).toContainText("No FTP is known for this ride.");
      await snap(scenario, `planned-vs-done-4-unknown-ftp-${theme}`);

      await select(scenario, ride("heartRate"));
      const heartRate = page.getByRole("region", { name: "Heart rate, no power" });
      await expect(heartRate).toHaveText(
        "Heart rate, no powerPlanned: 2h 30m in Zone 2. Done: 2h 24m, 70% in heart-rate Zone 2.",
      );
      await expect(table(scenario)).toHaveCount(0);
      await expect(chart).toHaveCount(0);
      await expectFtpWithoutTargets(scenario);
      await snap(scenario, `planned-vs-done-5-heart-rate-only-${theme}`);

      await select(scenario, ride("noLaps"));
      await expectRows(
        scenario,
        whole("1h 20m · Load 104", "1h 13m · Load 95", "6 min 50 s short"),
      );
      await expect(detail(scenario)).toContainText(
        "No laps could be found in your file, so only the whole ride is compared.",
      );
      await expectTimeChart(scenario);
      await snap(scenario, `planned-vs-done-6-no-laps-${theme}`);

      await select(scenario, ride("failed"));
      await expect(detail(scenario).locator('[data-planned-done-line="failed"]')).toHaveText(
        "The laps in your file couldn’t be read, so only the whole ride is compared.",
        { timeout: 20_000 },
      );
      await expectRows(scenario, whole("1h 20m · Load 104", "1h 14m · Load 96", "6 min short"));
      await expectTimeChart(scenario);
      await snap(scenario, `planned-vs-done-9-read-failed-${theme}`);

      expect(await seenWhileOpening(scenario, ride("noFile"))).toEqual({
        table: false,
        reading: false,
        targets: false,
      });
      expect(scenario.backend.rideFiles.requests).not.toContain(ride("noFile").external);
      await expect(page.locator('dl[aria-label="Ride facts"]')).toBeVisible();
      await expect(table(scenario)).toHaveCount(0);
      await expect(chart).toHaveCount(0);
      await expectFtpWithoutTargets(scenario);
      await snap(scenario, `planned-vs-done-7-summary-only-${theme}`);

      await select(scenario, ride("noOriginalFile"));
      await expect(detail(scenario).locator('[data-planned-done-line="reading"]')).toHaveText(
        "Reading the laps in your file…",
        { timeout: 15_000 },
      );
      await expect(chart).toHaveCount(0);
      await expectFtpWithoutTargets(scenario);
      expect(scenario.backend.rideFiles.requests).toContain(ride("noOriginalFile").external);
      scenario.backend.rideFiles.release(ride("noOriginalFile").external);
      await expect(table(scenario)).toHaveCount(0, { timeout: 20_000 });
      await expect(detail(scenario).locator("[data-planned-done-line]")).toHaveCount(0);
      await expect(chart).toHaveCount(0);
      await expect(page.locator('dl[aria-label="Ride facts"]')).toBeVisible();
      await expectFtpWithoutTargets(scenario);

      await select(scenario, ride("noPower"));
      await expectLengthOnly(
        scenario,
        "1h 14m",
        "This ride has no power or heart rate, so only its length is compared.",
      );
      await expect(lapsStatus(scenario)).toHaveText(
        "This ride has no power or heart rate, so only its length is compared.",
      );
      await snap(scenario, `planned-vs-done-10-no-power-or-heart-rate-${theme}`);

      expect(await seenWhileOpening(scenario, ride("noZones"))).toMatchObject({ targets: false });
      await expectLengthOnly(
        scenario,
        "1h 14m · Load 92",
        "With no power and no heart-rate zones in intervals.icu, only this ride’s length is compared.",
      );
      await snap(scenario, `planned-vs-done-11-no-heart-rate-zones-${theme}`);

      const averagePowerOnly =
        "intervals.icu has this ride’s average power but not its power over time, so only its length is compared.";
      await select(scenario, ride("averagePowerOnly"));
      await expectLengthOnly(scenario, "1h 14m · Load 96", averagePowerOnly);
      await expect(lapsStatus(scenario)).toHaveText(averagePowerOnly);
      await expect(heartRate).toHaveCount(0);
      await expect(page.locator('dl[aria-label="Ride facts"] dd').nth(3)).toHaveText("214 W");
      await snap(scenario, `planned-vs-done-12-average-power-only-${theme}`);
    } finally {
      await close(scenario);
    }
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`waits for a confirmed ride's laps, then lines its steps up with them (${theme})`, async ({
    playwright,
  }) => {
    const key = rideKey(40);
    let seeded: Seeded = { key, dateKey: 0, external: "" };
    const scenario = await launch(
      playwright,
      async (backend) => {
        const { planId, workouts } = await workoutDays(backend);
        const first = workouts[0];
        if (first === undefined) throw new TypeError("Training Plan has no workouts");
        await backend.setWorkoutContent(first.id, THRESHOLD_4X8, 80);
        const today = addCivilDays(first.dateKey, 21);
        backend.setCivilDate(isoDay(today));
        seeded = { key, dateKey: first.dateKey, external: `i${key.slice(0, 6)}${first.dateKey}` };
        await backend.seedCalendarRide({
          key,
          dateKey: first.dateKey,
          name: "Threshold 4×8",
          movingS: 4_440,
          distanceM: 38_200,
          averageWatts: 214,
          load: 96,
          file: { laps: FITS.laps, held: true },
          icu: { ftp: FTP, weightedWatts: 229, streams: FITS.streams },
          match: { planId, planWorkoutId: first.id, decision: "confirmed" },
        });
        await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
        return isoDay(today);
      },
      theme,
    );
    try {
      await scenario.fixture.setViewport(1180, 1900);
      await openActivityReview(scenario);
      await select(scenario, seeded);
      const status = lapsStatus(scenario);
      const reading = detail(scenario).locator('[data-planned-done-line="reading"]');
      await expect(reading).toHaveText("Reading the laps in your file…", { timeout: 15_000 });
      await expect(status).toHaveText("Reading the laps in your file…");
      await expectRows(scenario, whole("1h 20m · Load 104", "1h 14m · Load 96", "6 min short"));
      await snap(scenario, `planned-vs-done-8-reading-${theme}`);
      expect(scenario.backend.rideFiles.requests).toEqual([seeded.external]);

      scenario.backend.rideFiles.release(seeded.external);

      await expectRows(scenario, MAIN_ROWS);
      await expect(reading).toHaveCount(0);
      await expect(status).toHaveText("Planned steps and your power, lined up by lap");
      expect(scenario.backend.rideFiles.requests).toEqual([seeded.external]);
    } finally {
      await close(scenario);
    }
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`averages a dropout lap's power over all its seconds and marks it (${theme})`, async ({
    playwright,
  }, testInfo) => {
    const key = rideKey(41);
    let seeded: Seeded = { key, dateKey: 0, external: "" };
    const scenario = await launch(
      playwright,
      async (backend) => {
        const { planId, workouts } = await workoutDays(backend);
        const first = workouts[0];
        if (first === undefined) throw new TypeError("Training Plan has no workouts");
        await backend.setWorkoutContent(first.id, THRESHOLD_4X8, 80);
        const today = addCivilDays(first.dateKey, 21);
        backend.setCivilDate(isoDay(today));
        seeded = { key, dateKey: first.dateKey, external: `i${key.slice(0, 6)}${first.dateKey}` };
        await backend.seedCalendarRide({
          key,
          dateKey: first.dateKey,
          name: "Threshold, power dropout",
          movingS: 4_500,
          distanceM: 38_900,
          averageWatts: 205,
          load: 99,
          file: { laps: POWER_DROPOUT.laps },
          icu: { ftp: FTP, weightedWatts: 221, streams: POWER_DROPOUT.streams },
          match: { planId, planWorkoutId: first.id, decision: "confirmed" },
        });
        await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
        return isoDay(today);
      },
      theme,
    );
    let stopVideo: Awaited<ReturnType<typeof recordScreencast>> | undefined;
    try {
      const context = scenario.browser.contexts()[0];
      if (context === undefined) throw new TypeError("No browser context");
      stopVideo = await recordScreencast(context, scenario.page, { testInfo });
      await scenario.fixture.setViewport(1180, 1900);
      await openActivityReview(scenario);
      await select(scenario, seeded);
      await expect
        .poll(() => rows(scenario), {
          timeout: 20_000,
          message:
            "Rep 2 rode 261 W for 6 of its 8 minutes with no power reading for the other 2, so its average is 196 W and it carries the missing readings mark",
        })
        .toEqual([
          ["Planned against done", "Planned", "Done", "Difference"],
          ["Warm-up", "20 min, 147 → 201 W", "20 min, 176 W", "As planned"],
          ["Rep 1", "8 min at 252–265 W", "8 min at 258 W", "As planned"],
          [
            "Rep 2",
            "8 min at 252–265 W",
            "8 min at 196 W* some power readings missing",
            "56 W below",
          ],
          ["Reps 3 and 4", "8 min at 252–265 W", "8 min at 263, 255 W", "As planned"],
          ["Recoveries", "3 × 4 min easy", "3 × 4 min, 148 W", "As planned"],
          ["Cool-down", "16 min easy", "11 min, 131 W", "5 min short"],
          ["Whole ride", "1h 20m · Load 104", "1h 15m · Load 99", "5 min short"],
        ]);
      const card = scenario.page.locator("[data-planned-done]");
      await expect(card.locator("[data-missing-power]")).toHaveCount(1);
      await expect(card.locator("[data-planned-done-missing-power]")).toContainText(
        "* Some seconds have no power reading.",
      );
      await snap(scenario, `planned-vs-done-13-power-dropout-${theme}`);

      const info = card.getByRole("button", { name: "Missing power readings" });
      const explained = scenario.page.getByText(
        "Seconds with no power reading count as 0 W, so this average is lower than you rode.",
      );
      await info.click();
      await expect(explained).toBeVisible();
      await snap(scenario, `planned-vs-done-14-power-dropout-info-${theme}`);
      await scenario.page.getByRole("heading", { name: "Threshold, power dropout" }).click();
      await expect(explained).toBeHidden();

      await scenario.fixture.setViewport(760, 1900);
      await expect(card.locator("[data-planned-done-missing-power]")).toBeVisible();
      await snap(scenario, `planned-vs-done-15-power-dropout-760-${theme}`);
      await info.click();
      await expect(explained).toBeVisible();
      await snap(scenario, `planned-vs-done-16-power-dropout-760-info-${theme}`);
      await scenario.page.keyboard.press("Escape");
      await expect(explained).toBeHidden();
      await expect(info).toBeFocused();
    } finally {
      await stopVideo?.(testInfo.outputPath("video.webm")).catch(() => undefined);
      await close(scenario);
    }
  });
}
