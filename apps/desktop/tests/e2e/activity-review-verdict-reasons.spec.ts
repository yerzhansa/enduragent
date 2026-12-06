import { expect, test, type Locator, type TestInfo } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import { join } from "node:path";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { close, isoDay, launch, rideKey, snap, type Scenario } from "../helpers/calendar-app.js";
import { recordScreencast } from "../helpers/screencast.js";

const FTP = 268;
const WRITE_AGAIN = "Write again (uses your model once)";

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
  { seconds: 480, watts: 255 },
  { seconds: 720, watts: 131 },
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

async function seedThresholdRide(backend: PlanCreationBackend): Promise<string> {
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
  await backend.setWorkoutContent(first.id, THRESHOLD_4X8, 80);
  await backend.seedCalendarRide({
    key: rideKey(7),
    dateKey: first.dateKey,
    name: "Synthetic threshold ride",
    movingS: 4_560,
    distanceM: 38_200,
    averageWatts: 214,
    averageHeartRate: 152,
    load: 96,
    file: { laps: LAPS.map((lap) => lap.seconds) },
    icu: { ftp: FTP, weightedWatts: 229, streams: streamsOf(LAPS) },
    match: { planId: seed.planId, planWorkoutId: first.id, decision: "confirmed" },
  });
  await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
  return isoDay(today);
}

async function openActivityReview(scenario: Scenario): Promise<Locator> {
  const page = scenario.page;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
  return page.getByRole("region", { name: "Coach’s verdict" });
}

async function bothSchemes(scenario: Scenario, name: string, card: Locator) {
  await card.scrollIntoViewIfNeeded();
  await snap(scenario, `${name}-light`);
  await snap(scenario, `${name}-card-light`, card);
  await scenario.page.emulateMedia({ colorScheme: "dark" });
  await snap(scenario, `${name}-dark`);
  await snap(scenario, `${name}-card-dark`, card);
  await scenario.page.emulateMedia({ colorScheme: "light" });
}

async function contrastOnCard(text: Locator): Promise<number> {
  return text.evaluate((element) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) throw new TypeError("No 2D canvas to read colours");
    const luminance = (css: string): number => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = css;
      context.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
      const [lr, lg, lb] = [r, g, b].map((channel) => {
        const c = channel / 255;
        return c <= 0.039_28 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (lr ?? 0) + 0.7152 * (lg ?? 0) + 0.0722 * (lb ?? 0);
    };
    let back: Element | null = element;
    while (back !== null && getComputedStyle(back).backgroundColor === "rgba(0, 0, 0, 0)") {
      back = back.parentElement;
    }
    if (back === null) throw new TypeError("No background behind the text");
    const fore = luminance(getComputedStyle(element).color);
    const behind = luminance(getComputedStyle(back).backgroundColor);
    return (Math.max(fore, behind) + 0.05) / (Math.min(fore, behind) + 0.05);
  });
}

function videoPath(testInfo: TestInfo, name: string): string {
  const shots = process.env.CALENDAR_SHOTS_DIR;
  return shots === undefined ? testInfo.outputPath(`${name}.webm`) : join(shots, `${name}.webm`);
}

