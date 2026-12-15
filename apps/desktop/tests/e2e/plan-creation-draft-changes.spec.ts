import { expect, test, type Page } from "@playwright/test";
import type { PlanCreationCardDraft } from "@enduragent/coach-contract";
import {
  acceptHistoryWeek,
  answers,
  closePopover,
  draftCard,
  draftChip,
  openChip,
  pickFocus,
  stepCard,
  type FlowScenario,
} from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";

const LIMIT = "No rides on Fridays";

async function card(scenario: FlowScenario) {
  const value = await scenario.backend.card();
  if (value === null) throw new TypeError("Plan creation is not open");
  return value;
}

function hardestWeek(draft: PlanCreationCardDraft | null): number {
  if (draft === null) throw new TypeError("Plan creation has no Draft");
  return Math.max(
    ...draft.weeks.map((week) => week.workouts.filter((workout) => workout.kind === "hard").length),
  );
}

function quickChanges(page: Page) {
  return draftCard(page).locator('[data-parity="draft.quick-changes"]');
}

async function reachDraft(scenario: FlowScenario, focus: "Raise FTP" | "General fitness") {
  const { page, backend } = scenario;
  await startCreationFromCalendar(page);
  await backend.seedUsualWeekHistory();
  backend.checker.understandLimits(LIMIT, {
    rules: [{ kind: "weekday-unavailable", day: 5 }],
    unmatched: [],
  });
  await pickFocus(page, focus);
  await acceptHistoryWeek(page);
  const limits = stepCard(page, "limits");
  await limits.getByLabel("Limits to plan around").fill(LIMIT);
  await limits.getByLabel("Limits to plan around").press("Enter");
  await expect(limits.getByRole("list", { name: "Limits in this Plan" })).toContainText(
    "No rides on Fri",
  );
  await limits.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(draftCard(page)).toBeVisible();
}

