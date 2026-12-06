import { expect, test, type Locator } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  close,
  isoDay,
  launch,
  openCalendar,
  openWorkoutCard,
  rideKey,
  snap,
  type Playwright,
  type Scenario,
} from "../helpers/calendar-app.js";

const MONDAY = 19980105;
const LABEL = "Note for the coach";
const HELP = "Only the coach reads this. It does not go to intervals.icu.";
const SHORT_NOTE = "Riding indoors, it’s raining all weekend. Legs a bit heavy after moving house.";
const LONG_NOTE = [
  "Moved house this week, so sleep has been short and my legs feel heavy.",
  "I’ll ride this one indoors because it’s raining all weekend.",
  "If it feels too hard I’ll stop at 45 minutes.",
  "My left knee was a bit sore after Tuesday’s ride, nothing sharp, and it went away after a day.",
  "Is it fine to keep the cadence a little higher to go easy on it?",
  "I can ride longer on Sunday if that helps the week, and I’m free on Monday morning too.",
  "Work is quiet next week, so the hard days can",
].join(" ");

interface Picked {
  readonly id: string;
  readonly name: string;
  readonly dateKey: number;
}

interface Workouts {
  readonly later: Picked;
  readonly monday: Picked;
}

function nameOf(structureJson: string): string {
  const structure: unknown = JSON.parse(structureJson);
  if (structure === null || typeof structure !== "object" || !("name" in structure))
    throw new TypeError("Stored Workout has no name");
  return String(structure.name);
}

async function launchWithPlan(playwright: Playwright): Promise<{
  readonly scenario: Scenario;
  readonly workouts: Workouts;
  readonly planId: string;
}> {
  let workouts: Workouts | null = null;
  let planId: string | null = null;
  const scenario = await launch(playwright, async (backend) => {
    const seed = await backend.seedActiveTraining();
    if (seed.planId === null) throw new TypeError("Training Plan was not activated");
    planId = seed.planId;
    await backend.calendarIdle();
    const rows = (await backend.physicalWorkouts(seed.planId))
      .filter((row) => row.dateKey !== null)
      .map((row) => ({ id: row.id, name: nameOf(row.structureJson), dateKey: row.dateKey ?? 0 }))
      .sort((left, right) => left.dateKey - right.dateKey);
    const monday = rows.find((row) => row.dateKey === MONDAY);
    const later = rows.find((row) => row.dateKey > MONDAY && row.dateKey < MONDAY + 6);
    if (monday === undefined || later === undefined)
      throw new TypeError("The Plan has no workout today and later this week");
    workouts = { later, monday };
    return isoDay(MONDAY);
  });
  if (workouts === null || planId === null) throw new TypeError("No workouts were picked");
  return { scenario, workouts, planId };
}

async function openCard(scenario: Scenario, workout: Picked): Promise<Locator> {
  await openWorkoutCard(scenario.page, scenario.page.locator(`[data-workout-id="${workout.id}"]`));
  const card = scenario.page.getByRole("dialog", { name: workout.name, exact: true });
  await expect(card, "clicking a workout opens no card").toBeVisible();
  return card;
}

const TURNS: ReadonlyArray<{
  readonly name: string;
  readonly slug: string;
  readonly pick: (workouts: Workouts) => Picked;
  readonly turn: (scenario: Scenario, workout: Picked, planId: string) => Promise<void>;
}> = [
  {
    name: "midnight passes",
    slug: "midnight",
    pick: (workouts) => workouts.later,
    turn: async (scenario, workout) => {
      scenario.backend.setCivilDate(isoDay(addCivilDays(workout.dateKey, 1)));
    },
  },
  {
    name: "a ride is confirmed as the workout",
    slug: "confirmed",
    pick: (workouts) => workouts.monday,
    turn: (scenario, workout, planId) =>
      scenario.backend.seedCalendarRide({
        key: rideKey(1),
        dateKey: workout.dateKey,
        name: "Road ride",
        movingS: 3_600,
        distanceM: 30_000,
        match: { planId, planWorkoutId: workout.id, decision: "confirmed" },
      }),
  },
];

function sent(scenario: Scenario) {
  return {
    creates: scenario.calendar.creates.length,
    updates: scenario.calendar.updates.length,
    deletes: scenario.calendar.deletes.length,
  };
}

