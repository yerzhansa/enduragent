import { expect, test, type Locator, type Page } from "@playwright/test";
import type { PlanMirrorEvent } from "@enduragent/engine";
import {
  cell,
  close,
  isoDay,
  launch,
  openCalendar,
  type Playwright,
} from "../helpers/calendar-app.js";
import { ringOnFocus, watchFocusNeverLost } from "../helpers/focus-never-lost.js";
import { ONLY_45, TIRED, openLifeHappened, runningPlan } from "../helpers/life-happened.js";

const MONDAY = 19980105;
const WEDNESDAY = 19980107;

async function pressWatched(page: Page, button: Locator, done: () => Promise<void>) {
  await expect(button).toBeEnabled();
  await button.focus();
  const stop = await watchFocusNeverLost(page);
  await page.keyboard.press("Enter");
  await done();
  await page.waitForTimeout(300);
  expect(await stop(), "focus never drops to <body>").toEqual([]);
}

async function lifeHappened(playwright: Playwright, edited: boolean) {
  return launch(playwright, async (backend, calendar) => {
    await runningPlan(backend);
    await backend.calendarRun();
    if (edited) {
      const today = calendar.events.find(
        (event) => event.dateKey === WEDNESDAY && event.externalId !== null,
      );
      if (today === undefined) throw new TypeError("Today's workout was not sent");
      calendar.editByAthlete(today.id, { durationS: 5400 });
      await backend.calendarRun();
    }
    backend.setCivilDate(isoDay(WEDNESDAY));
    return isoDay(WEDNESDAY);
  });
}

test("keyboard focus: Life happened Undo moves focus to the first option, never to <body>", async ({
  playwright,
}) => {
  test.setTimeout(120_000);
  const scenario = await lifeHappened(playwright, false);
  try {
    await openCalendar(scenario);
    const page = scenario.page;
    const dialog = await openLifeHappened(scenario, WEDNESDAY);
    const option = dialog.getByRole("button", { name: ONLY_45 });
    await pressWatched(page, option, async () => {
      await expect(dialog.getByRole("status")).toHaveText(
        "Today's ride is now 45 min, on intervals.icu too.",
      );
      await expect(option, "the option keeps focus").toBeFocused();
    });
    await pressWatched(
      page,
      dialog.getByRole("button", { name: "Undo", exact: true }),
      async () => {
        await expect(dialog.getByRole("status")).toHaveCount(0);
        await expect(dialog.locator("[data-option]").first()).toBeFocused();
      },
    );
  } finally {
    await close(scenario);
  }
});

test("keyboard focus: a sidebar item the athlete moves to while a Life happened answer saves keeps focus", async ({
  playwright,
}) => {
  test.setTimeout(120_000);
  const scenario = await lifeHappened(playwright, false);
  try {
    await openCalendar(scenario);
    const page = scenario.page;
    const dialog = await openLifeHappened(scenario, WEDNESDAY);
    await dialog.getByRole("button", { name: ONLY_45 }).focus();
    scenario.calendar.delayMs = 1500;
    await page.keyboard.press("Enter");
    const sidebar = page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Coach", exact: true });
    await sidebar.focus();
    await expect(dialog.getByRole("status")).toHaveText(
      "Today's ride is now 45 min, on intervals.icu too.",
      { timeout: 10_000 },
    );
    await page.waitForTimeout(300);
    await expect(sidebar, "the answer does not pull focus back into the card").toBeFocused();
  } finally {
    await close(scenario);
  }
});

test("a mouse click on the Life happened card's text leaves focus there when the answer lands", async ({
  playwright,
}) => {
  test.setTimeout(120_000);
  const scenario = await lifeHappened(playwright, false);
  try {
    await openCalendar(scenario);
    const page = scenario.page;
    const dialog = await openLifeHappened(scenario, WEDNESDAY);
    await dialog.getByRole("button", { name: ONLY_45 }).focus();
    scenario.calendar.delayMs = 1500;
    await page.keyboard.press("Enter");
    await dialog.getByText("Life happened?", { exact: true }).click();
    const before = await page.evaluate(() => document.activeElement?.getAttribute("data-option"));
    await expect(dialog.getByRole("status")).toHaveText(
      "Today's ride is now 45 min, on intervals.icu too.",
      { timeout: 10_000 },
    );
    await page.waitForTimeout(300);
    expect(before, "the click did not land on an option").toBeNull();
    expect(
      await page.evaluate(() => document.activeElement?.getAttribute("data-option") ?? null),
      "the answer does not move focus to an option after a mouse click",
    ).toBeNull();
  } finally {
    await close(scenario);
  }
});

test("keyboard focus: Keep it easy keeps focus while it works, never on <body>", async ({
  playwright,
}) => {
  test.setTimeout(120_000);
  const scenario = await lifeHappened(playwright, false);
  try {
    await openCalendar(scenario);
    const page = scenario.page;
    const dialog = await openLifeHappened(scenario, WEDNESDAY);
    await dialog.getByRole("button", { name: TIRED }).focus();
    await page.keyboard.press("Enter");
    const offer = dialog.locator('[data-parity="keep-easy-offer"]');
    await expect(offer).toBeVisible();
    await pressWatched(page, offer, async () => {
      await expect(dialog.locator('[data-parity="keep-easy-confirm"]')).toBeVisible();
    });
  } finally {
    await close(scenario);
  }
});

