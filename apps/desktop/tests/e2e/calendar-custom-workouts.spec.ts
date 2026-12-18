import { dirname } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  close,
  isoDay,
  launch,
  openCalendar,
  snap,
  type Scenario,
} from "../helpers/calendar-app.js";
import {
  CustomWorkoutCalendarFake,
  planRides,
  type CustomEvent,
  type PlanRide,
} from "../helpers/custom-workouts-app.js";

const MONDAY = 19980105;
const TODAY = isoDay(MONDAY);
const WEDNESDAY = "1998-01-07";
const SATURDAY = "1998-01-10";
const INTERVALS = "2 × 10 min at 120 W";
const LONG_NAME = "Overunderoverunderoverunderoverunder threshold builder";

interface Launched {
  readonly scenario: Scenario;
  readonly custom: CustomWorkoutCalendarFake;
  readonly events: readonly CustomEvent[];
  readonly rides: readonly PlanRide[];
}

async function launchWith(
  playwright: Parameters<typeof launch>[0],
  options: {
    readonly withPlan: boolean;
    readonly seed: (
      custom: CustomWorkoutCalendarFake,
      rides: readonly PlanRide[],
    ) => Promise<CustomEvent[]>;
  },
): Promise<Launched> {
  let custom: CustomWorkoutCalendarFake | undefined;
  let events: CustomEvent[] = [];
  let rides: PlanRide[] = [];
  const scenario = await launch(
    playwright,
    async (backend, _calendar, databasePath) => {
      custom = new CustomWorkoutCalendarFake(dirname(databasePath));
      if (options.withPlan) {
        await backend.seedActiveTraining();
        rides = await planRides(databasePath, TODAY);
      }
      events = await options.seed(custom, rides);
      return TODAY;
    },
    "light",
    { wrapScript: (script) => custom?.wrap(script) ?? script },
  );
  if (custom === undefined) throw new TypeError("The custom workout calendar did not start.");
  return { scenario, custom, events, rides };
}

function tile(page: Page, event: CustomEvent) {
  return page.locator(`[data-custom-event-id="${event.id}"]`);
}

async function reload(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
}

async function notNow(page: Page): Promise<void> {
  const later = page
    .locator("[data-approve-sheet]")
    .getByRole("button", { name: "Not now", exact: true });
  if (await later.isVisible()) await later.click();
}

const fifty = (custom: CustomWorkoutCalendarFake, date = WEDNESDAY, name = INTERVALS) =>
  custom.add({ name, date, movingTime: 3_000 });

const GONE = "Not on intervals.icu";

async function expectGone(sheet: Locator, custom: CustomWorkoutCalendarFake): Promise<void> {
  await expect(sheet.getByRole("status")).toHaveText(GONE);
  await expect(sheet.locator("[data-custom-changed]")).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: /^(Keep|Restore) /u })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Remove…" })).toBeEnabled();
  await expect(sheet.getByRole("button", { name: "Close", exact: true })).toBeEnabled();
  const onBody = () => sheet.page().evaluate(() => document.activeElement === document.body);
  await expect.poll(onBody, { message: "focus is on the page body" }).toBe(false);
  expect(custom.updates, "nothing is written to intervals.icu").toEqual([]);
  expect(custom.deletes).toEqual([]);
}

