import { expect, test } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import {
  close,
  isoDay,
  launch,
  openCalendar,
  rideKey,
  snap,
  type Scenario,
} from "../helpers/calendar-app.js";

const FTP = 268;

const THRESHOLD_4X8 = {
  version: 1,
  zone: "sweet-spot",
  load: 104,
  why: "sustained-power",
  blocks: [
    {
      kind: "step",
      step: { part: "warm-up", seconds: 1_200, target: { kind: "ramp", from: 55, to: 75 } },
    },
    {
      kind: "repeat",
      times: 4,
      steps: [
        { part: "interval", seconds: 480, target: { kind: "range", low: 94, high: 99 } },
        { part: "recovery", seconds: 240, target: { kind: "steady", percent: 50 } },
      ],
    },
    {
      kind: "step",
      step: { part: "cool-down", seconds: 720, target: { kind: "steady", percent: 45 } },
    },
  ],
};

const LAPS = [
  { seconds: 1_200, watts: 176 },
  { seconds: 480, watts: 258 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 261 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 263 },
  { seconds: 240, watts: 148 },
  { seconds: 370, watts: 255 },
  { seconds: 660, watts: 131 },
];

function streamsOf(laps: readonly { readonly seconds: number; readonly watts: number }[]) {
  const time: number[] = [];
  const watts: number[] = [];
  let at = 0;
  for (const lap of laps) {
    for (let offset = 0; offset < lap.seconds; offset += 1) {
      time.push(at + offset);
      watts.push(lap.watts);
    }
    at += lap.seconds;
  }
  return { time, watts };
}

interface Seeded {
  readonly key: string;
  readonly external: string;
  readonly planWorkoutId: string;
}

async function firstWorkout(backend: PlanCreationBackend) {
  const seed = await backend.seedActiveTraining();
  if (seed.planId === null) throw new TypeError("Training Plan was not activated");
  await backend.calendarIdle();
  const first = (await backend.physicalWorkouts(seed.planId))
    .flatMap((workout) =>
      workout.dateKey === null ? [] : [{ ...workout, dateKey: workout.dateKey }],
    )
    .sort((left, right) => left.dateKey - right.dateKey)[0];
  if (first === undefined) throw new TypeError("Training Plan has no workouts");
  const today = addCivilDays(first.dateKey, 2);
  backend.setCivilDate(isoDay(today));
  backend.setSyncClock(Date.parse(`${isoDay(today)}T10:22:00Z`));
  return { planId: seed.planId, first, today };
}

async function seedRide(
  backend: PlanCreationBackend,
  ride: Omit<Parameters<PlanCreationBackend["seedCalendarRide"]>[0], "key" | "dateKey" | "match">,
): Promise<{ readonly today: string; readonly seeded: Seeded }> {
  const { planId, first, today } = await firstWorkout(backend);
  await backend.setWorkoutContent(first.id, THRESHOLD_4X8, 80);
  const key = rideKey(7);
  await backend.seedCalendarRide({
    ...ride,
    key,
    dateKey: first.dateKey,
    match: { planId, planWorkoutId: first.id, decision: "confirmed" },
  });
  await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
  return {
    today: isoDay(today),
    seeded: { key, external: `i${key.slice(0, 6)}${first.dateKey}`, planWorkoutId: first.id },
  };
}