test("keyboard focus: Approve on an edited workout moves focus to the chosen option", async ({
  playwright,
}) => {
  test.setTimeout(120_000);
  const scenario = await lifeHappened(playwright, true);
  try {
    await openCalendar(scenario);
    const page = scenario.page;
    const dialog = await openLifeHappened(scenario, WEDNESDAY);
    await dialog.getByRole("button", { name: ONLY_45 }).focus();
    await page.keyboard.press("Enter");
    const confirm = dialog.locator('[data-parity="edited-confirm"]');
    await pressWatched(
      page,
      confirm.getByRole("button", { name: "Approve", exact: true }),
      async () => {
        await expect(dialog.getByRole("status")).toHaveText(
          "Today's ride is now 45 min, on intervals.icu too.",
        );
        await expect(dialog.getByRole("button", { name: ONLY_45 })).toBeFocused();
      },
    );
  } finally {
    await close(scenario);
  }
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`keyboard focus: End Plan keeps focus on End Plan, then lands on the Calendar heading (${colorScheme})`, async ({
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
      await openCalendar(scenario);
      const page = scenario.page;
      await page.getByRole("button", { name: "Plan details", exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.locator("[data-plan-details]").getByRole("button", { name: "End Plan" }).focus();
      await page.keyboard.press("Enter");
      const end = page.locator("[data-end-confirm]").getByRole("button", { name: "End Plan" });
      await pressWatched(page, end, async () => {
        await expect(page.getByRole("heading", { name: "Plan ended", exact: true })).toBeVisible({
          timeout: 15_000,
        });
        await expect(page.getByRole("heading", { level: 1, name: "Calendar" })).toBeFocused();
        expect(await ringOnFocus(page), "the heading takes focus without a ring").toBe("none");
      });
    } finally {
      await close(scenario);
    }
  });
}

function laterPlanEvents(events: readonly PlanMirrorEvent[], planId: string) {
  return events
    .filter((event) => event.externalId?.includes(planId) === true && event.dateKey > MONDAY)
    .sort((left, right) => left.dateKey - right.dateKey);
}

for (const choice of [
  { name: /^Keep /u, label: "Keep" },
  { name: /^Put it back/u, label: "Put it back" },
] as const) {
  test(`keyboard focus: ${choice.label} on a workout changed in intervals.icu returns focus to its tile`, async ({
    playwright,
  }) => {
    let edited: PlanMirrorEvent | undefined;
    const scenario = await launch(playwright, async (backend, calendar) => {
      const seed = await backend.seedActiveTraining();
      if (seed.planId === null) throw new TypeError("Training Plan was not activated");
      await backend.calendarIdle();
      edited = laterPlanEvents(calendar.events, seed.planId)[0];
      if (edited?.durationS == null) throw new TypeError("No workout on intervals.icu");
      if (choice.label === "Keep") {
        calendar.editByAthlete(edited.id, { durationS: edited.durationS - 900 });
      } else {
        calendar.deleteByAthlete(edited.id);
      }
      await backend.calendarRun();
      return isoDay(MONDAY);
    });
    try {
      if (edited === undefined) throw new TypeError("No edited workout");
      await openCalendar(scenario);
      const page = scenario.page;
      const tile = cell(scenario, edited.dateKey).getByRole("button").first();
      await tile.focus();
      await page.keyboard.press("Enter");
      const sheet = page.locator("[data-change-sheet]");
      await pressWatched(page, sheet.getByRole("button", { name: choice.name }), async () => {
        await expect(sheet).toBeHidden({ timeout: 15_000 });
        await expect(
          cell(scenario, edited?.dateKey ?? 0)
            .getByRole("button")
            .first(),
        ).toBeFocused();
      });
    } finally {
      await close(scenario);
    }
  });
}

test("keyboard focus: Move keeps focus on Move, then lands on the moved workout", async ({
  playwright,
}) => {
  let workoutId = "";
  const scenario = await launch(playwright, async (backend) => {
    const seed = await backend.seedActiveTraining();
    if (seed.planId === null) throw new TypeError("Training Plan was not activated");
    await backend.calendarIdle();
    const workouts = (await backend.physicalWorkouts(seed.planId))
      .filter((workout) => workout.dateKey !== null && workout.dateKey > MONDAY)
      .sort((left, right) => (left.dateKey ?? 0) - (right.dateKey ?? 0));
    const first = workouts[0];
    if (first?.dateKey == null) throw new TypeError("No later workout");
    workoutId = first.id;
    return isoDay(MONDAY);
  });
  try {
    await openCalendar(scenario);
    const page = scenario.page;
    await page.locator(`[data-workout-id="${workoutId}"]`).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Move…", exact: true }).focus();
    await page.keyboard.press("Enter");
    const dialog = page.locator("[data-move-dialog]");
    await pressWatched(
      page,
      dialog.getByRole("button", { name: "Move", exact: true }),
      async () => {
        await expect(dialog).toBeHidden({ timeout: 15_000 });
        await expect(page.locator(`[data-workout-id="${workoutId}"]`)).toBeFocused();
      },
    );
  } finally {
    await close(scenario);
  }
});
