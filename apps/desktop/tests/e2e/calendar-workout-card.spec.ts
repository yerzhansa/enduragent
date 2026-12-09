import { expect, test } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  cell,
  close,
  isoDay,
  launch,
  openCalendar,
  openWorkoutCard,
  snap,
  type Playwright,
  type Scenario,
} from "../helpers/calendar-app.js";

const MONDAY = 19980105;
const LAST_DAY = addCivilDays(MONDAY, 27);
const LAST_SHOWN_DAY = addCivilDays(MONDAY, 20);
const FIRST_PLAN_ONLY_DAY = addCivilDays(MONDAY, 14);

interface Chosen {
  readonly id: string;
  readonly name: string;
  readonly fromDateKey: number;
  readonly busy: ReadonlyMap<number, { readonly id: string; readonly name: string }>;
}

function nameOf(structureJson: string): string {
  const structure: unknown = JSON.parse(structureJson);
  if (structure === null || typeof structure !== "object" || !("name" in structure))
    throw new TypeError("Stored Workout has no name");
  return String(structure.name);
}

async function launchWithWorkout(
  playwright: Playwright,
  options: { readonly sync?: boolean; readonly ftp?: number } = {},
): Promise<{
  readonly scenario: Scenario;
  readonly chosen: Chosen;
}> {
  let chosen: Chosen | null = null;
  const scenario = await launch(
    playwright,
    async (backend) => {
      const seed = await backend.seedActiveTraining();
      if (seed.planId === null) throw new TypeError("Training Plan was not activated");
      await backend.calendarIdle();
      if (options.sync === true) {
        await backend.recordSuccessfulSync(Date.parse(`${isoDay(MONDAY)}T06:00:00Z`));
      }
      if (options.ftp !== undefined) {
        backend.icuFtp.settings = {
          id: 77,
          ftp: options.ftp,
          indoorFtp: null,
          updated: "1998-01-02T08:00:00.000+00:00",
        };
        await backend.syncFtp();
      }
      const workouts = (await backend.physicalWorkouts(seed.planId))
        .filter((workout) => workout.dateKey !== null && workout.dateKey > MONDAY)
        .sort((left, right) => (left.dateKey ?? 0) - (right.dateKey ?? 0));
      const busy = new Map(
        workouts.map((workout) => [
          workout.dateKey ?? 0,
          { id: workout.id, name: nameOf(workout.structureJson) },
        ]),
      );
      const found = workouts.find(
        (workout) =>
          workout.dateKey !== null &&
          !busy.has(addCivilDays(workout.dateKey, 1)) &&
          addCivilDays(workout.dateKey, 1) < addCivilDays(MONDAY, 14),
      );
      if (found?.dateKey == null) throw new TypeError("No workout with a free next day");
      chosen = {
        id: found.id,
        name: nameOf(found.structureJson),
        fromDateKey: found.dateKey,
        busy,
      };
      return isoDay(MONDAY);
    },
    "light",
    { keepsDraftText: true },
  );
  if (chosen === null) throw new TypeError("No workout was chosen");
  return { scenario, chosen };
}

async function expectWorkoutContent(
  card: ReturnType<Scenario["page"]["getByRole"]>,
  targets: RegExp,
  ftpLine: string,
) {
  await expect(card.locator("[data-workout-load]")).toHaveText(/^Load ≈ \d+$/u);
  await expect(card.locator("[data-workout-zone]")).toHaveText(
    /^(Sweet spot|Endurance|Recovery)$/u,
  );
  const steps = card.getByRole("list", { name: "Steps", exact: true }).getByRole("listitem");
  await expect(steps.first()).toHaveText(targets);
  await expect(card.locator("[data-workout-ftp]")).toHaveText(ftpLine);
  await expect(card.getByRole("heading", { name: "Why this workout", exact: true })).toBeVisible();
  await expect(card.locator("[data-workout-why] p")).toHaveText(/^Builds |^Lets you recover/u);
}

async function previewUncovered(scenario: Scenario, dateKey: number, workoutId: string) {
  return scenario.page.evaluate(
    ([day, id]) => {
      const target = document.querySelector(`[role="cell"][data-date-key="${day}"]`);
      const preview = target?.querySelector(`[data-move-preview="${id}"]`);
      if (target == null || preview == null) return false;
      const box = preview.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return hit !== null && target.contains(hit);
    },
    [dateKey, workoutId] as const,
  );
}

