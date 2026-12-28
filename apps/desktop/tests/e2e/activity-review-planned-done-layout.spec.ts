import { expect, test, type Locator } from "@playwright/test";
import type { LanguageTag } from "@enduragent/coach-contract";
import { describeLanguage } from "@enduragent/i18n";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { addCivilDays } from "@enduragent/kernel/planning";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { close, isoDay, launch, rideKey, snap, type Scenario } from "../helpers/calendar-app.js";

const FTP = 268;
const DEFAULT_WIDTH = 1180;
const SPLIT_WIDTH = 960;
const SMALLEST_WIDTH = 760;
const WIDTHS = [DEFAULT_WIDTH, SPLIT_WIDTH, SMALLEST_WIDTH];
const LANGUAGES: readonly LanguageTag[] = ["en", "de", "fi", "pl", "ja"];
// Chromium on Linux has no hyphenation dictionaries, so these tables only fit on a Mac.
const HYPHENATED: ReadonlySet<LanguageTag> = new Set(["de", "fi", "pl"]);

interface Part {
  readonly seconds: number;
  readonly watts: number;
}

interface Shape {
  readonly name: string;
  readonly reps: number;
  readonly workS: number;
  readonly restS: number;
  readonly ridden: readonly Part[];
}

function repeated(reps: number, workS: number): Shape {
  const ridden: Part[] = [{ seconds: 600, watts: 150 }];
  for (let rep = 0; rep < reps; rep += 1) {
    ridden.push({ seconds: workS, watts: 252 + (rep % 13) }, { seconds: workS, watts: 140 });
  }
  ridden.push({ seconds: 600, watts: 130 });
  return { name: `reps${reps}`, reps, workS, restS: workS, ridden };
}

const OFF_PLAN: Shape = {
  name: "offPlan",
  reps: 5,
  workS: 300,
  restS: 180,
  ridden: [
    { seconds: 600, watts: 150 },
    { seconds: 300, watts: 259 },
    { seconds: 180, watts: 148 },
    { seconds: 300, watts: 262 },
    { seconds: 180, watts: 148 },
    { seconds: 380, watts: 262 },
    { seconds: 180, watts: 148 },
    { seconds: 260, watts: 236 },
  ],
};

const SHAPES: readonly Shape[] = [
  repeated(3, 300),
  repeated(6, 120),
  repeated(12, 60),
  repeated(20, 30),
  OFF_PLAN,
];

function planned(shape: Shape) {
  return {
    version: 1,
    zone: "sweet-spot",
    load: 80,
    why: "sustained-power",
    blocks: [
      {
        kind: "step",
        step: { part: "warm-up", seconds: 600, target: { kind: "range", low: 45, high: 65 } },
      },
      {
        kind: "repeat",
        times: shape.reps,
        steps: [
          { part: "interval", seconds: shape.workS, target: { kind: "range", low: 94, high: 99 } },
          { part: "recovery", seconds: shape.restS, target: { kind: "steady", percent: 50 } },
        ],
      },
      {
        kind: "step",
        step: { part: "cool-down", seconds: 600, target: { kind: "steady", percent: 45 } },
      },
    ],
  };
}

function ridden(shape: Shape) {
  const time: number[] = [];
  const watts: number[] = [];
  let at = 0;
  for (const part of shape.ridden) {
    for (let offset = 0; offset < part.seconds; offset += 1) {
      time.push(at + offset);
      watts.push(part.watts);
    }
    at += part.seconds;
  }
  return { laps: shape.ridden.map((part) => part.seconds), streams: { time, watts }, seconds: at };
}