async function openActivityReview(scenario: Scenario) {
  await scenario.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(scenario.page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

async function bothSchemes(scenario: Scenario, name: string) {
  await snap(scenario, `${name}-light`);
  await scenario.page.emulateMedia({ colorScheme: "dark" });
  await snap(scenario, `${name}-dark`);
  await scenario.page.emulateMedia({ colorScheme: "light" });
}

test.describe("The coach's verdict reads the ride's file, steps and notes", () => {
  test("waits for a device ride's file data, then writes the verdict with the note before the ride", async ({
    playwright,
  }) => {
    let seeded: Seeded | undefined;
    const scenario = await launch(playwright, async (backend) => {
      const ride = await seedRide(backend, {
        name: "Synthetic threshold ride",
        movingS: 4_440,
        distanceM: 38_200,
        averageWatts: 214,
        averageHeartRate: 152,
        load: 96,
        file: { laps: LAPS.map((lap) => lap.seconds) },
        icu: { ftp: FTP, weightedWatts: 229 },
      });
      seeded = ride.seeded;
      await backend.saveWorkoutNote(ride.seeded.planWorkoutId, "Legs heavy after Tuesday.");
      backend.verdictReplies.push("Three reps on target and the fourth cut short.");
      return ride.today;
    });
    try {
      if (seeded === undefined) throw new TypeError("The ride was not seeded");
      const ride = seeded;
      const page = scenario.page;
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
      await openActivityReview(scenario);
      const waiting = page.getByRole("region", { name: "Waiting for this ride’s file" });
      await expect(waiting, "a ride without its file data shows no waiting card").toBeVisible({
        timeout: 15_000,
      });
      await expect(waiting).toContainText(
        "Your bike computer or training app has not sent the file to intervals.icu yet, or intervals.icu is still processing it. The review starts by itself when the file arrives.",
      );
      await expect(waiting.locator('[aria-live="polite"]')).toHaveText("Last checked 10:22 AM.");
      expect(scenario.backend.rideFiles.streamRequests).toEqual([ride.external]);
      await expect(page.locator("[data-planned-done]")).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Coach’s verdict" })).toHaveCount(0);
      expect(scenario.backend.verdictRequests).toEqual([]);
      await bothSchemes(scenario, "1-waiting-for-file");
      scenario.backend.rideFiles.sendStreams(ride.external, streamsOf(LAPS));
      await waiting.getByRole("button", { name: "Check now" }).click();
      const verdict = page.getByRole("region", { name: "Coach’s verdict" });
      await expect(verdict).toContainText("Three reps on target and the fourth cut short.", {
        timeout: 15_000,
      });
      await expect(verdict.locator("[data-verdict-meta]")).toHaveText(
        "Written Wed 7 Jan, 10:22 AM, from your ride file, your Plan and your note before the ride",
      );
      expect(scenario.backend.rideFiles.streamRequests).toEqual([ride.external, ride.external]);
      await expect(waiting).toHaveCount(0);
      await expect(page.locator("[data-planned-done]")).toBeVisible();
      expect(scenario.backend.verdictRequests).toHaveLength(1);
      expect(scenario.backend.verdictRequests[0]).toMatchObject({
        matched: { kind: "workout", noteBeforeRide: "Legs heavy after Tuesday." },
        noteAfterRide: null,
      });
      await bothSchemes(scenario, "2-verdict-after-file");
      const body = verdict.getByText("Three reps on target and the fourth cut short.");
      await expect(body, "the verdict reads at the prose size, not the large size").toHaveCSS(
        "font-size",
        "16px",
      );
      await expect(body).toHaveCSS("line-height", "24px");
    } finally {
      await close(scenario);
    }
  });

  test("writes a typed-in ride's verdict from its summary", async ({ playwright }) => {
    const scenario = await launch(playwright, async (backend) => {
      const ride = await seedRide(backend, {
        name: "Typed-in ride",
        movingS: 4_200,
        distanceM: 36_000,
        load: 90,
        source: "MANUAL",
        file: { laps: null },
        icu: { ftp: FTP },
      });
      backend.verdictReplies.push("Logged 1h 10m, 36 km. It counts toward the week's time.");
      return ride.today;
    });
    try {
      const page = scenario.page;
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
      await openActivityReview(scenario);
      const verdict = page.getByRole("region", { name: "Coach’s verdict" });
      await expect(verdict, "a typed-in ride gets no verdict").toContainText(
        "Logged 1h 10m, 36 km. It counts toward the week's time.",
        { timeout: 15_000 },
      );
      await expect(verdict.locator("[data-verdict-meta]")).toHaveText(
        /^Written [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}, \d{1,2}:\d{2} [AP]M, from your ride summary and your Plan$/u,
      );
      await expect(page.locator("[data-planned-done]")).toHaveCount(0);
      expect(scenario.backend.verdictRequests[0]).toMatchObject({
        ride: { recorded: "typed-in" },
        matched: { kind: "workout", comparison: { comparedBy: "whole-ride" } },
      });
      await bothSchemes(scenario, "3-typed-in-summary-verdict");
    } finally {
      await close(scenario);
    }
  });

  test("says a verdict was written before the ride's laps arrived, and Write again uses them", async ({
    playwright,
  }) => {
    let seeded: Seeded | undefined;
    let today = "";
    const scenario = await launch(playwright, async (backend) => {
      const ride = await seedRide(backend, {
        name: "Synthetic threshold ride",
        movingS: 4_390,
        distanceM: 38_200,
        averageWatts: 214,
        averageHeartRate: 152,
        load: 96,
        file: { laps: LAPS.map((lap) => lap.seconds), fails: true },
        icu: { ftp: FTP, weightedWatts: 229, streams: streamsOf(LAPS) },
      });
      seeded = ride.seeded;
      today = ride.today;
      backend.verdictReplies.push(
        "The whole ride came in 6 minutes short.",
        "Three reps on target; rep 4 stopped 1 min 50 s short.",
      );
      return ride.today;
    });
    try {
      if (seeded === undefined) throw new TypeError("The ride was not seeded");
      const ride = seeded;
      const page = scenario.page;
      await openActivityReview(scenario);
      const verdict = page.getByRole("region", { name: "Coach’s verdict" });
      await expect(verdict).toContainText("The whole ride came in 6 minutes short.", {
        timeout: 15_000,
      });
      const lapsLine = verdict.locator('[data-verdict-out-of-date="laps-arrived"]');
      await expect(lapsLine).toHaveCount(0);
      expect(scenario.backend.verdictRequests[0]).toMatchObject({
        matched: { comparison: { comparedBy: "whole-ride" } },
      });
      scenario.backend.rideFiles.repair(ride.external);
      scenario.backend.setSyncClock(Date.parse(`${today}T10:40:00Z`));
      await openCalendar(scenario);
      await openActivityReview(scenario);
      await expect(page.locator('[data-planned-done="laps"]')).toBeVisible({ timeout: 15_000 });
      await expect(lapsLine, "a verdict written before the laps says nothing").toBeVisible({
        timeout: 15_000,
      });
      await expect(lapsLine).toHaveText(
        "Written before this ride’s laps arrived.Write again (uses your model once)",
      );
      await bothSchemes(scenario, "4-laps-arrived");
      await lapsLine.getByRole("button", { name: "Write again (uses your model once)" }).click();
      await expect(verdict).toContainText("Three reps on target; rep 4 stopped 1 min 50 s short.", {
        timeout: 15_000,
      });
      await expect(lapsLine).toHaveCount(0);
      const asked = scenario.backend.verdictRequests[1];
      expect(asked).toMatchObject({ matched: { comparison: { comparedBy: "laps", ftpW: FTP } } });
      await bothSchemes(scenario, "5-written-again-with-laps");
    } finally {
      await close(scenario);
    }
  });

  test("gives up waiting 3 days after the ride, writes from its summary, and says so once the file arrives", async ({
    playwright,
  }) => {
    let seeded: Seeded | undefined;
    const scenario = await launch(playwright, async (backend) => {
      const ride = await seedRide(backend, {
        name: "Synthetic gravel ride",
        movingS: 4_440,
        distanceM: 38_200,
        averageWatts: 214,
        averageHeartRate: 152,
        load: 96,
        file: { laps: LAPS.map((lap) => lap.seconds) },
        icu: { ftp: FTP, weightedWatts: 229 },
      });
      seeded = ride.seeded;
      const late = isoDay(addCivilDays(Number(ride.today.replaceAll("-", "")), 2));
      backend.setCivilDate(late);
      backend.setSyncClock(Date.parse(`${late}T09:30:00Z`));
      const streams = backend.rideFiles.port.streams;
      backend.rideFiles.port.streams = (providerActivityId, startS) => {
        backend.advanceClock(300);
        return streams(providerActivityId, startS);
      };
      backend.verdictReplies.push(
        "An hour and 14 minutes, 6 minutes short of the plan.",
        "Three reps on target; rep 4 stopped 1 min 50 s short.",
      );
      return late;
    });
    try {
      if (seeded === undefined) throw new TypeError("The ride was not seeded");
      const ride = seeded;
      const page = scenario.page;
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
      await openActivityReview(scenario);
      const verdict = page.getByRole("region", { name: "Coach’s verdict" });
      await expect(verdict, "a ride 4 days old still waits for its file").toContainText(
        "An hour and 14 minutes, 6 minutes short of the plan.",
        { timeout: 15_000 },
      );
      await expect(verdict.locator("[data-verdict-meta]")).toHaveText(
        /^Written [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}, \d{1,2}:\d{2} [AP]M, from your ride summary and your Plan$/u,
      );
      await expect(verdict.getByRole("button")).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Waiting for this ride’s file" })).toHaveCount(
        0,
      );
      await expect(page.locator("[data-planned-done-line]")).toHaveText(
        "intervals.icu has this ride’s average power but not its power over time, so only its length is compared.",
      );
      expect(scenario.backend.rideFiles.streamRequests).toEqual([ride.external]);
      expect(scenario.backend.verdictRequests[0]).toMatchObject({
        ride: { recorded: "file" },
        matched: { comparison: { comparedBy: "whole-ride", because: "no-power-over-time" } },
      });
      await bothSchemes(scenario, "6-gave-up-after-3-days");
      await scenario.backend.landRideStreams(ride.external, streamsOf(LAPS));
      await openCalendar(scenario);
      await openActivityReview(scenario);
      const fileLine = verdict.locator('[data-verdict-out-of-date="file-arrived"]');
      await expect(fileLine, "a summary verdict says nothing once the file arrives").toBeVisible({
        timeout: 15_000,
      });
      await expect(page.locator('[data-planned-done="laps"]')).toBeVisible({ timeout: 15_000 });
      await expect(fileLine).toHaveText(
        "Written before this ride’s file arrived.Write again (uses your model once)",
      );
      await bothSchemes(scenario, "7-file-arrived");
      await fileLine.getByRole("button", { name: "Write again (uses your model once)" }).click();
      await expect(verdict).toContainText("Three reps on target; rep 4 stopped 1 min 50 s short.", {
        timeout: 15_000,
      });
      await expect(fileLine).toHaveCount(0);
      expect(scenario.backend.verdictRequests[1]).toMatchObject({
        ride: { recorded: "file" },
        matched: { comparison: { comparedBy: "laps" } },
      });
    } finally {
      await close(scenario);
    }
  });
});