async function clearance(
  scenario: Scenario,
  dateKey: number,
  workoutId: string,
  swap: { readonly dateKey: number; readonly id: string } | null,
) {
  return scenario.page.evaluate(
    ([day, id, swapDay, swapId]) => {
      const margin = 11;
      const dialog = document.querySelector("[data-move-dialog]")?.getBoundingClientRect();
      const view = document.querySelector("[data-page-scroll]")?.getBoundingClientRect();
      if (dialog === undefined || view === undefined) return null;
      const clearOf = (element: Element | null | undefined) => {
        if (element == null) return null;
        const box = element.getBoundingClientRect();
        return (
          box.bottom <= dialog.top - margin || box.right <= dialog.left || box.left >= dialog.right
        );
      };
      const target = document.querySelector(`[role="cell"][data-date-key="${day}"]`);
      const source =
        swapDay === null
          ? null
          : document.querySelector(`[role="cell"][data-date-key="${swapDay}"]`);
      const boxes = [
        target?.querySelector(`[data-move-preview="${id}"]`),
        source?.querySelector(`[data-move-preview="${swapId}"]`),
      ]
        .filter((element): element is Element => element != null)
        .map((element) => element.getBoundingClientRect())
        .filter((box) => box.right > view.left && box.left < view.right);
      let lower = Number.NEGATIVE_INFINITY;
      let upper = Number.POSITIVE_INFINITY;
      for (const box of boxes) {
        const under = box.right > dialog.left && box.left < dialog.right;
        lower = Math.max(lower, box.bottom - (under ? dialog.top - 12 : view.bottom));
        upper = Math.min(upper, box.top - view.top);
      }
      const bothFit = boxes.length === 2 && lower <= upper + 1;
      return {
        target: clearOf(target?.querySelector(`[data-move-preview="${id}"]`)),
        swapped: clearOf(source?.querySelector(`[data-move-preview="${swapId}"]`)),
        bothFit,
      };
    },
    [dateKey, workoutId, swap?.dateKey ?? null, swap?.id ?? null] as const,
  );
}

async function expectTargetClear(
  scenario: Scenario,
  dateKey: number,
  workoutId: string,
  swap: { readonly dateKey: number; readonly id: string } | null = null,
) {
  await expect(
    cell(scenario, dateKey).locator(`[data-move-preview="${workoutId}"]`),
    `the preview on ${dateKey} is missing`,
  ).toBeVisible();
  await expect
    .poll(() => previewUncovered(scenario, dateKey, workoutId), {
      message: `the move dialog covers its target ${dateKey}`,
    })
    .toBe(true);
  await expect
    .poll(async () => (await clearance(scenario, dateKey, workoutId, swap))?.target, {
      message: `the move dialog covers the bottom of its target ${dateKey}`,
    })
    .toBe(true);
  if (swap === null) return;
  await expect
    .poll(
      async () => {
        const both = await clearance(scenario, dateKey, workoutId, swap);
        return both === null || !both.bothFit || both.swapped !== false;
      },
      {
        message: `the swapped preview on ${swap.dateKey} is covered while both fit (target ${dateKey})`,
      },
    )
    .toBe(true);
}