async function seed(backend: PlanCreationBackend, keys: Map<string, string>): Promise<string> {
  const { planId } = await backend.seedActiveTraining();
  if (planId === null) throw new TypeError("Training Plan was not activated");
  await backend.calendarIdle();
  const workouts = (await backend.physicalWorkouts(planId))
    .flatMap((workout) =>
      workout.dateKey === null ? [] : [{ ...workout, dateKey: workout.dateKey }],
    )
    .sort((left, right) => left.dateKey - right.dateKey || left.id.localeCompare(right.id))
    .filter((workout, index, sorted) => sorted[index - 1]?.dateKey !== workout.dateKey);
  const last = workouts[SHAPES.length - 1];
  if (last === undefined) throw new TypeError("Training Plan has too few workout days");
  const today = addCivilDays(last.dateKey, 1);
  backend.setCivilDate(isoDay(today));
  for (const [index, shape] of SHAPES.entries()) {
    const workout = workouts[index];
    if (workout === undefined) throw new TypeError("Training Plan has too few workout days");
    const ride = ridden(shape);
    await backend.setWorkoutContent(workout.id, planned(shape), Math.round(ride.seconds / 60));
    const key = rideKey(60 + index);
    await backend.seedCalendarRide({
      key,
      dateKey: workout.dateKey,
      name: shape.name,
      movingS: ride.seconds,
      distanceM: 30_000,
      averageWatts: 200,
      averageHeartRate: 150,
      load: 80,
      file: { laps: ride.laps },
      icu: { ftp: FTP, weightedWatts: 210, streams: ride.streams },
      match: { planId, planWorkoutId: workout.id, decision: "confirmed" },
    });
    keys.set(shape.name, key);
  }
  await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
  return isoDay(today);
}

async function speak(scenario: Scenario, tag: LanguageTag) {
  const english = await createPhrasebook({ tag: "en", locale: "en-US" });
  const language = describeLanguage(tag);
  const book = await createPhrasebook({ tag, locale: language.defaultLocale });
  const page = scenario.page;
  await page
    .getByRole("navigation", { name: english.say("sidebar.navigation") })
    .getByRole("button", { name: english.say("sidebar.views.settings"), exact: true })
    .click();
  await page.getByRole("combobox", { name: english.say("settings.language.title") }).click();
  await page.getByRole("option", { name: language.endonym, exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", tag, { timeout: 15_000 });
  await page
    .getByRole("navigation", { name: book.say("sidebar.navigation") })
    .getByRole("button", { name: book.say("sidebar.views.activityReview"), exact: true })
    .click();
  await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

function table(scenario: Scenario, key: string): Locator {
  return scenario.page.locator(`[data-ride-detail="${key}"] [data-planned-done="laps"] table`);
}

async function layout(scenario: Scenario, key: string) {
  return table(scenario, key).evaluate((element) => {
    const scroller = element.parentElement;
    const card = element.closest("[data-planned-done]");
    const [title, , , difference] = element.querySelectorAll("thead th");
    if (scroller === null || card === null || title === undefined || difference === undefined) {
      throw new TypeError("The table has no card, title or Difference column");
    }
    const lines = (range: Range) =>
      new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    const part = (node: Node, start: number, end: number) => {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      return range;
    };
    const titleRange = document.createRange();
    titleRange.selectNodeContents(title);
    const broken: string[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      for (const match of text.matchAll(
        /\d+[\s\u2060]*[–〜~→-][\s\u2060]*\d+(?:\s?(?:W|%))?|\d+\s?(?:W|%)/gu,
      )) {
        if (lines(part(node, match.index, match.index + match[0].length)) > 1) {
          broken.push(match[0]);
        }
      }
    }
    const lonely: string[] = [];
    for (const label of element.querySelectorAll("tbody th")) {
      const shown: { bottom: number; text: string }[] = [];
      const texts = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
        const text = node.textContent ?? "";
        for (let index = 0; index < text.length; index += 1) {
          const glyph = text.charAt(index);
          if (/[\s\u2060]/u.test(glyph)) continue;
          const box = part(node, index, index + 1).getBoundingClientRect();
          const line = shown.at(-1);
          if (line === undefined || (box.top + box.bottom) / 2 > line.bottom) {
            shown.push({ bottom: box.bottom, text: glyph });
          } else {
            line.text += glyph;
          }
        }
      }
      if (shown.some((line) => /^[\d\p{Pd}〜~]+$/u.test(line.text))) {
        lonely.push(label.textContent ?? "");
      }
    }
    for (const row of element.querySelectorAll(
      'tbody tr:is([data-difference="off"], [data-difference="not-done"])',
    )) {
      const cell = row.lastElementChild;
      const dot = cell?.querySelector('[aria-hidden="true"]')?.firstElementChild ?? null;
      let said: Node | null = null;
      if (cell !== null) {
        const texts = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) said = node;
      }
      if (dot === null || said === null) {
        throw new TypeError("An off-plan row has no Difference dot or text");
      }
      const text = said.textContent ?? "";
      let start = 0;
      for (const half of text.split(" · ")) {
        if (lines(part(said, start, start + half.length)) > 1) broken.push(half);
        start += half.length + " · ".length;
      }
      const first = part(said, 0, 1).getBoundingClientRect();
      const mark = dot.getBoundingClientRect();
      const offCentre = (mark.top + mark.bottom) / 2 - (first.top + first.bottom) / 2;
      if (Math.abs(offCentre) > 2) broken.push(`● ${text}`);
    }
    const box = card.getBoundingClientRect();
    const clipped: string[] = [];
    for (let parent = card.parentElement; parent !== null; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowX === "visible") continue;
      const left = parent.getBoundingClientRect().left + parent.clientLeft;
      const outside = box.left < left - 1 || box.right > left + parent.clientWidth + 1;
      if (outside || parent.scrollWidth > parent.clientWidth) {
        clipped.push(`${parent.tagName} ${parent.className}`);
      }
    }
    scroller.scrollLeft = scroller.scrollWidth;
    const right = (target: Element) => Math.round(target.getBoundingClientRect().right);
    const measured = {
      scrolls: getComputedStyle(scroller).overflowX === "auto",
      sideways: scroller.scrollWidth - scroller.clientWidth,
      differenceRight: right(difference),
      scrollerRight: right(scroller),
      cardRight: right(card),
      pageSideways: document.documentElement.scrollWidth - window.innerWidth,
      titleLines: lines(titleRange),
      broken,
      lonely,
      clipped,
    };
    scroller.scrollLeft = 0;
    return measured;
  });
}

