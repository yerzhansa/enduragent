import { expect, test } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import { close, isoDay, launch, rideKey, snap } from "../helpers/calendar-app.js";

const RIDE_FTP = 282;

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

interface Lap {
  readonly seconds: number;
  readonly watts: number;
  readonly bpm: number;
}

const RIDDEN: readonly Lap[] = [
  { seconds: 1_200, watts: 180, bpm: 128 },
  { seconds: 480, watts: 274, bpm: 158 },
  { seconds: 240, watts: 148, bpm: 136 },
  { seconds: 480, watts: 276, bpm: 160 },
  { seconds: 240, watts: 148, bpm: 138 },
  { seconds: 480, watts: 279, bpm: 162 },
  { seconds: 240, watts: 148, bpm: 140 },
  { seconds: 370, watts: 262, bpm: 165 },
  { seconds: 660, watts: 131, bpm: 124 },
];

function streams(laps: readonly Lap[]) {
  const time: number[] = [];
  const watts: number[] = [];
  const heartrate: number[] = [];
  let at = 0;
  for (const lap of laps) {
    for (let offset = 0; offset < lap.seconds; offset += 1) {
      time.push(at + offset);
      watts.push(lap.watts);
      heartrate.push(lap.bpm);
    }
    at += lap.seconds;
  }
  return { time, watts, heartrate };
}

const THEMES: readonly ("light" | "dark")[] = ["light", "dark"];

for (const theme of THEMES) {
  test(`the FTP proposal tells how the newest threshold ride held its targets (${theme})`, async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const key = rideKey(50);
    let rideDay = 0;
    let workoutName = "";
    const scenario = await launch(
      playwright,
      async (backend) => {
        const seed = await backend.seedActiveTraining();
        const planId = seed.planId;
        if (planId === null) throw new TypeError("Training Plan was not activated");
        await backend.calendarIdle();
        const first = (await backend.physicalWorkouts(planId))
          .flatMap((workout) =>
            workout.dateKey === null ? [] : [{ ...workout, dateKey: workout.dateKey }],
          )
          .sort((left, right) => left.dateKey - right.dateKey || left.id.localeCompare(right.id))
          .at(0);
        if (first === undefined) throw new TypeError("Training Plan has no workouts");
        await backend.setWorkoutContent(first.id, THRESHOLD_4X8, 80);
        rideDay = first.dateKey;
        workoutName =
          seed.draft.weeks
            .flatMap((week) => week.workouts)
            .find((workout) => workout.date === isoDay(rideDay))?.name ?? "";
        const today = addCivilDays(rideDay, 1);
        backend.setCivilDate(isoDay(today));
        await backend.seedCalendarRide({
          key,
          dateKey: rideDay,
          name: "Synthetic threshold ride",
          movingS: 4_370,
          distanceM: 38_200,
          averageWatts: 214,
          averageHeartRate: 148,
          load: 96,
          file: { laps: RIDDEN.map((lap) => lap.seconds) },
          icu: { ftp: RIDE_FTP, weightedWatts: 229, streams: streams(RIDDEN) },
          match: { planId, planWorkoutId: first.id, decision: "confirmed" },
        });
        backend.icuFtp.settings = {
          id: 77,
          ftp: 268,
          indoorFtp: null,
          updated: `${isoDay(addCivilDays(today, -60))}T08:00:00.120+00:00`,
        };
        await backend.syncFtp();
        await backend.landIcuEstimates(
          Array.from({ length: 14 }, (_, offset) => addCivilDays(today, -offset)),
          291,
        );
        backend.icuFtp.settings = {
          id: 77,
          ftp: RIDE_FTP,
          indoorFtp: null,
          updated: `${isoDay(addCivilDays(today, -20))}T18:02:00.345+00:00`,
        };
        await backend.syncFtp();
        await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
        return isoDay(today);
      },
      theme,
    );
    try {
      const page = scenario.page;
      await scenario.fixture.setViewport(1280, 1100);
      await page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: "Activity review", exact: true })
        .click();
      await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
      await page
        .getByRole("navigation", { name: "Activities" })
        .locator(`[data-ride-id="${key}"]`)
        .click();
      const table = page.getByRole("table", { name: "Planned against done" });
      await expect(table.getByRole("row").filter({ hasText: "Reps 1 to 3" })).toContainText(
        "8 min at 274, 276, 279 W",
        { timeout: 20_000 },
      );
      await page.evaluate(() => {
        const reasons: string[] = [];
        const look = (): void => {
          const text = document.querySelector("[data-ftp-proposal] p")?.textContent ?? "";
          if (text !== "" && reasons.at(-1) !== text) reasons.push(text);
        };
        new MutationObserver(look).observe(document.body, {
          subtree: true,
          childList: true,
          characterData: true,
        });
        Reflect.set(window, "ftpReasonsSeen", reasons);
      });
      await page.locator("[data-ride-ftp]").getByRole("button", { name: "FTP history" }).click();
      const sheet = page.getByRole("complementary", { name: "FTP" });
      const card = sheet.getByRole("region", { name: "The coach’s FTP proposal" });
      await expect(card).toContainText(
        "intervals.icu’s estimate has stayed above your FTP for 14 days",
      );
      const date = new Intl.DateTimeFormat("en-GB", {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      })
        .format(new Date(`${isoDay(rideDay)}T12:00:00Z`))
        .replace(",", "");
      expect(workoutName).not.toBe("");
      const reason = card.locator("p").first();
      await expect(reason).toContainText(
        `, 3% or more above 282 W. ${workoutName} on ${date} held 274 to 279 W with heart rate level. The coach proposes 288 W, just under your lowest estimate in 14 days (291 W).`,
      );
      await expect(reason).toHaveText(/^eFTP has read 291 W since /u);
      const seen = await page.evaluate(() => Reflect.get(window, "ftpReasonsSeen"));
      const reasons = Array.isArray(seen) ? seen.map(String) : [];
      const sentence = `${workoutName} on ${date} held 274 to 279 W with heart rate level.`;
      expect(reasons.length, "the FTP sheet showed a reason").toBeGreaterThan(0);
      expect(
        reasons.filter((text) => !text.includes(sentence)),
        "the FTP sheet first showed the reason without the ride sentence",
      ).toEqual([]);
      await snap(scenario, `ftp-proposal-ride-sentence-${theme}`, sheet);
    } finally {
      await close(scenario);
    }
  });
}