test.describe("The note for the coach", () => {
  test("saves as the athlete types and closes the sheet, comes back on reopen, and never goes to intervals.icu", async ({
    playwright,
  }) => {
    const { scenario, workouts } = await launchWithPlan(playwright);
    try {
      await openCalendar(scenario);
      await scenario.backend.calendarIdle();
      const before = sent(scenario);
      let card = await openCard(scenario, workouts.later);
      const field = () => card.getByRole("textbox", { name: LABEL, exact: true });
      const status = () => card.locator("[data-workout-note-status]");
      await expect(field(), "the card has no Note for the coach").toBeVisible();
      await expect(field()).toHaveValue("");
      await expect(field()).toHaveAttribute(
        "placeholder",
        "Anything the coach should know before this ride?",
      );
      await expect(card).toContainText(HELP);
      await expect(status()).toHaveText("");
      await snap(scenario, "coach-note-1-empty");

      await field().fill(SHORT_NOTE);
      await expect(status(), "the note never says Saved").toHaveText("Saved");
      await snap(scenario, "coach-note-3-saved");
      await card.getByRole("button", { name: "Close", exact: true }).click();
      await expect(card).toBeHidden();
      card = await openCard(scenario, workouts.later);
      await expect(field(), "the saved note is gone after reopening").toHaveValue(SHORT_NOTE);
      await expect(status()).toHaveText("");

      await field().fill(LONG_NOTE);
      await expect(card.locator("[data-workout-note-counter]")).toHaveText(
        `${LONG_NOTE.length} of 500`,
      );
      await snap(scenario, "coach-note-2-typing");
      await scenario.page.keyboard.press("Escape");
      await expect(card).toBeHidden();
      card = await openCard(scenario, workouts.later);
      await expect(field(), "Escape did not save the note").toHaveValue(LONG_NOTE);

      await field().fill("");
      await expect(status()).toHaveText("Saved");
      await snap(scenario, "coach-note-4-cleared");
      await card.getByRole("button", { name: "Close", exact: true }).click();
      card = await openCard(scenario, workouts.later);
      await expect(field(), "the cleared note came back").toHaveValue("");

      await scenario.backend.failWorkoutNoteSaves(true);
      await field().fill(SHORT_NOTE);
      await field().blur();
      const error = card.locator("[data-workout-note-error]");
      await expect(error).toContainText("Your note was not saved.");
      await expect(field()).toHaveValue(SHORT_NOTE);
      await snap(scenario, "coach-note-5-failed");
      await scenario.backend.failWorkoutNoteSaves(false);
      await error.getByRole("button", { name: "Try again", exact: true }).click();
      await expect(status()).toHaveText("Saved");
      await expect(error).toHaveText("");

      await scenario.backend.calendarIdle();
      expect(sent(scenario), "a note save wrote to intervals.icu").toEqual(before);
      const bodies = JSON.stringify([scenario.calendar.creates, scenario.calendar.updates]);
      expect(bodies).not.toContain("Riding indoors");
      expect(bodies).not.toContain("Moved house");
    } finally {
      await close(scenario);
    }
  });

  test("keeps a note typed just before the window reloads", async ({ playwright }) => {
    const { scenario, workouts } = await launchWithPlan(playwright);
    try {
      await openCalendar(scenario);
      const typed = await openCard(scenario, workouts.later);
      await typed.getByRole("textbox", { name: LABEL, exact: true }).fill(SHORT_NOTE);
      await scenario.page.reload();
      await expect(scenario.page.locator("[data-shell]")).toHaveAttribute(
        "data-onboarding",
        "settled",
        { timeout: 30_000 },
      );
      await scenario.page.clock.setFixedTime(new Date(`${isoDay(MONDAY)}T12:00:00Z`));
      await openCalendar(scenario);
      const reopened = await openCard(scenario, workouts.later);
      await expect(
        reopened.getByRole("textbox", { name: LABEL, exact: true }),
        "the note typed just before the reload is gone",
      ).toHaveValue(SHORT_NOTE);
    } finally {
      await close(scenario);
    }
  });

  for (const turn of TURNS) {
    test(`keeps the field editable and the note saved when ${turn.name} while the sheet is open`, async ({
      playwright,
    }) => {
      const { scenario, workouts, planId } = await launchWithPlan(playwright);
      try {
        await openCalendar(scenario);
        const workout = turn.pick(workouts);
        const card = await openCard(scenario, workout);
        const field = card.getByRole("textbox", { name: LABEL, exact: true });
        await expect(field, "the card has no Note for the coach").toBeVisible();
        await turn.turn(scenario, workout, planId);
        await field.fill(SHORT_NOTE);
        await expect(
          card.locator("[data-workout-note-status]"),
          "the save was not kept",
        ).toHaveText("Saved");
        await expect(field, "the open sheet stopped being editable").toHaveValue(SHORT_NOTE);
        await snap(scenario, `coach-note-5b-kept-after-${turn.slug}`);
        await card.getByRole("button", { name: "Close", exact: true }).click();
        await expect(card).toBeHidden();

        const reopened = await openCard(scenario, workout);
        await expect(reopened.getByRole("textbox"), "the next open is still editable").toHaveCount(
          0,
        );
        await expect(reopened.locator('[data-workout-note="read-only"]')).toContainText(SHORT_NOTE);
        await snap(scenario, `coach-note-6b-read-only-after-${turn.slug}`);
      } finally {
        await close(scenario);
      }
    });
  }

  test("shows a past workout's note read-only and no block on a past workout without one", async ({
    playwright,
  }) => {
    const { scenario, workouts } = await launchWithPlan(playwright);
    try {
      await openCalendar(scenario);
      const card = await openCard(scenario, workouts.later);
      const field = card.getByRole("textbox", { name: LABEL, exact: true });
      await expect(field, "the card has no Note for the coach").toBeVisible();
      await field.fill(SHORT_NOTE);
      await expect(card.locator("[data-workout-note-status]")).toHaveText("Saved");
      await card.getByRole("button", { name: "Close", exact: true }).click();
      await expect(card).toBeHidden();

      const nextDay = addCivilDays(workouts.later.dateKey, 1);
      scenario.backend.setCivilDate(isoDay(nextDay));
      await scenario.page.clock.setFixedTime(new Date(`${isoDay(nextDay)}T12:00:00Z`));
      await scenario.page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: "Coach", exact: true })
        .click();
      await openCalendar(scenario);

      const past = await openCard(scenario, workouts.later);
      await expect(
        past.getByRole("textbox"),
        "a past workout's note is still editable",
      ).toHaveCount(0);
      await expect(past.getByRole("heading", { name: LABEL, exact: true })).toBeVisible();
      await expect(past.locator('[data-workout-note="read-only"]')).toContainText(SHORT_NOTE);
      await expect(past).not.toContainText(HELP);
      await snap(scenario, "coach-note-6-read-only");
      await past.getByRole("button", { name: "Close", exact: true }).click();

      const empty = await openCard(scenario, workouts.monday);
      await expect(empty.getByRole("textbox")).toHaveCount(0);
      await expect(empty).not.toContainText(LABEL);
      await snap(scenario, "coach-note-6-read-only-no-note");
    } finally {
      await close(scenario);
    }
  });
});
