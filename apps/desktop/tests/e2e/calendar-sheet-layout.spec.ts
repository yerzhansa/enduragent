import { expect, test, type Locator, type Page } from "@playwright/test";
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
const FADE = 24;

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

const SETTLE = { timeout: 5_000 } as const;

async function expectDocked(page: Page, sheetSelector: string, width: number, name: string) {
  await expect(async () => {
    const layout = await layoutOf(page, sheetSelector);
    expect(
      layout.region.right,
      `the week grid runs under the ${name} sheet, hiding the last days of the week`,
    ).toBeLessThanOrEqual(layout.sheet.left + 1);
    expect(Math.round(layout.sheet.width), `the ${name} sheet is ${width} px wide`).toBe(width);
    expect(castsShadow(layout.sheetShadow), `the docked ${name} sheet casts a shadow`).toBe(false);
    expect(layout.sideways, "the window scrolls sideways").toBeLessThanOrEqual(0);
  }).toPass(SETTLE);
}

async function expectFullWidth(page: Page, sheetSelector: string, name: string) {
  await expect(async () => {
    const layout = await layoutOf(page, sheetSelector);
    expect(
      Math.abs(layout.sheet.width - layout.page.width),
      `the ${name} sheet fills the Calendar page on a narrow window`,
    ).toBeLessThanOrEqual(1);
    expect(layout.sideways, "the window scrolls sideways").toBeLessThanOrEqual(0);
  }).toPass(SETTLE);
}

async function expectUndocked(page: Page) {
  await expect(async () => {
    await settled(page);
    const gap = await page.evaluate(() => {
      const region = document.querySelector("[data-calendar-grid]")?.parentElement;
      const section = document.querySelector("section.calendar-view");
      if (region === null || region === undefined || section === null) return null;
      return section.getBoundingClientRect().right - region.getBoundingClientRect().right;
    });
    expect(gap, "the week grid or the Calendar page is missing").not.toBeNull();
    expect(gap, "the week grid keeps the space of a closed sheet").toBeLessThanOrEqual(40);
  }).toPass(SETTLE);
  await expect(page.locator("[data-calendar-more]"), "a fade shows with no sheet open").toHaveCount(
    0,
  );
}

const STEPPER = ["Previous week", "Today", "Next week"] as const;

async function expectStepper(page: Page, enabled: boolean, why: string) {
  for (const name of STEPPER) {
    const button = page.getByRole("button", { name, exact: true });
    if (enabled) await expect(button, `${name} is disabled ${why}`).toBeEnabled();
    else await expect(button, `${name} still pages the hidden grid ${why}`).toBeDisabled();
  }
}

async function expectContentCapped(page: Page, sheetSelector: string) {
  const width = await page
    .locator(`${sheetSelector} > *`)
    .first()
    .evaluate((node) => node.getBoundingClientRect().width);
  expect(width, "the full-width sheet's content runs past 560 px").toBeLessThanOrEqual(560);
}

async function expectHeadingFocused(page: Page, sheetSelector: string) {
  await expect(
    page.locator(`${sheetSelector} h2[tabindex="-1"]`),
    "keyboard focus did not move to the sheet heading when the week buttons paused",
  ).toBeFocused();
}