async function stepThroughEveryDay(scenario: Scenario, chosen: Chosen): Promise<void> {
  const page = scenario.page;
  const dialog = page.locator("[data-move-dialog]");
  const later = dialog.getByRole("button", { name: "Later day", exact: true });
  const days: number[] = [];
  for (let day = addCivilDays(chosen.fromDateKey, 1); day <= LAST_DAY; day = addCivilDays(day, 1))
    days.push(day);
  let swapChecked = false;
  let crossingChecked = false;
  const body = dialog.locator("[data-move-effect]");
  const sourceDay = new Date(Date.UTC(1998, 0, chosen.fromDateKey % 100)).toLocaleDateString(
    "en-GB",
    { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" },
  );
  for (const [index, day] of days.entries()) {
    const other = chosen.busy.get(day);
    await expectTargetClear(
      scenario,
      day,
      chosen.id,
      other === undefined ? null : { dateKey: chosen.fromDateKey, id: other.id },
    );
    const clash = chosen.busy.get(day)?.id;
    if (!swapChecked && clash !== undefined && day <= LAST_SHOWN_DAY) {
      swapChecked = true;
      const swapped = cell(scenario, chosen.fromDateKey).locator(`[data-move-preview="${clash}"]`);
      const swap = dialog.getByRole("radio", { name: /^Swap: .+ goes to \w{3} \d{1,2} \w{3}$/u });
      await swap.check();
      await expect(swapped, "Swap does not show the other workout on the source day").toBeVisible();
      await dialog.getByRole("radio", { name: /^Keep both on / }).check();
      await expect(swapped, "Keep both still shows a swap").toHaveCount(0);
      await swap.check();
      await expect(swapped).toBeVisible();
      await later.focus();
    }
    if (
      !crossingChecked &&
      other !== undefined &&
      day >= FIRST_PLAN_ONLY_DAY &&
      day <= LAST_SHOWN_DAY
    ) {
      crossingChecked = true;
      const swap = dialog.getByRole("radio", { name: /^Swap: / });
      await swap.check();
      await expect(body, "Swap across the line does not name both workouts").toContainText(
        `${chosen.name} comes off intervals.icu until Week 3 goes out. ${other.name} goes on intervals.icu for ${sourceDay}.`,
      );
      await dialog.getByRole("radio", { name: /^Keep both on / }).check();
      await expect(body).toContainText("It comes off intervals.icu until Week 3 goes out.");
      await expect(body, "Keep both names the other workout").not.toContainText(other.name);
      await later.focus();
    }
    if (index < days.length - 1) await later.click();
  }
  expect(swapChecked, "no day with another workout was stepped through").toBe(true);
  expect(crossingChecked, "no Plan-only day with another workout was stepped through").toBe(true);
  await expect(later, "Later day never reaches the Plan's last day").toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(later, "the last Later day press drops focus").toBeFocused();
  await dialog.getByRole("button", { name: "Earlier day", exact: true }).click();
  const back = days.at(-2) ?? chosen.fromDateKey;
  await expectTargetClear(scenario, back, chosen.id);
  await expect(cell(scenario, LAST_DAY).locator(`[data-move-preview="${chosen.id}"]`)).toHaveCount(
    0,
  );
}

test.describe("The workout card", () => {
  test("opens over the grid, moves the workout a day with Move…, and asks the coach in Chat without sending", async ({
    playwright,
  }) => {
    const { scenario, chosen } = await launchWithWorkout(playwright);
    const workoutId = chosen.id;
    const workoutName = chosen.name;
    const fromDateKey = chosen.fromDateKey;
    const toDateKey = addCivilDays(fromDateKey, 1);
    try {
      await openCalendar(scenario);
      const page = scenario.page;
      const source = page.locator(`[data-workout-id="${workoutId}"]`);
      await source.click();
      const card = page.getByRole("dialog", { name: workoutName, exact: true });
      await expect(card, "clicking a workout opens no card").toBeVisible();
      await expect(card).toContainText("Planned workout");
      await expect(card.locator("[data-workout-copy]")).toHaveText("On intervals.icu");
      await expect(card.getByRole("heading", { name: workoutName })).toBeFocused();
      await expect(source).toHaveAttribute("aria-expanded", "true");
      await expectWorkoutContent(
        card,
        /^\d+mWarm-up\d+–\d+%$/u,
        "Targets by feel until an FTP is set.",
      );
      await snap(scenario, "workout-card-light");
      await card.getByRole("button", { name: "Move…", exact: true }).click();
      await expect(card).toBeHidden();
      const dialog = page.locator("[data-move-dialog]");
      await expect(dialog, "Move… opens no move dialog").toBeVisible();
      await stepThroughEveryDay(scenario, chosen);
      const firstShown = () =>
        page.evaluate(() =>
          Number(
            document.querySelector<HTMLElement>('[role="cell"][data-date-key]')?.dataset.dateKey,
          ),
        );
      const paged = await firstShown();
      for (const weeks of [1, 2]) {
        await page.getByRole("button", { name: "Next week", exact: true }).click();
        await expect
          .poll(firstShown, { message: "Next week snaps back while the move dialog is open" })
          .toBe(addCivilDays(paged, weeks * 7));
      }
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Earlier day", exact: true }).focus();
      await page.keyboard.press("Escape");
      await expect(dialog, "Escape no longer closes the move dialog").toBeHidden();
      await expect(source, "Escape does not page back to the workout's week").toBeFocused();
      await page.keyboard.press("Enter");
      await expect(card).toBeVisible();
      await card.getByRole("button", { name: "Move…", exact: true }).click();
      await expect(dialog).toBeVisible();
      await expect(cell(scenario, toDateKey).locator("[data-move-preview]")).toBeVisible();
      await snap(scenario, "workout-card-move-light");
      await dialog.getByRole("button", { name: "Move", exact: true }).click();
      await expect(dialog).toBeHidden({ timeout: 15_000 });
      const moved = cell(scenario, toDateKey).locator(`[data-workout-id="${workoutId}"]`);
      await expect(moved).toContainText("Moved by you from");
      await expect(
        cell(scenario, fromDateKey).locator(`[data-workout-id="${workoutId}"]`),
      ).toHaveCount(0);
      await expect(moved, "focus does not come back to the moved workout").toBeFocused();
      await expect
        .poll(
          () =>
            scenario.calendar.events.find((event) => event.externalId?.endsWith(workoutId))
              ?.dateKey,
        )
        .toBe(toDateKey);
      await snap(scenario, "workout-card-moved-light");
      await page.keyboard.press("Enter");
      await expect(card).toBeVisible();
      const previews = () =>
        scenario.backend.creationRequests.filter(
          (request) => request.method === "plan_change.preview",
        ).length;
      const previewsBefore = previews();
      await card
        .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
        .click();
      const composer = page.locator("#message");
      await expect(composer).toBeVisible();
      await expect(composer).toHaveValue(
        /^Please change my ride on (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]+:$/u,
      );
      await snap(scenario, "workout-card-ask-light");
      expect(scenario.backend.chatSubmissions, "asking the coach sent a message").toBe(0);
      expect(previews(), "asking the coach asked for a Plan change").toBe(previewsBefore);
    } finally {
      await close(scenario);
    }
  });

  test("shows each step with watts from the one FTP in intervals.icu", async ({ playwright }) => {
    const { scenario, chosen } = await launchWithWorkout(playwright, { ftp: 210 });
    try {
      await openCalendar(scenario);
      await scenario.page.locator(`[data-workout-id="${chosen.id}"]`).click();
      const card = scenario.page.getByRole("dialog", { name: chosen.name, exact: true });
      await expect(card, "clicking a workout opens no card").toBeVisible();
      await expectWorkoutContent(
        card,
        /^\d+mWarm-up45–\d+% · 95–\d+ W$/u,
        "Targets use FTP 210 W from intervals.icu.",
      );
      await snap(scenario, "workout-card-content-ftp-light");
      await card.getByRole("button", { name: "Close", exact: true }).click();
      await openWorkoutCard(
        scenario.page,
        scenario.page.locator("[data-workout-id]").filter({ hasText: "Controlled effort" }).first(),
      );
      const hard = scenario.page.getByRole("dialog", { name: "Controlled effort", exact: true });
      await expect(hard.locator("[data-workout-zone]")).toHaveText("Sweet spot");
      await expect(
        hard.getByRole("list", { name: "Steps", exact: true }).getByRole("listitem").nth(1),
      ).toHaveText(/^3 × \d+mIntervals, 3m easy after each88–94% · 185–197 W$/u);
      await snap(scenario, "workout-card-sweet-spot-ftp-light");
    } finally {
      await close(scenario);
    }
  });

  test("opens FTP history over the Calendar from the workout card's FTP line", async ({
    playwright,
  }) => {
    const { scenario, chosen } = await launchWithWorkout(playwright, { ftp: 210 });
    try {
      const page = scenario.page;
      await openCalendar(scenario);
      await page.locator(`[data-workout-id="${chosen.id}"]`).click();
      const card = page.getByRole("dialog", { name: chosen.name, exact: true });
      await expect(card, "clicking a workout opens no card").toBeVisible();
      const line = card.locator("[data-workout-ftp]");
      await expect(line).toHaveText("Targets use FTP 210 W from intervals.icu.");
      await snap(scenario, "workout-card-ftp-line");
      const history = card.getByRole("button", { name: "FTP history", exact: true });
      await expect(history, "the workout card's FTP line has no FTP history button").toBeVisible();
      await history.click();
      const sheet = page.getByRole("complementary", { name: "FTP", exact: true });
      await expect(sheet, "FTP history did not open from the workout card").toBeVisible();
      await expect(sheet.locator("[data-ftp-current]")).toContainText("210 W in intervals.icu");
      await expect(
        sheet.getByRole("table", { name: "FTP history" }).locator("tbody").getByRole("row"),
      ).toHaveCount(1);
      await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
      await expect(
        page
          .getByRole("navigation", { name: "Main navigation" })
          .getByRole("button", { name: "Calendar", exact: true }),
        "FTP history took the athlete off the Calendar",
      ).toHaveAttribute("aria-current", "page");
      await expect(
        page.getByRole("button", { name: "Plan details", exact: true }),
        "FTP history covers the Calendar header",
      ).toBeVisible();
      await snap(scenario, "workout-card-ftp-history-open");
      await sheet.getByRole("button", { name: "Close", exact: true }).click();
      await expect(sheet).toBeHidden();
      await expect(card, "closing FTP history closed the workout card").toBeVisible();
      await expect(history, "closing FTP history lost the athlete's place").toBeFocused();

      await history.click();
      await expect(sheet).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(card, "Escape in FTP history closed the workout card").toBeVisible();

      await history.click();
      await expect(sheet).toBeVisible();
      await page.getByRole("button", { name: "Plan details", exact: true }).click();
      await expect(page.locator("[data-plan-details]").first()).toBeVisible();
      await expect(sheet, "FTP history stayed open over Plan details").toBeHidden();
    } finally {
      await close(scenario);
    }
  });

  test("keeps every move target in view in the compact window", async ({ playwright }) => {
    const { scenario, chosen } = await launchWithWorkout(playwright);
    try {
      await scenario.fixture.setViewport(760, 600);
      await openCalendar(scenario);
      const page = scenario.page;
      const source = page.locator(`[data-workout-id="${chosen.id}"]`);
      await source.click();
      const card = page.getByRole("dialog", { name: chosen.name, exact: true });
      await expect(card, "clicking a workout opens no card").toBeVisible();
      await card.getByRole("button", { name: "Move…", exact: true }).click();
      const dialog = page.locator("[data-move-dialog]");
      await expect(dialog).toBeVisible();
      await snap(scenario, "workout-card-move-compact");
      await stepThroughEveryDay(scenario, chosen);
      await snap(scenario, "workout-card-move-compact-last");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(source).toBeFocused();
    } finally {
      await close(scenario);
    }
  });

  test("sets aside an earlier Chat draft during Calendar Ask and restores it on cancel and after send", async ({
    playwright,
  }) => {
    const { scenario, chosen } = await launchWithWorkout(playwright, { sync: true });
    const earlierDraft = "Should I add an easy spin before the weekend?";
    try {
      const page = scenario.page;
      const composer = page.locator("#message");
      await expect(composer).toBeVisible();
      await composer.fill(earlierDraft);
      await expect(composer).toHaveValue(earlierDraft);
      await snap(scenario, "calendar-ask-earlier-draft-light");

      await openCalendar(scenario);
      const source = page.locator(`[data-workout-id="${chosen.id}"]`);
      await source.click();
      const card = page.getByRole("dialog", { name: chosen.name, exact: true });
      await expect(card, "clicking a workout opens no card").toBeVisible();
      await card
        .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
        .click();

      const expectedPrefix =
        /^Please change my ride on (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]+:$/u;
      await expect(composer).toBeVisible();
      await expect(
        composer,
        "Calendar Ask kept the earlier Chat draft in the Plan-change composer",
      ).toHaveValue(expectedPrefix);
      const changeBar = page.locator("[data-plan-change-composer-bar]");
      await expect(
        changeBar,
        "set-aside notice is missing while earlier draft is set aside",
      ).toContainText("Your earlier draft comes back after this change.");
      await snap(scenario, "calendar-ask-clean-draft-light");

      await changeBar.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(
        composer,
        "cancelling Plan-change mode did not restore the earlier Chat draft",
      ).toHaveValue(earlierDraft);
      await expect(changeBar).toHaveCount(0);
      await snap(scenario, "calendar-ask-cancelled-restored-light");

      await openCalendar(scenario);
      await source.click();
      await expect(card).toBeVisible();
      await card
        .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
        .click();
      await expect(composer).toHaveValue(expectedPrefix);
      const cleanPrompt = await composer.inputValue();
      const editedRequest = `${cleanPrompt} make it 45 min`;
      await composer.fill(editedRequest);
      await page.getByRole("button", { name: "Send message", exact: true }).click();

      await expect
        .poll(
          () =>
            scenario.backend.creationRequests.filter(
              (request) => request.method === "plan_change.preview",
            ).length,
        )
        .toBe(1);
      const preview = scenario.backend.creationRequests.find(
        (request) => request.method === "plan_change.preview",
      );
      expect(preview?.params).toMatchObject({
        request: { kind: "text", text: editedRequest },
      });
      await expect(
        composer,
        "sending the Plan-change request did not restore the earlier Chat draft verbatim",
      ).toHaveValue(earlierDraft);
      await expect(changeBar).toHaveCount(0);
      await snap(scenario, "calendar-ask-sent-restored-light");
    } finally {
      await close(scenario);
    }
  });
});
