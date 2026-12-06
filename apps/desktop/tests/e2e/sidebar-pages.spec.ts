import { expect, test } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  close,
  isoDay,
  launch,
  minutesOf,
  openCalendar,
  relaunch,
  rideKey,
  snap,
  type Playwright,
  type Scenario,
} from "../helpers/calendar-app.js";

const PAGES = ["Coach", "Past chats", "Calendar", "Activity review", "Settings"];
const OLD_PLAN_RETURN_KEY = "enduragent.plan.return-on-launch";

interface Seeded {
  readonly scenario: Scenario;
  readonly today: string;
  readonly workoutName: string;
}

async function launchWithRide(playwright: Playwright): Promise<Seeded> {
  let today = "";
  let workoutName = "";
  const scenario = await launch(playwright, async (backend) => {
    const seed = await backend.seedActiveTraining();
    if (seed.planId === null) throw new TypeError("Training Plan was not activated");
    await backend.calendarIdle();
    const first = (await backend.physicalWorkouts(seed.planId))
      .flatMap((workout) =>
        workout.dateKey === null ? [] : [{ ...workout, dateKey: workout.dateKey }],
      )
      .sort((left, right) => left.dateKey - right.dateKey)[0];
    if (first === undefined) throw new TypeError("Training Plan has no workouts");
    const structure: unknown = JSON.parse(first.structureJson);
    if (
      structure === null ||
      typeof structure !== "object" ||
      !("name" in structure) ||
      typeof structure.name !== "string"
    )
      throw new TypeError("Stored Workout has no name");
    workoutName = structure.name;
    today = isoDay(addCivilDays(first.dateKey, 21));
    backend.setCivilDate(today);
    const seconds = Math.round(minutesOf(first.structureJson) * 60);
    await backend.seedCalendarRide({
      key: rideKey(1),
      dateKey: first.dateKey,
      name: "Synthetic road ride",
      movingS: seconds,
      distanceM: seconds * 7,
      match: { planId: seed.planId, planWorkoutId: first.id, decision: "suggested" },
    });
    await backend.recordSuccessfulSync(Date.parse(`${today}T06:00:00Z`));
    await backend.calendarRun();
    return today;
  });
  return { scenario, today, workoutName };
}

function navigation(scenario: Scenario) {
  return scenario.page.getByRole("navigation", { name: "Main navigation" });
}

test.describe("The sidebar without the old Plan and Training pages", () => {
  test("lists Coach, Past chats, Calendar, Activity review and Settings, and no New chat anywhere", async ({
    playwright,
  }) => {
    const { scenario } = await launchWithRide(playwright);
    try {
      await expect(navigation(scenario).getByRole("button")).toHaveText(PAGES);
      await expect(scenario.page.getByRole("button", { name: /new chat/iu })).toHaveCount(0);
      await expect(scenario.page.locator("body")).not.toContainText(/new chat/iu);
      await snap(scenario, "sidebar-light", scenario.page.locator("aside").first());
    } finally {
      await close(scenario);
    }
  });

  test("a relaunch saved while the old Plan page was open opens Coach", async ({ playwright }) => {
    const { scenario, today } = await launchWithRide(playwright);
    try {
      await scenario.page.evaluate((key) => localStorage.setItem(key, "true"), OLD_PLAN_RETURN_KEY);
      expect(
        await scenario.page.evaluate((key) => localStorage.getItem(key), OLD_PLAN_RETURN_KEY),
      ).toBe("true");
      await relaunch(playwright, scenario, today);
      await expect(
        navigation(scenario).locator('[aria-current="page"]'),
        "the relaunch lands on Coach",
      ).toHaveText(["Coach"]);
      await expect(scenario.page.locator("#message")).toBeVisible();
      await expect(navigation(scenario).getByRole("button")).toHaveText(PAGES);
    } finally {
      await close(scenario);
    }
  });

  test("Coach, Activity review, the Calendar, Plan details and End Plan still work", async ({
    playwright,
  }) => {
    const { scenario, workoutName } = await launchWithRide(playwright);
    try {
      const page = scenario.page;
      await navigation(scenario).getByRole("button", { name: "Coach", exact: true }).click();
      await expect(page.locator("#message")).toBeVisible();

      await navigation(scenario)
        .getByRole("button", { name: "Activity review", exact: true })
        .click();
      await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
      const row = page
        .getByRole("navigation", { name: "Activities" })
        .locator(`[data-ride-id="${rideKey(1)}"]`);
      await expect(row).toContainText("Synthetic road ride");
      await expect(page.getByRole("region", { name: "Planned workout match" })).toContainText(
        `${workoutName}?`,
      );

      await openCalendar(scenario);
      await page.getByRole("button", { name: "Plan details", exact: true }).click();
      const sheet = page.locator("[data-plan-details]");
      await expect(sheet.getByRole("heading", { name: "Plan details" })).toBeVisible();
      await sheet.getByRole("button", { name: "End Plan", exact: true }).click();
      const confirm = page.locator("[data-end-confirm]");
      await expect(confirm).toContainText("from tomorrow on.");
      await confirm.getByRole("button", { name: "End Plan", exact: true }).click();
      await expect(sheet).toBeHidden({ timeout: 15_000 });
      await expect(page.getByRole("heading", { name: "Plan ended", exact: true })).toBeVisible({
        timeout: 15_000,
      });
    } finally {
      await close(scenario);
    }
  });
});
