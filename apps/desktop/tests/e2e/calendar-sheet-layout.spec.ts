import { expect, test, type Locator, type Page } from "@playwright/test";
import type { PlanMirrorEvent } from "@enduragent/engine";
import {
  cell,
  close,
  isoDay,
  launch,
  openCalendar,
  openWorkoutCard,
  snap,
  type Scenario,
} from "../helpers/calendar-app.js";
import { recordScreencast } from "../helpers/screencast.js";

const MONDAY = 19980105;
const HEIGHT = 860;

interface Edge {
  readonly left: number;
  readonly right: number;
  readonly width: number;
}

interface Layout {
  readonly region: Edge;
  readonly sheet: Edge;
  readonly page: Edge;
  readonly sheetShadow: string;
  readonly sideways: number;
}

async function settled(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

async function resize(scenario: Scenario, width: number) {
  await scenario.fixture.setViewport(width, HEIGHT);
  await settled(scenario.page);
}

async function layoutOf(page: Page, sheetSelector: string): Promise<Layout> {
  await settled(page);
  return page.evaluate((selector) => {
    const edge = (node: Element | null | undefined, label: string) => {
      if (node === null || node === undefined) throw new TypeError(`missing ${label}`);
      const box = node.getBoundingClientRect();
      return { left: box.left, right: box.right, width: box.width };
    };
    const sheet = document.querySelector(selector);
    return {
      region: edge(document.querySelector("[data-calendar-grid]")?.parentElement, "week grid"),
      sheet: edge(sheet, selector),
      page: edge(document.querySelector("section.calendar-view"), "Calendar page"),
      sheetShadow: sheet === null ? "" : getComputedStyle(sheet).boxShadow,
      sideways: document.documentElement.scrollWidth - window.innerWidth,
    };
  }, sheetSelector);
}

function castsShadow(boxShadow: string): boolean {
  return boxShadow
    .split(/,(?![^(]*\))/u)
    .map((layer) => layer.trim())
    .some((layer) => layer !== "none" && !layer.startsWith("rgba(0, 0, 0, 0)"));
}

async function expectDocked(page: Page, sheetSelector: string, width: number, name: string) {
  const layout = await layoutOf(page, sheetSelector);
  expect(
    layout.region.right,
    `the week grid runs under the ${name} sheet, hiding the last days of the week`,
  ).toBeLessThanOrEqual(layout.sheet.left + 1);
  expect(Math.round(layout.sheet.width), `the ${name} sheet is ${width} px wide`).toBe(width);
  expect(castsShadow(layout.sheetShadow), `the docked ${name} sheet casts a shadow`).toBe(false);
  expect(layout.sideways, "the window scrolls sideways").toBeLessThanOrEqual(0);
}

async function expectFullWidth(page: Page, sheetSelector: string, name: string) {
  const layout = await layoutOf(page, sheetSelector);
  expect(
    Math.abs(layout.sheet.width - layout.page.width),
    `the ${name} sheet fills the Calendar page on a narrow window`,
  ).toBeLessThanOrEqual(1);
  expect(layout.sideways, "the window scrolls sideways").toBeLessThanOrEqual(0);
}

async function expectUndocked(page: Page) {
  await settled(page);
  const gap = await page.evaluate(() => {
    const region = document.querySelector("[data-calendar-grid]")?.parentElement;
    const section = document.querySelector("section.calendar-view");
    if (region === null || region === undefined || section === null) return null;
    return section.getBoundingClientRect().right - region.getBoundingClientRect().right;
  });
  expect(gap, "the week grid or the Calendar page is missing").not.toBeNull();
  expect(gap, "the week grid keeps the space of a closed sheet").toBeLessThanOrEqual(40);
  await expect(page.locator("[data-calendar-more]"), "a fade shows with no sheet open").toHaveCount(
    0,
  );
}

async function expectFocusKept(page: Page, change: () => Promise<void>) {
  await page.evaluate(() => document.activeElement?.setAttribute("data-focus-before", ""));
  await change();
  expect(
    await page.evaluate(() => document.activeElement?.hasAttribute("data-focus-before") === true),
    "resizing the window moved keyboard focus",
  ).toBe(true);
  await page.evaluate(() =>
    document.querySelector("[data-focus-before]")?.removeAttribute("data-focus-before"),
  );
}

function scroller(page: Page): Locator {
  return page.locator("[data-calendar-scroller]");
}

async function scrollGridTo(page: Page, end: "start" | "end") {
  await scroller(page).evaluate((node, to) => {
    node.scrollLeft = to === "start" ? 0 : node.scrollWidth;
  }, end);
}

async function expectWeekdaysBeside(page: Page, sheetSelector: string) {
  const sheetLeft = (await layoutOf(page, sheetSelector)).sheet.left;
  const heads = page.locator("[data-calendar-grid] > [role=columnheader]");
  await expect(heads).toHaveCount(8);
  for (let index = 1; index < 8; index += 1) {
    const head = heads.nth(index);
    await head.evaluate((node) => node.scrollIntoView({ block: "nearest", inline: "nearest" }));
    const box = await head.boundingBox();
    if (box === null) throw new TypeError("weekday header has no box");
    expect(
      box.x + box.width,
      `${await head.innerText()} is hidden under the sheet after scrolling to it`,
    ).toBeLessThanOrEqual(sheetLeft + 1);
  }
}

async function expectEdgeFadeAndStickyWeeks(page: Page) {
  const fade = page.locator("[data-calendar-more]");
  await scrollGridTo(page, "start");
  await expect(fade, "no fade hints at the hidden days on the right").toHaveCount(1);
  await scrollGridTo(page, "end");
  await expect(fade, "the fade stays after the last day is in view").toHaveCount(0);
  const offsets = await page.evaluate(() => {
    const view = document.querySelector("[data-calendar-scroller]")?.getBoundingClientRect();
    const week = document.querySelector("[data-calendar-grid] [role=rowheader]");
    const corner = document.querySelector("[data-calendar-grid] > [role=columnheader]");
    return view === undefined || week === null || corner === null
      ? null
      : [week, corner].map((node) => node.getBoundingClientRect().left - view.left);
  });
  expect(offsets, "the grid or its Training Week column is missing").not.toBeNull();
  for (const offset of offsets ?? []) {
    expect(
      Math.abs(offset),
      "the Training Week column scrolls away with the days",
    ).toBeLessThanOrEqual(1);
  }
  await scrollGridTo(page, "start");
}

function weekday(dateKey: number): number {
  const text = String(dateKey);
  return new Date(
    Date.UTC(Number(text.slice(0, 4)), Number(text.slice(4, 6)) - 1, Number(text.slice(6, 8))),
  ).getUTCDay();
}

async function scrollLeftOf(page: Page): Promise<number> {
  await settled(page);
  return scroller(page).evaluate((node) => node.scrollLeft);
}

async function saturdayCard(scenario: Scenario): Promise<Locator> {
  const keys = await scenario.page
    .locator("[role=cell][data-date-key]")
    .evaluateAll((cells) =>
      cells
        .filter((node) => node.querySelector("[data-workout-id]") !== null)
        .map((node) => Number(node.getAttribute("data-date-key"))),
    );
  const saturday = keys.find((key) => weekday(key) === 6);
  if (saturday === undefined) throw new TypeError("No Saturday workout in the shown weeks");
  return cell(scenario, saturday).locator("[data-workout-id]").first();
}

async function expectCardInView(page: Page, card: Locator, sheetSelector: string) {
  await expect
    .poll(
      async () => {
        const [box, view, week, sheet] = await Promise.all([
          card.boundingBox(),
          scroller(page).boundingBox(),
          page.locator("[data-calendar-grid] [role=rowheader]").first().boundingBox(),
          page.locator(sheetSelector).boundingBox(),
        ]);
        if (box === null || view === null || week === null || sheet === null) return "no box";
        const right = box.x + box.width;
        if (box.x < week.x + week.width - 1) return "under the Training Week column";
        if (right > view.x + view.width + 1) return "past the grid's right edge";
        if (right > sheet.x + 1) return "under the sheet";
        return "in view";
      },
      { message: "the opened workout is not fully in view", timeout: 5_000 },
    )
    .toBe("in view");
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`Calendar side sheets beside the week (${colorScheme})`, () => {
    test("Approve docks beside the week at 1400 and fills the page below 760", async ({
      playwright,
    }) => {
      const scenario = await launch(
        playwright,
        async (backend) => {
          const seed = await backend.seedActiveTraining();
          if (seed.planId === null) throw new TypeError("Training Plan was not activated");
          await backend.calendarIdle();
          return isoDay(MONDAY);
        },
        colorScheme,
        { waitForApprove: true },
      );
      try {
        const page = scenario.page;
        await resize(scenario, 1400);
        await openCalendar(scenario);
        await expect(page.locator("[data-approve-sheet]")).toBeVisible();
        await expectDocked(page, "[data-approve-sheet]", 400, "Approve");
        await expectWeekdaysBeside(page, "[data-approve-sheet]");
        await snap(scenario, `sheet-layout-approve-1400-${colorScheme}`);
        for (const width of [960, 760]) {
          await resize(scenario, width);
          await expectFullWidth(page, "[data-approve-sheet]", "Approve");
          await snap(scenario, `sheet-layout-approve-${width}-${colorScheme}`);
        }
      } finally {
        await close(scenario);
      }
    });

    test("Approve and Plan details dock beside the week at 1180", async ({
      playwright,
    }, testInfo) => {
      const scenario = await launch(
        playwright,
        async (backend) => {
          const seed = await backend.seedActiveTraining();
          if (seed.planId === null) throw new TypeError("Training Plan was not activated");
          await backend.calendarIdle();
          return isoDay(MONDAY);
        },
        colorScheme,
        { waitForApprove: true },
      );
      const context = scenario.browser.contexts()[0];
      if (context === undefined) throw new TypeError("No browser context");
      const stopVideo = await recordScreencast(context, scenario.page, { testInfo });
      try {
        const page = scenario.page;
        await resize(scenario, 1180);
        await openCalendar(scenario);
        const approve = page.locator("[data-approve-sheet]");
        await expect(approve).toBeVisible();
        await expectDocked(page, "[data-approve-sheet]", 400, "Approve");
        await expect(page.getByText("Waiting for Approve").first()).toBeVisible();
        await snap(scenario, `sheet-layout-approve-1180-${colorScheme}`);
        await expectEdgeFadeAndStickyWeeks(page);
        await expectWeekdaysBeside(page, "[data-approve-sheet]");
        await approve.getByRole("button", { name: "Not now", exact: true }).click();
        await expect(approve).toBeHidden();
        await expectUndocked(page);
        await page.getByRole("button", { name: "Plan details", exact: true }).click();
        await expect(page.locator("[data-plan-details]")).toBeVisible();
        await expectDocked(page, "[data-plan-details]", 440, "Plan details");
        await snap(scenario, `sheet-layout-details-1180-${colorScheme}`);
      } finally {
        await stopVideo(testInfo.outputPath("video.webm")).catch(() => undefined);
        await close(scenario);
      }
    });

    test("keeps the opened Saturday workout in view at 1180 and docks Set FTP at 560", async ({
      playwright,
    }, testInfo) => {
      const scenario = await launch(
        playwright,
        async (backend) => {
          const seed = await backend.seedActiveTraining();
          if (seed.planId === null) throw new TypeError("Training Plan was not activated");
          await backend.calendarIdle();
          backend.icuFtp.settings = {
            id: 77,
            ftp: 210,
            indoorFtp: null,
            updated: "1998-01-02T08:00:00.000+00:00",
          };
          await backend.syncFtp();
          return isoDay(MONDAY);
        },
        colorScheme,
      );
      const context = scenario.browser.contexts()[0];
      if (context === undefined) throw new TypeError("No browser context");
      const stopVideo = await recordScreencast(context, scenario.page, { testInfo });
      try {
        const page = scenario.page;
        await resize(scenario, 1180);
        await openCalendar(scenario);
        const card = await saturdayCard(scenario);
        await openWorkoutCard(page, card);
        const sheet = "[data-workout-sheet]";
        await expectDocked(page, sheet, 400, "Workout");
        await expectCardInView(page, card, sheet);
        await snap(scenario, `sheet-layout-workout-1180-${colorScheme}`);
        await expectFocusKept(page, async () => {
          await resize(scenario, 1400);
          await expectCardInView(page, card, sheet);
          await resize(scenario, 1180);
          await expectCardInView(page, card, sheet);
        });
        await resize(scenario, 960);
        await expectFullWidth(page, sheet, "Workout");
        await resize(scenario, 1180);
        await expectCardInView(page, card, sheet);
        await scrollGridTo(page, "start");
        await page.getByRole("button", { name: "Next week", exact: true }).click();
        await expect(cell(scenario, 19980126), "Next week did not page the grid").toBeAttached();
        await expect(page.locator(sheet)).toBeVisible();
        await expect(card).toBeVisible();
        expect(
          await scrollLeftOf(page),
          "paging weeks pulled the grid back to the opened workout",
        ).toBeLessThanOrEqual(1);
        await page.locator(sheet).getByRole("button", { name: "FTP history", exact: true }).click();
        await expect(page.locator("[data-ftp-sheet]")).toBeVisible();
        const layout = await layoutOf(page, "[data-ftp-sheet]");
        expect(
          layout.page.width,
          "the Calendar page is narrower than the Set FTP dock breakpoint at 1180",
        ).toBeGreaterThanOrEqual(920);
        await expectDocked(page, "[data-ftp-sheet]", 560, "Set FTP");
        await expectCardInView(page, card, "[data-ftp-sheet]");
        await snap(scenario, `sheet-layout-ftp-1180-${colorScheme}`);
        await page
          .locator("[data-ftp-sheet]")
          .getByRole("button", { name: "Close", exact: true })
          .click();
        await expect(page.locator("[data-ftp-sheet]")).toBeHidden();
        await expectDocked(page, sheet, 400, "Workout");
        await page.locator(sheet).getByRole("button", { name: "Close", exact: true }).click();
        await expect(page.locator(sheet)).toBeHidden();
        await expectUndocked(page);
      } finally {
        await stopVideo(testInfo.outputPath("video.webm")).catch(() => undefined);
        await close(scenario);
      }
    });

    test("docks the changed-in-intervals.icu sheet beside the week at 1180", async ({
      playwright,
    }) => {
      let edited: PlanMirrorEvent | undefined;
      const scenario = await launch(
        playwright,
        async (backend, calendar) => {
          const seed = await backend.seedActiveTraining();
          const planId = seed.planId;
          if (planId === null) throw new TypeError("Training Plan was not activated");
          await backend.calendarIdle();
          edited = calendar.events
            .filter(
              (event) =>
                event.externalId?.includes(planId) === true &&
                event.dateKey > MONDAY &&
                weekday(event.dateKey) === 6,
            )
            .sort((left, right) => left.dateKey - right.dateKey)[0];
          if (edited?.durationS == null) throw new TypeError("No workout on intervals.icu");
          calendar.editByAthlete(edited.id, { durationS: edited.durationS - 900 });
          await backend.calendarRun();
          return isoDay(MONDAY);
        },
        colorScheme,
      );
      try {
        if (edited === undefined) throw new TypeError("No edited workout");
        const page = scenario.page;
        await resize(scenario, 1180);
        await openCalendar(scenario);
        const changed = cell(scenario, edited.dateKey).locator("[data-workout-id]").first();
        await changed.click();
        await expect(page.locator("[data-change-sheet]")).toHaveAttribute(
          "data-change-sheet",
          "edited",
        );
        await expectDocked(page, "[data-change-sheet]", 400, "Changed in intervals.icu");
        await expectCardInView(page, changed, "[data-change-sheet]");
        await snap(scenario, `sheet-layout-change-1180-${colorScheme}`);
      } finally {
        await close(scenario);
      }
    });
    test("keeps a workout moved in intervals.icu in view where it now sits", async ({
      playwright,
    }) => {
      const SUNDAY = 19980111;
      const scenario = await launch(
        playwright,
        async (backend, calendar) => {
          const seed = await backend.seedActiveTraining();
          const planId = seed.planId;
          if (planId === null) throw new TypeError("Training Plan was not activated");
          await backend.calendarIdle();
          const moved = calendar.events
            .filter(
              (event) =>
                event.externalId?.includes(planId) === true &&
                event.dateKey > MONDAY &&
                event.dateKey < SUNDAY,
            )
            .sort((left, right) => left.dateKey - right.dateKey)[0];
          if (moved === undefined) throw new TypeError("No workout on intervals.icu");
          calendar.editByAthlete(moved.id, { dateKey: SUNDAY });
          await backend.calendarRun();
          return isoDay(MONDAY);
        },
        colorScheme,
      );
      try {
        const page = scenario.page;
        await resize(scenario, 1180);
        await openCalendar(scenario);
        const movedIn = cell(scenario, SUNDAY).locator("[data-moved-in]").first();
        await expect(movedIn, "the moved workout does not show on Sunday").toBeVisible();
        await movedIn.click();
        await expect(page.locator("[data-change-sheet]")).toBeVisible();
        await expectDocked(page, "[data-change-sheet]", 400, "Changed in intervals.icu");
        await expectCardInView(page, movedIn, "[data-change-sheet]");
      } finally {
        await close(scenario);
      }
    });
  });
}