test.describe("Plan creation's Draft changes", () => {
  test("applies each quick change to the Draft", async ({ playwright }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
    });
    try {
      const { page } = scenario;
      await reachDraft(scenario, "Raise FTP");
      const offered = quickChanges(page);
      await expect(offered).toContainText("Quick changes");

      const hardDays = hardestWeek((await card(scenario)).draft);
      expect(
        hardDays,
        "One less hard day is offered for a week with two hard days or more",
      ).toBeGreaterThanOrEqual(2);
      await offered.getByRole("button", { name: "One less hard day", exact: true }).click();
      const fewer = hardDays - 1;
      await expect
        .poll(async () => (await card(scenario)).overrides.maxHardSessionsPerWeek)
        .toBe(fewer);
      expect(
        hardestWeek((await card(scenario)).draft),
        "no week of the rebuilt Draft has more hard days than the new cap",
      ).toBe(fewer);

      await offered.getByRole("button", { name: "Longer weekend ride", exact: true }).click();
      await expect(draftChip(page, /^Longest 3 h 30/u)).toBeVisible();
      expect((await card(scenario)).week.value).toMatchObject({
        longestWorkoutHours: 3.5,
        source: { kind: "athlete" },
      });

      await offered.getByRole("button", { name: "Start a week later", exact: true }).click();
      await expect(draftChip(page, /^Starts Mon 12 Jan/u)).toBeVisible();
      expect((await card(scenario)).overrides).toMatchObject({
        start: "1998-01-12",
        maxHardSessionsPerWeek: fewer,
      });
      expect((await card(scenario)).limits).toEqual({
        rules: [{ kind: "weekday-unavailable", day: 5 }],
      });
    } finally {
      await scenario.finish();
    }
  });

  test("Change goal and Change week from the Draft keep everything else", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
    });
    try {
      const { page } = scenario;
      await reachDraft(scenario, "General fitness");
      let popover = await openChip(page, /^Starts Mon 5 Jan/u);
      await popover.getByRole("button", { name: "Wed 7 Jan", exact: true }).click();
      await expect(draftChip(page, /^Starts Wed 7 Jan/u)).toBeVisible();
      await closePopover(page);
      popover = await openChip(page, /^FTP 276 W/u);
      await popover.getByRole("radio", { name: /Type a number/u }).click();
      await popover.getByRole("textbox", { name: "FTP in watts" }).fill("250");
      await popover.getByRole("textbox", { name: "FTP in watts" }).press("Enter");
      await expect(draftChip(page, /^FTP 250 W/u)).toBeVisible();
      await closePopover(page);
      const before = await card(scenario);

      await answers(page)
        .locator('[data-parity="draft.answer.goal"]')
        .getByRole("button", { name: "Change", exact: true })
        .click();
      await expect(
        stepCard(page, "goal").getByRole("button", { name: /^General fitness/u }),
        "the reopened goal step shows the current choice",
      ).toHaveAttribute("aria-pressed", "true");
      await pickFocus(page, "Endurance", "12 weeks");
      await expect(draftCard(page)).toBeVisible();
      await expect(draftCard(page)).toContainText("12 weeks · Endurance");
      const afterGoal = await card(scenario);
      expect(afterGoal.goal).toEqual({ kind: "focus", focus: "endurance", weeks: 12 });
      expect(afterGoal.week).toEqual(before.week);
      expect(afterGoal.limits).toEqual(before.limits);
      expect(afterGoal.overrides).toEqual(before.overrides);
      await expect(draftChip(page, /^Starts Wed 7 Jan/u)).toBeVisible();
      await expect(draftChip(page, /^FTP 250 W/u)).toBeVisible();

      await answers(page)
        .locator('[data-parity="draft.answer.week"]')
        .getByRole("button", { name: "Change", exact: true })
        .click();
      const week = stepCard(page, "week");
      await expect(week.getByRole("group", { name: "Hours a week" })).toContainText("7 h");
      await week
        .getByRole("group", { name: "Hours a week" })
        .getByRole("button", { name: "More", exact: true })
        .click();
      await week.getByRole("button", { name: "Looks right", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      await expect(draftChip(page, /^Up to 7 h 30 a week/u)).toBeVisible();
      const afterWeek = await card(scenario);
      expect(afterWeek.week.value).toMatchObject({ weeklyHoursLimit: 7.5 });
      expect(afterWeek.goal).toEqual(afterGoal.goal);
      expect(afterWeek.limits).toEqual(before.limits);
      expect(afterWeek.overrides).toEqual(before.overrides);
      await expect(answers(page)).toContainText("No rides on Fri");
    } finally {
      await scenario.finish();
    }
  });

  test("reopens Limits from the Draft, and Back to Draft keeps the confirmed limits", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
    });
    try {
      const { page, backend } = scenario;
      await reachDraft(scenario, "General fitness");
      const row = answers(page).locator('[data-parity="draft.answer.limits"]');
      await expect(row).toContainText("No rides on Fri");
      await row.getByRole("button", { name: "Change", exact: true }).click();

      const limits = stepCard(page, "limits");
      const chips = limits.getByRole("list", { name: "Limits in this Plan" });
      await expect(chips.getByRole("listitem"), "Limits opens on the confirmed chips").toHaveText([
        "No rides on Fri",
      ]);
      await expect(limits.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
      await limits.getByRole("button", { name: "Remove No rides on Fri" }).click();
      await expect(limits.getByRole("button", { name: "Skip", exact: true })).toBeVisible();
      await limits.getByRole("button", { name: "Back to Draft", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      await expect(row, "Back to Draft drops the unconfirmed removal").toContainText(
        "No rides on Fri",
      );

      await row.getByRole("button", { name: "Change", exact: true }).click();
      await expect(chips.getByRole("listitem")).toHaveText(["No rides on Fri"]);
      backend.checker.understandLimits("Rides up to 2 hours", {
        rules: [{ kind: "max-duration", minutes: 120 }],
        unmatched: [],
      });
      await limits.getByLabel("Limits to plan around").fill("Rides up to 2 hours");
      await limits.getByLabel("Limits to plan around").press("Enter");
      await expect(chips.getByRole("listitem")).toHaveText(["No rides on Fri", "Rides up to 2 h"]);
      await limits.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      await expect(row).toContainText("No rides on Fri");
      await expect(row).toContainText("Rides up to 2 h");
      await expect(
        draftChip(page, /^Starts Mon 5 Jan$/u),
        "the Draft keeps its chips",
      ).toBeVisible();
    } finally {
      await scenario.finish();
    }
  });

  test("adds the first limit from the Draft, and Back to Draft adds nothing", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page, backend } = scenario;
      await startCreationFromCalendar(page);
      await backend.seedUsualWeekHistory();
      await pickFocus(page, "General fitness");
      await acceptHistoryWeek(page);
      await stepCard(page, "limits").getByRole("button", { name: "Skip", exact: true }).click();
      const row = answers(page).locator('[data-parity="draft.answer.limits"]');
      await expect(row).toContainText("None");
      await row.getByRole("button", { name: "Add", exact: true }).click();

      const limits = stepCard(page, "limits");
      backend.checker.understandLimits(LIMIT, {
        rules: [{ kind: "weekday-unavailable", day: 5 }],
        unmatched: [],
      });
      await limits.getByLabel("Limits to plan around").fill(LIMIT);
      await limits.getByLabel("Limits to plan around").press("Enter");
      await expect(limits.getByRole("list", { name: "Limits in this Plan" })).toContainText(
        "No rides on Fri",
      );
      await limits.getByRole("button", { name: "Back to Draft", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      await expect(row).toContainText("None");
      await expect(row.getByRole("button", { name: "Add", exact: true })).toBeVisible();
    } finally {
      await scenario.finish();
    }
  });
});
