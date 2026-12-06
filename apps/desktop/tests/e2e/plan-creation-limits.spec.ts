import { expect, test, type Page } from "@playwright/test";
import {
  acceptHistoryWeek,
  answers,
  draftCard,
  launchFlow,
  pickFocus,
  startCreation,
  stepCard,
  type FlowScenario,
} from "../helpers/plan-creation-flow.js";

const TYPED =
  "No rides on Fridays, a hard group ride every Saturday for 2 hours, and I like gravel";

function field(page: Page) {
  return stepCard(page, "limits").getByLabel("Limits to plan around");
}

function chips(page: Page) {
  return stepCard(page, "limits").getByRole("list", { name: "Limits in this Plan" });
}

async function storedLimits(scenario: FlowScenario) {
  return (await scenario.backend.card())?.limits ?? null;
}

async function reachLimits(scenario: FlowScenario) {
  await startCreation(scenario.page);
  await scenario.backend.seedUsualWeekHistory();
  await pickFocus(scenario.page, "General fitness");
  await acceptHistoryWeek(scenario.page);
}

test.describe("Plan creation's anything to plan around step", () => {
  test("turns typed text into chips at once, drops a removed chip, names the unused words, and Continue confirms the rest", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchFlow(playwright, testInfo);
    try {
      const { page, backend } = scenario;
      await reachLimits(scenario);
      backend.checker.understandLimits(TYPED, {
        rules: [
          { kind: "weekday-unavailable", day: 5 },
          { kind: "fixed-ride", day: 6, minutes: 120, effort: "hard" },
        ],
        unmatched: ["I like gravel"],
      });
      const limits = stepCard(page, "limits");
      await expect(limits.getByRole("button", { name: "Skip", exact: true })).toBeVisible();
      await field(page).fill(TYPED);
      await field(page).press("Enter");
      await expect(chips(page).getByRole("listitem")).toHaveCount(2);
      await expect(chips(page)).toContainText("No rides on Fri");
      await expect(chips(page)).toContainText("Hard group ride every Sat · 2 h");
      await expect(limits).toContainText("Not used: I like gravel");
      await expect(limits).toContainText("2 limits added.");
      await expect(field(page), "the field clears after a read").toHaveValue("");
      await expect(page.getByRole("article", { name: "Draft Plan, updated" })).toContainText(
        "Updated for your 2 limits",
      );
      expect(await storedLimits(scenario), "a chip is only a reading until Continue").toBeNull();

      await limits.getByRole("button", { name: "Remove No rides on Fri" }).click();
      await expect(chips(page).getByRole("listitem")).toHaveCount(1);
      await expect(limits).toContainText("1 limit added.");
      await limits.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      expect(await storedLimits(scenario)).toEqual({
        rules: [{ kind: "fixed-ride", day: 6, minutes: 120, effort: "hard" }],
      });
      await expect(answers(page)).toContainText("Hard group ride every Sat · 2 h");
      await expect(answers(page)).not.toContainText("No rides on Fri");
    } finally {
      await scenario.finish();
    }
  });

  test("seeds the field from each quick-add chip and reads the finished words", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchFlow(playwright, testInfo);
    try {
      const { page, backend } = scenario;
      await reachLimits(scenario);
      const limits = stepCard(page, "limits");
      for (const [chip, seed] of [
        ["+ Group ride", "Group ride every "],
        ["+ Max ride time", "Rides no longer than "],
        ["+ No hard efforts", "No hard efforts until "],
        ["+ Days away", "Away from "],
      ] as const) {
        await limits.getByRole("button", { name: chip, exact: true }).click();
        await expect(field(page)).toHaveValue(seed);
        await expect(field(page), "the field takes the cursor").toBeFocused();
      }
      backend.checker.understandLimits("Away from 24 to 27 January", {
        rules: [{ kind: "time-off", start: "1998-01-24", end: "1998-01-27" }],
        unmatched: [],
      });
      await field(page).pressSequentially("24 to 27 January");
      await limits.getByRole("button", { name: "Add", exact: true }).click();
      await expect(chips(page)).toContainText("Away Sat 24 Jan to Tue 27 Jan");
      await expect(limits).not.toContainText("Not used");
      await limits.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      expect(await storedLimits(scenario)).toEqual({
        rules: [{ kind: "time-off", start: "1998-01-24", end: "1998-01-27" }],
      });
    } finally {
      await scenario.finish();
    }
  });

  test("Skip with an empty field stores an explicit none", async ({ playwright }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchFlow(playwright, testInfo);
    try {
      const { page } = scenario;
      await reachLimits(scenario);
      const limits = stepCard(page, "limits");
      await expect(limits.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
      await limits.getByRole("button", { name: "Skip", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      expect(await storedLimits(scenario)).toEqual({ rules: [] });
      await expect(answers(page)).toContainText("None");
    } finally {
      await scenario.finish();
    }
  });
});