test.describe("The coach's verdict offers Write again only with a reason", () => {
  test("a verdict with nothing new shows no reply count and no button; a newer note offers Write again", async ({
    playwright,
  }, testInfo) => {
    const scenario = await launch(playwright, async (backend) => {
      const today = await seedThresholdRide(backend);
      backend.verdictReplies.push(
        "Done as planned: four reps inside the band, and the last one held as well as the first.",
        "Heavy legs and still four even reps, so this effort is within reach now.",
      );
      return today;
    });
    const stopVideo = await recordScreencast(scenario.page.context(), scenario.page, {
      testInfo: { retry: testInfo.retry },
    });
    try {
      const page = scenario.page;
      const verdict = await openActivityReview(scenario);
      await expect(verdict).toContainText(
        "Done as planned: four reps inside the band, and the last one held as well as the first.",
        { timeout: 15_000 },
      );
      await expect(page.locator('[data-planned-done="laps"]')).toBeVisible({ timeout: 15_000 });
      await bothSchemes(scenario, "1-verdict-no-reason", verdict);
      expect
        .soft(verdict, "the meta line still counts the coach's replies")
        .not.toContainText(/coach repl|· kept/u);
      await expect
        .soft(verdict, "the meta line does not say when and what the verdict was written from")
        .toContainText("Written Wed 7 Jan, 10:22 AM, from your ride file and your Plan");
      await expect
        .soft(
          verdict.getByRole("button"),
          "a verdict with nothing new since still offers Write again",
        )
        .toHaveCount(0);

      scenario.backend.advanceClock(120_000);
      const note = page.getByRole("textbox", { name: "Your note" });
      await note.fill("Legs heavy after Tuesday.");
      await page.getByRole("button", { name: "Save note" }).click();
      await expect(page.getByText("Note saved.")).toBeVisible();
      await bothSchemes(scenario, "2-note-newer", verdict);
      const outOfDate = verdict.getByText("Your note is newer than this verdict.", {
        exact: true,
      });
      await expect(
        outOfDate,
        "a note saved after the verdict gives no reason to write again",
      ).toBeVisible();
      const writeAgain = verdict.getByRole("button", { name: WRITE_AGAIN, exact: true });
      await expect(writeAgain, "Write again does not sit next to its reason").toBeVisible();
      expect
        .soft(
          await contrastOnCard(outOfDate),
          "the 12 px reason is under WCAG AA 4.5:1 on the card in light",
        )
        .toBeGreaterThanOrEqual(4.5);
      await page.emulateMedia({ colorScheme: "dark" });
      expect
        .soft(
          await contrastOnCard(outOfDate),
          "the 12 px reason is under WCAG AA 4.5:1 on the card in dark",
        )
        .toBeGreaterThanOrEqual(4.5);
      await page.emulateMedia({ colorScheme: "light" });
      await page.setViewportSize({ width: 760, height: 860 });
      await writeAgain.scrollIntoViewIfNeeded();
      await snap(scenario, "2-note-newer-760-card-light", verdict);
      const card = await verdict.boundingBox();
      const button = await writeAgain.boundingBox();
      expect(
        (button?.x ?? 0) + (button?.width ?? Number.POSITIVE_INFINITY),
        "Write again runs past the verdict card at 760 wide",
      ).toBeLessThanOrEqual((card?.x ?? 0) + (card?.width ?? 0) - 24);
      await page.setViewportSize({ width: 1280, height: 860 });
      expect(scenario.backend.verdictRequests.map((request) => request.noteAfterRide)).toEqual([
        null,
      ]);
      await writeAgain.click();
      await expect(verdict).toContainText(
        "Heavy legs and still four even reps, so this effort is within reach now.",
        { timeout: 15_000 },
      );
      await expect(outOfDate).toHaveCount(0);
      await expect(verdict.getByRole("button")).toHaveCount(0);
      await expect(verdict).toContainText(
        "Written Wed 7 Jan, 10:24 AM, from your ride file, your Plan and your note",
      );
      expect(scenario.backend.verdictRequests.map((request) => request.noteAfterRide)).toEqual([
        null,
        "Legs heavy after Tuesday.",
      ]);
      await bothSchemes(scenario, "3-written-again-with-note", verdict);
    } finally {
      await stopVideo(videoPath(testInfo, "note-newer-write-again"));
      await close(scenario);
    }
  });

  test("a ride matched to another workout after its verdict says so next to Write again", async ({
    playwright,
  }) => {
    const scenario = await launch(playwright, async (backend) => {
      const today = await seedThresholdRide(backend);
      backend.verdictReplies.push("Done as planned: four reps inside the band.");
      return today;
    });
    try {
      const page = scenario.page;
      const verdict = await openActivityReview(scenario);
      await expect(verdict).toContainText("Done as planned: four reps inside the band.", {
        timeout: 15_000,
      });
      await page.getByRole("button", { name: "Change", exact: true }).click();
      await page.getByRole("button", { name: "It was another day’s workout", exact: true }).click();
      const other = page.locator("[data-other-workouts]").getByRole("button").first();
      await expect(other, "no other Plan Workout is free within three days").toBeVisible();
      const label = (await other.textContent()) ?? "";
      const name = label.split(" · ")[1] ?? "";
      await other.click();
      await expect(page.getByText(/planned workout · confirmed by you/u)).toBeVisible({
        timeout: 15_000,
      });
      await expect(verdict).toContainText(name, { timeout: 15_000 });
      await bothSchemes(scenario, "4-matched-after", verdict);
      await expect(
        verdict.getByText(/^Written before you matched this ride to [A-Z][a-z]{2}’s /u),
        "the reason does not name the workout's day",
      ).toHaveText(
        new RegExp(`^Written before you matched this ride to [A-Z][a-z]{2}’s ${name}\\.$`, "u"),
      );
      await expect(verdict.getByRole("button", { name: WRITE_AGAIN, exact: true })).toBeVisible();
      await expect(verdict).not.toContainText(/coach repl|· kept/u);
    } finally {
      await close(scenario);
    }
  });
});