for (const theme of ["light", "dark"] as const) {
  for (const tag of LANGUAGES) {
    test(`keeps the planned against done table inside its card at 1180 and 960, with no row label's number alone on a line, and every column in reach at 760, in ${tag} (${theme})${HYPHENATED.has(tag) ? " @macos-only" : ""}`, async ({
      playwright,
    }) => {
      test.setTimeout(240_000);
      const keys = new Map<string, string>();
      const scenario = await launch(playwright, (backend) => seed(backend, keys), theme);
      try {
        const page = scenario.page;
        await speak(scenario, tag);
        const measured = [];
        for (const width of WIDTHS) {
          await scenario.fixture.setViewport(width, 1400);
          for (const shape of SHAPES) {
            const key = keys.get(shape.name) ?? "";
            await page.locator(`[data-ride-id="${key}"]`).click();
            await expect(table(scenario, key)).toBeVisible({ timeout: 20_000 });
            await expect(table(scenario, key).locator("tbody tr")).not.toHaveCount(0);
            if (tag === "de" && width !== SMALLEST_WIDTH) {
              await snap(
                scenario,
                `planned-vs-done-${tag}-${shape.name}-${width}-${theme}`,
                page.locator(`[data-ride-detail="${key}"] [data-planned-done]`),
              );
            }
            const shown = await layout(scenario, key);
            const fits =
              shown.differenceRight <= shown.scrollerRight &&
              shown.scrollerRight <= shown.cardRight &&
              shown.pageSideways === 0 &&
              shown.broken.length === 0 &&
              shown.clipped.length === 0 &&
              (width === SMALLEST_WIDTH || shown.lonely.length === 0) &&
              (shown.sideways === 0 || (width === SMALLEST_WIDTH && shown.scrolls)) &&
              (tag !== "en" || width !== DEFAULT_WIDTH || shown.titleLines === 1);
            measured.push({ width, shape: shape.name, fits, ...shown });
          }
        }
        expect(measured.filter((entry) => !entry.fits)).toEqual([]);
      } finally {
        await close(scenario);
      }
    });
  }
}