async function expectPinnedColumnDivider(page: Page) {
  await scrollGridTo(page, "start");
  const edges = await page.evaluate(() => {
    const heads = document.querySelectorAll(
      "[data-calendar-grid] > [role=row] > [role=columnheader]",
    );
    const corner = heads[0];
    const monday = heads[1];
    if (corner === undefined || monday === undefined) return null;
    return {
      cornerRight: corner.getBoundingClientRect().right,
      mondayLeft: monday.getBoundingClientRect().left,
      borders: [corner, ...document.querySelectorAll("[data-calendar-grid] [role=rowheader]")].map(
        (node) => getComputedStyle(node).borderRightWidth,
      ),
    };
  });
  expect(edges, "the grid header is missing").not.toBeNull();
  for (const border of edges?.borders ?? []) {
    expect(border, "the Training Week column has no right edge").toBe("1px");
  }
  const overlap = (edges?.cornerRight ?? 0) - (edges?.mondayLeft ?? 0);
  expect(overlap, "the Training Week edge and Monday's edge show as two lines").toBeGreaterThan(0);
  expect(overlap, "the Training Week edge and Monday's edge show as two lines").toBeLessThanOrEqual(
    1,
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
  const heads = page.locator("[data-calendar-grid] > [role=row] > [role=columnheader]");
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
    const corner = document.querySelector(
      "[data-calendar-grid] > [role=row] > [role=columnheader]",
    );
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

async function cardBeforeLastDay(scenario: Scenario, card = "[data-workout-id]"): Promise<Locator> {
  const dateKey = await scenario.page
    .locator("[data-calendar-grid] [role=row]")
    .evaluateAll((rows, selector) => {
      let column = -1;
      let found: string | null = null;
      for (const row of rows) {
        const days = [...row.querySelectorAll("[role=cell][data-date-key]")].slice(0, -1);
        for (let index = days.length - 1; index > column; index -= 1) {
          if (days[index]?.querySelector(selector) === null) continue;
          column = index;
          found = days[index]?.getAttribute("data-date-key") ?? null;
          break;
        }
      }
      return found;
    }, card);
  if (dateKey === null) throw new TypeError("No workout before the last day of a shown week");
  return cell(scenario, Number(dateKey)).locator(card).first();
}

async function expectCardInView(page: Page, card: Locator, sheetSelector: string) {
  await expect
    .poll(
      async () => {
        const [box, view, week, sheet, fades] = await Promise.all([
          card.boundingBox(),
          scroller(page).boundingBox(),
          page.locator("[data-calendar-grid] [role=rowheader]").first().boundingBox(),
          page.locator(sheetSelector).boundingBox(),
          page.locator("[data-calendar-more]").count(),
        ]);
        if (box === null || view === null || week === null || sheet === null) return "no box";
        const right = box.x + box.width;
        if (box.x < week.x + week.width - 1) return "under the Training Week column";
        if (right > view.x + view.width + 1) return "past the grid's right edge";
        if (right > sheet.x + 1) return "under the sheet";
        if (fades > 0 && right > view.x + view.width - FADE + 1) return "under the fade";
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
        await expectPinnedColumnDivider(page);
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
        const card = await cardBeforeLastDay(scenario);
        await openWorkoutCard(page, card);
        const sheet = "[data-workout-sheet]";
        const fade = page.locator("[data-calendar-more]");
        await expectDocked(page, sheet, 400, "Workout");
        await expect(fade, "no fade hints at the later days beside the Workout sheet").toHaveCount(
          1,
        );
        await expectCardInView(page, card, sheet);
        await snap(scenario, `sheet-layout-workout-1180-${colorScheme}`);
        await expectFocusKept(page, async () => {
          await resize(scenario, 1400);
          await expectCardInView(page, card, sheet);
          await resize(scenario, 1180);
          await expect(fade, "no fade hints at the later days after resizing back").toHaveCount(1);
          await expectCardInView(page, card, sheet);
        });
        await resize(scenario, 960);
        await expectFullWidth(page, sheet, "Workout");
        await expectContentCapped(page, sheet);
        await expectStepper(page, false, "while the Workout sheet fills the page");
        await resize(scenario, 1180);
        await expectStepper(page, true, "with the Workout sheet docked");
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
        ).toBeGreaterThanOrEqual(900);
        await expectDocked(page, "[data-ftp-sheet]", 560, "Set FTP");
        await expect(fade, "no fade hints at the later days beside Set FTP").toHaveCount(1);
        await expectCardInView(page, card, "[data-ftp-sheet]");
        await expectStepper(page, true, "with Set FTP docked");
        await resize(scenario, 1170);
        const narrower = await layoutOf(page, "[data-ftp-sheet]");
        expect(narrower.page.width, "a 1170 window no longer gives a 900-919 px page").toBeLessThan(
          920,
        );
        expect(narrower.page.width).toBeGreaterThanOrEqual(900);
        await expectDocked(page, "[data-ftp-sheet]", 560, "Set FTP");
        await resize(scenario, 1180);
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

    test("pauses the week buttons while the Workout sheet fills the page", async ({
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
      );
      try {
        const page = scenario.page;
        const sheet = "[data-workout-sheet]";
        await resize(scenario, 960);
        await openCalendar(scenario);
        await openWorkoutCard(page, await cardBeforeLastDay(scenario));
        await expectFullWidth(page, sheet, "Workout");
        await expectContentCapped(page, sheet);
        await expectStepper(page, false, "while the Workout sheet fills the page at 960");
        await expect(page.getByRole("button", { name: "Plan details", exact: true })).toBeEnabled();
        await snap(scenario, `sheet-layout-workout-960-${colorScheme}`);
        await resize(scenario, 760);
        await expectFullWidth(page, sheet, "Workout");
        await expectStepper(page, false, "while the Workout sheet fills the page at 760");
        await snap(scenario, `sheet-layout-workout-760-${colorScheme}`);
        await page.locator(sheet).getByRole("button", { name: "Close", exact: true }).click();
        await expect(page.locator(sheet)).toBeHidden();
        await expectStepper(page, true, "after the Workout sheet closed");
        await page.getByRole("button", { name: "Next week", exact: true }).click();
        await expect(cell(scenario, 19980126), "Next week did not page the grid").toBeAttached();
      } finally {
        await close(scenario);
      }
    });

    test("moves focus from the week buttons to the sheet heading when the sheet fills the page", async ({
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
        const next = page.getByRole("button", { name: "Next week", exact: true });
        await resize(scenario, 1180);
        await openCalendar(scenario);
        const approve = page.locator("[data-approve-sheet]");
        await expect(approve).toBeVisible();
        await expectStepper(page, true, "with the Approve sheet docked");
        await next.focus();
        await resize(scenario, 960);
        await expectFullWidth(page, "[data-approve-sheet]", "Approve");
        await expectStepper(page, false, "while the Approve sheet fills the page");
        await expectHeadingFocused(page, "[data-approve-sheet]");
        await expectContentCapped(page, "[data-approve-sheet]");
        await resize(scenario, 1180);
        await approve.getByRole("button", { name: "Not now", exact: true }).click();
        await expect(approve).toBeHidden();
        const sheet = "[data-workout-sheet]";
        await openWorkoutCard(page, await cardBeforeLastDay(scenario));
        await expectDocked(page, sheet, 400, "Workout");
        await expectStepper(page, true, "with the Workout sheet docked");
        await next.focus();
        await resize(scenario, 960);
        await expectFullWidth(page, sheet, "Workout");
        await expectStepper(page, false, "while the Workout sheet fills the page");
        await expectHeadingFocused(page, sheet);
      } finally {
        await close(scenario);
      }
    });

    test("pauses the week buttons while Set FTP fills the page over a docked Workout", async ({
      playwright,
    }) => {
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
      try {
        const page = scenario.page;
        const sheet = "[data-workout-sheet]";
        const ftp = page.locator("[data-ftp-sheet]");
        await resize(scenario, 1080);
        await openCalendar(scenario);
        await openWorkoutCard(page, await cardBeforeLastDay(scenario));
        await expectDocked(page, sheet, 400, "Workout");
        await expectStepper(page, true, "with the Workout sheet docked at 1080");
        await page.locator(sheet).getByRole("button", { name: "FTP history", exact: true }).click();
        await expect(ftp).toBeVisible();
        await expectFullWidth(page, "[data-ftp-sheet]", "Set FTP");
        await expectStepper(page, false, "while Set FTP fills the page at 1080");
        await snap(scenario, `sheet-layout-ftp-1080-${colorScheme}`);
        await ftp.getByRole("button", { name: "Close", exact: true }).click();
        await expect(ftp).toBeHidden();
        await expectStepper(page, true, "after Set FTP closed over the docked Workout sheet");
        await expectDocked(page, sheet, 400, "Workout");
      } finally {
        await close(scenario);
      }
    });

    test("docks the changed-in-intervals.icu sheet beside the week at 1180", async ({
      playwright,
    }) => {
      const scenario = await launch(
        playwright,
        async (backend, calendar) => {
          const seed = await backend.seedActiveTraining();
          const planId = seed.planId;
          if (planId === null) throw new TypeError("Training Plan was not activated");
          await backend.calendarIdle();
          const edits = [3, 6].map(
            (day) =>
              calendar.events
                .filter(
                  (event) =>
                    event.externalId?.includes(planId) === true &&
                    event.dateKey > MONDAY &&
                    weekday(event.dateKey) === day,
                )
                .sort((left, right) => left.dateKey - right.dateKey)[0],
          );
          for (const edited of edits) {
            if (edited?.durationS == null) throw new TypeError("No workout on intervals.icu");
            calendar.editByAthlete(edited.id, { durationS: edited.durationS - 900 });
          }
          await backend.calendarRun();
          return isoDay(MONDAY);
        },
        colorScheme,
      );
      try {
        const page = scenario.page;
        await resize(scenario, 1180);
        await openCalendar(scenario);
        const changed = await cardBeforeLastDay(scenario, '[data-copy="changed-in-intervals"]');
        await changed.click();
        await expect(page.locator("[data-change-sheet]")).toHaveAttribute(
          "data-change-sheet",
          "edited",
        );
        await expectDocked(page, "[data-change-sheet]", 400, "Changed in intervals.icu");
        await expect(
          page.locator("[data-calendar-more]"),
          "no fade hints at the later days beside the changed-in-intervals.icu sheet",
        ).toHaveCount(1);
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