test.describe("custom workouts in Calendar", () => {
  test("US10.1 FR-039: custom workouts show with no Plan, with a Custom badge and their own time", async ({
    playwright,
  }) => {
    const run = await launchWith(playwright, {
      withPlan: false,
      seed: async (custom) => [await fifty(custom)],
    });
    try {
      const [event] = run.events;
      if (event === undefined) throw new TypeError("No custom workout");
      await openCalendar(run.scenario);
      const page = run.scenario.page;
      await expect(page.getByRole("heading", { name: "No Plan yet" })).toBeVisible();
      await expect(tile(page, event)).toContainText(`Custom${INTERVALS}50m`);
      const row = tile(page, event).locator("xpath=ancestor::*[@role='row'][1]");
      await expect(row.getByRole("rowheader")).toContainText("Custom 50m");
      await expect(row.getByRole("rowheader")).not.toContainText("Nothing planned");
      await snap(run.scenario, "custom-no-plan");
    } finally {
      await close(run.scenario);
    }
  });

  test("US10.2 FR-040: a custom workout stays when the Plan is changed, replaced or ended", async ({
    playwright,
  }) => {
    const run = await launchWith(playwright, {
      withPlan: true,
      seed: async (custom, rides) => {
        const saturday = rides.find(({ date }) => date === SATURDAY);
        if (saturday === undefined) throw new TypeError("The Plan has no Saturday ride");
        return [
          await fifty(custom),
          await custom.add({
            name: "Group ride sim",
            date: SATURDAY,
            movingTime: 7_200,
            replaces: { planWorkoutId: saturday.id, name: saturday.name },
          }),
        ];
      },
    });
    try {
      const [first, group] = run.events;
      const saturday = run.rides.find(({ date }) => date === SATURDAY);
      if (first === undefined || group === undefined || saturday === undefined)
        throw new TypeError("Missing seed");
      const { page, backend } = run.scenario;
      await openCalendar(run.scenario);
      await notNow(page);
      await expect(tile(page, first)).toBeVisible();
      const planRide = page.locator(`[data-workout-id="${saturday.id}"]`);
      await expect(planRide).toHaveAttribute("data-replaced-by", "Group ride sim");
      await expect(planRide).toContainText(`${saturday.name}Replaced by Group ride sim`);
      const week = tile(page, first).locator("xpath=ancestor::*[@role='row'][1]");
      await expect(week.getByRole("rowheader")).toContainText("Custom 2h 50m");
      await snap(run.scenario, "custom-with-plan");

      const library = async () => {
        const { active } = await backend.library();
        if (active === null) throw new TypeError("No Plan is active");
        return active;
      };
      const wednesday = run.rides.find(({ date }) => date === WEDNESDAY);
      if (wednesday === undefined) throw new TypeError("The Plan has no Wednesday ride");
      const moved = await backend.script.onRequest({
        method: "plan.calendar",
        params: {
          action: "move-workout",
          planId: (await library()).planId,
          planWorkoutId: wednesday.id,
          toDateKey: 19980108,
          swap: false,
        },
      });
      expect(JSON.parse(moved[0] ?? "null")).toMatchObject({ status: "moved" });
      await reload(page);
      await expect(
        page.locator(`[data-date-key="19980108"] [data-workout-id="${wednesday.id}"]`),
      ).toBeVisible();
      await expect(tile(page, first), "the Plan changed").toBeVisible();
      await expect(tile(page, group)).toBeVisible();

      const next = await backend.seedTrainingCreation();
      const replaced = await backend.activateCreation(next, await backend.previewCreation(next));
      expect(replaced).toMatchObject({ status: "activated" });
      await reload(page);
      await expect(page.locator(`[data-workout-id="${saturday.id}"]`)).toHaveCount(0);
      await expect(tile(page, first), "the Plan was replaced").toBeVisible();
      await expect(tile(page, group)).toBeVisible();

      const active = await library();
      const ended = await backend.script.onRequest({
        method: "plan.close",
        params: {
          commandId: "custom-workouts-end",
          planId: active.planId,
          expectedVersion: active.version,
        },
      });
      expect(JSON.parse(ended[0] ?? "null")).toMatchObject({ status: "closed" });
      await reload(page);
      await expect(page.getByRole("heading", { name: "Plan ended" })).toBeVisible();
      await expect(tile(page, first), "the Plan ended").toBeVisible();
      await expect(tile(page, group)).toBeVisible();
      await snap(run.scenario, "custom-after-end");
    } finally {
      await close(run.scenario);
    }
  });

  test("US10.3 FR-042: a workout changed in intervals.icu can be kept or restored", async ({
    playwright,
  }) => {
    const run = await launchWith(playwright, {
      withPlan: false,
      seed: async (custom) => {
        const restore = await fifty(custom);
        const keep = await fifty(custom, "1998-01-08", "Steady tempo");
        custom.editInIntervals(restore.id, { movingTime: 2_400 });
        custom.editInIntervals(keep.id, { movingTime: 2_400 });
        return [restore, keep];
      },
    });
    try {
      const [restore, keep] = run.events;
      if (restore === undefined || keep === undefined) throw new TypeError("Missing seed");
      const page = run.scenario.page;
      await openCalendar(run.scenario);

      await tile(page, restore).click();
      const sheet = page.getByRole("dialog", { name: INTERVALS });
      await expect(sheet).toContainText("Changed in intervals.icu. It’s now 40m.");
      await snap(run.scenario, "custom-changed");
      await sheet.getByRole("button", { name: "Restore 50m" }).click();
      await expect(sheet).toContainText("Restored to 50m on intervals.icu.");
      expect(run.custom.events.get(restore.id)?.movingTime).toBe(3_000);
      await expect(sheet.getByRole("button", { name: "Keep 40m" })).toHaveCount(0);
      await sheet.getByRole("button", { name: "Close" }).click();

      await tile(page, keep).click();
      const other = page.getByRole("dialog", { name: "Steady tempo" });
      await other.getByRole("button", { name: "Keep 40m" }).click();
      await expect(other).toContainText("Kept your 40m version from intervals.icu.");
      expect(run.custom.events.get(keep.id)?.movingTime).toBe(2_400);
      await other.getByRole("button", { name: "Close" }).click();
      await tile(page, keep).click();
      await expect(page.getByRole("dialog", { name: "Steady tempo" })).not.toContainText(
        "Changed in intervals.icu",
      );
    } finally {
      await close(run.scenario);
    }
  });

  for (const outcome of ["fails", "lands"] as const) {
    test(`FR-042: a Restore that ${outcome === "fails" ? "fails" : "succeeds"} after the Calendar pages away still says so`, async ({
      playwright,
    }) => {
      const run = await launchWith(playwright, {
        withPlan: false,
        seed: async (custom) => {
          const restore = await fifty(custom);
          custom.editInIntervals(restore.id, { movingTime: 2_400 });
          return [restore, await fifty(custom, "1998-02-11", "Far tempo")];
        },
      });
      try {
        const [restore, far] = run.events;
        if (restore === undefined || far === undefined) throw new TypeError("Missing seed");
        const page = run.scenario.page;
        await openCalendar(run.scenario);
        let release: () => void = () => undefined;
        run.custom.holdNextUpdate(new Promise((resolve) => (release = resolve)), outcome);
        await tile(page, restore).click();
        const sheet = page.getByRole("dialog", { name: INTERVALS });
        await sheet.getByRole("button", { name: "Restore 50m" }).click();
        await expect(sheet.getByRole("button", { name: /Restoring/u })).toBeDisabled();
        await expect(sheet.getByRole("button", { name: "Close", exact: true })).toBeDisabled();
        const next = page.getByRole("button", { name: "Next week", exact: true });
        for (let week = 0; week < 8 && (await tile(page, far).count()) === 0; week += 1) {
          await next.click();
          await expect(page.locator("[data-calendar-state=ready]")).toBeVisible();
        }
        await expect(tile(page, far)).toBeVisible();
        await expect(tile(page, restore)).toHaveCount(0);
        release();
        await expect(sheet).toContainText(
          outcome === "fails"
            ? "Couldn’t reach intervals.icu, so nothing changed."
            : "Restored to 50m on intervals.icu.",
        );
        expect(run.custom.events.get(restore.id)?.movingTime).toBe(
          outcome === "fails" ? 2_400 : 3_000,
        );
        await expect(next).toBeFocused();
        await expect(sheet.getByRole("button", { name: "Close", exact: true })).toBeEnabled();
        await snap(run.scenario, `custom-restore-${outcome}-away`);
        await sheet.getByRole("button", { name: "Show the week of Wed 7 Jan" }).click();
        await expect(tile(page, restore)).toBeVisible();
        await expect(sheet.getByRole("button", { name: "Show the week of Wed 7 Jan" })).toHaveCount(
          0,
        );
        await expect(sheet.getByRole("heading", { name: INTERVALS })).toBeFocused();
        for (let week = 0; week < 8 && (await tile(page, far).count()) === 0; week += 1) {
          await next.click();
          await expect(page.locator("[data-calendar-state=ready]")).toBeVisible();
        }
        await sheet.getByRole("button", { name: "Close", exact: true }).focus();
        await page.keyboard.press("Enter");
        const grid = page.locator("[data-calendar-grid]");
        await expect(grid).toBeFocused();
        const ring = () =>
          grid.evaluate((element) => {
            const style = getComputedStyle(element);
            const ink = getComputedStyle(document.documentElement).getPropertyValue("--ink").trim();
            const probe = document.createElement("span");
            probe.style.color = ink;
            document.body.append(probe);
            const inkColor = getComputedStyle(probe).color;
            probe.remove();
            return {
              width: style.outlineWidth,
              offset: style.outlineOffset,
              style: style.outlineStyle,
              ink: style.outlineColor === inkColor,
            };
          });
        await expect
          .poll(ring)
          .toEqual({ width: "2px", offset: "-2px", style: "solid", ink: true });
      } finally {
        await close(run.scenario);
      }
    });
  }

  for (const press of ["Restore 50m", "Keep 40m"] as const) {
    const verb = press.split(" ")[0] ?? press;
    test(`FR-042: a ${verb} whose workout is deleted in intervals.icu while the Calendar pages away says so`, async ({
      playwright,
    }) => {
      const run = await launchWith(playwright, {
        withPlan: false,
        seed: async (custom) => {
          const own = await fifty(custom);
          custom.editInIntervals(own.id, { movingTime: 2_400 });
          return [own, await fifty(custom, "1998-02-11", "Far tempo")];
        },
      });
      let release: () => void = () => undefined;
      try {
        const [own, far] = run.events;
        if (own === undefined || far === undefined) throw new TypeError("Missing seed");
        const page = run.scenario.page;
        await openCalendar(run.scenario);
        await tile(page, own).click();
        const sheet = page.getByRole("dialog", { name: INTERVALS });
        await expect(sheet).toContainText("Changed in intervals.icu. It’s now 40m.");
        const held = run.custom.holdNextGet(new Promise((resolve) => (release = resolve)));
        await sheet.getByRole("button", { name: press }).click();
        await held.reached;
        const next = page.getByRole("button", { name: "Next week", exact: true });
        for (let week = 0; week < 8 && (await tile(page, far).count()) === 0; week += 1) {
          await next.click();
          await expect(page.locator("[data-calendar-state=ready]")).toBeVisible();
        }
        await expect(tile(page, far)).toBeVisible();
        run.custom.events.delete(own.id);
        release();
        await expectGone(sheet, run.custom);
        await expect(next, "the athlete stays where they are").toBeFocused();
        await snap(run.scenario, `custom-${verb.toLowerCase()}-gone-away`);
        await sheet.getByRole("button", { name: "Show the week of Wed 7 Jan" }).click();
        await expect(tile(page, own)).toHaveCount(0);
        await expect(sheet.getByRole("heading", { name: INTERVALS })).toBeFocused();
        await sheet.getByRole("button", { name: "Close", exact: true }).click();
        await expect(sheet).toHaveCount(0);
      } finally {
        release();
        await close(run.scenario);
      }
    });
  }

  test("FR-042: a Restore whose workout is deleted while the Calendar reads its week again says so", async ({
    playwright,
  }) => {
    const run = await launchWith(playwright, {
      withPlan: false,
      seed: async (custom) => {
        const own = await fifty(custom);
        custom.editInIntervals(own.id, { movingTime: 2_400 });
        return [own];
      },
    });
    let release: () => void = () => undefined;
    try {
      const [own] = run.events;
      if (own === undefined) throw new TypeError("Missing seed");
      const page = run.scenario.page;
      await openCalendar(run.scenario);
      await tile(page, own).click();
      const sheet = page.getByRole("dialog", { name: INTERVALS });
      const held = run.custom.holdNextGet(new Promise((resolve) => (release = resolve)));
      await sheet.getByRole("button", { name: "Restore 50m" }).click();
      await held.reached;
      run.custom.events.delete(own.id);
      await reload(page);
      await expect(tile(page, own)).toHaveCount(0);
      await expect(sheet.getByRole("button", { name: /Restoring/u })).toBeDisabled();
      release();
      await expectGone(sheet, run.custom);
      await expect(page.getByRole("button", { name: "Today", exact: true })).toBeFocused();
      await snap(run.scenario, "custom-restore-gone-same-week");
      await reload(page);
      await expect(sheet.getByRole("status")).toHaveText(GONE);
      await sheet.getByRole("button", { name: "Close", exact: true }).click();
      await expect(sheet).toHaveCount(0);
    } finally {
      release();
      await close(run.scenario);
    }
  });

  test("FR-042: Keep after another change in intervals.icu keeps nothing and shows the new version", async ({
    playwright,
  }) => {
    const run = await launchWith(playwright, {
      withPlan: false,
      seed: async (custom) => {
        const keep = await fifty(custom);
        custom.editInIntervals(keep.id, { movingTime: 2_400 });
        return [keep];
      },
    });
    try {
      const [keep] = run.events;
      if (keep === undefined) throw new TypeError("Missing seed");
      const page = run.scenario.page;
      await openCalendar(run.scenario);
      await tile(page, keep).click();
      const sheet = page.getByRole("dialog", { name: INTERVALS });
      await expect(sheet).toContainText("Changed in intervals.icu. It’s now 40m.");
      run.custom.editInIntervals(keep.id, { movingTime: 1_800 });
      await sheet.getByRole("button", { name: "Keep 40m" }).click();
      await expect(sheet).toContainText("Changed in intervals.icu. It’s now 30m.");
      await expect(sheet).not.toContainText("Kept your");
      await expect(sheet.getByRole("button", { name: "Keep 30m" })).toBeEnabled();
      await snap(run.scenario, "custom-keep-changed-again");
      await sheet.getByRole("button", { name: "Restore 50m" }).click();
      await expect(sheet).toContainText("Restored to 50m on intervals.icu.");
      expect(run.custom.events.get(keep.id)?.movingTime).toBe(3_000);
    } finally {
      await close(run.scenario);
    }
  });

  test("US10.4 FR-041: Remove asks first, then removes the workout from intervals.icu and Calendar, and the Plan stays", async ({
    playwright,
  }) => {
    const run = await launchWith(playwright, {
      withPlan: true,
      seed: async (custom) => [await fifty(custom)],
    });
    try {
      const [event] = run.events;
      if (event === undefined) throw new TypeError("Missing seed");
      const page = run.scenario.page;
      await openCalendar(run.scenario);
      await notNow(page);
      const planTiles = page.locator("[data-workout-id]");
      const before = await planTiles.count();
      expect(before).toBeGreaterThan(0);
      await tile(page, event).click();
      const sheet = page.getByRole("dialog", { name: INTERVALS });
      await expect(sheet).toContainText("Made in Coach");
      await expect(sheet.getByRole("list", { name: "Steps" })).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Ask the coach" })).toBeVisible();
      await sheet.getByRole("button", { name: "Remove…" }).click();
      await expect(sheet).toContainText(
        "Remove this workout from intervals.icu? Your Plan is not affected.",
      );
      await snap(run.scenario, "custom-remove-asks");
      expect(run.custom.deletes, "nothing is removed before the athlete confirms").toEqual([]);
      await sheet.getByRole("button", { name: "Remove", exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(sheet).toBeHidden();
      expect(run.custom.deletes).toEqual([event.id]);
      expect(run.custom.events.has(event.id)).toBe(false);
      await expect(tile(page, event)).toHaveCount(0);
      await expect(planTiles).toHaveCount(before);
      const day = page.locator(`[role="cell"][data-date-key="${WEDNESDAY.replaceAll("-", "")}"]`);
      await expect(day).toBeFocused();
      expect(
        await day.evaluate((cell) => getComputedStyle(cell).outlineStyle),
        "the day takes focus after a keyboard Remove without the browser's own ring",
      ).toBe("none");
    } finally {
      await close(run.scenario);
    }
  });

  test("FR-045: every line of every tile stays inside it, with the details closed and open", async ({
    playwright,
  }) => {
    const run = await launchWith(playwright, {
      withPlan: true,
      seed: async (custom, rides) => {
        const saturday = rides.find(({ date }) => date === SATURDAY);
        if (saturday === undefined) throw new TypeError("The Plan has no Saturday ride");
        return [
          await fifty(custom, WEDNESDAY, LONG_NAME),
          await custom.add({
            name: LONG_NAME,
            date: SATURDAY,
            movingTime: 7_200,
            replaces: { planWorkoutId: saturday.id, name: saturday.name },
          }),
        ];
      },
    });
    try {
      const [event] = run.events;
      if (event === undefined) throw new TypeError("Missing seed");
      const page = run.scenario.page;
      const outside = () =>
        page.locator("[data-calendar-grid]").evaluate((grid) =>
          [...grid.querySelectorAll("[data-custom-event-id], [data-workout-id]")].flatMap(
            (card) => {
              const box = card.getBoundingClientRect();
              const lines: string[] = [];
              const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
              for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
                if ((node.textContent ?? "").trim() === "") continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                const text = range.getBoundingClientRect();
                if (text.left < box.left - 0.5 || text.right > box.right + 0.5)
                  lines.push(node.textContent ?? "");
              }
              return lines;
            },
          ),
        );
      await openCalendar(run.scenario);
      await notNow(page);
      await expect(page.getByText(`Replaced by ${LONG_NAME}`)).toBeVisible();
      await snap(run.scenario, "custom-long-name-closed");
      expect(await outside(), "with the details closed").toEqual([]);
      const widthBefore = await tile(page, event).evaluate((node) => node.clientWidth);
      await tile(page, event).click();
      await expect(page.getByRole("dialog", { name: LONG_NAME })).toBeVisible();
      await expect
        .poll(() => tile(page, event).evaluate((node) => node.clientWidth), {
          message: "the open details narrow the tiles",
        })
        .toBeLessThan(widthBefore);
      await snap(run.scenario, "custom-long-name-open");
      expect(await outside(), "with the details open").toEqual([]);
    } finally {
      await close(run.scenario);
    }
  });
});
