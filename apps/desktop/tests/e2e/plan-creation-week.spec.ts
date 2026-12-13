import { expect, test, type Page } from "@playwright/test";
import {
  answeredRow,
  draftCard,
  draftChip,
  pickFocus,
  skipLimits,
  stepCard,
} from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";

function continueButton(page: Page) {
  return stepCard(page, "week").getByRole("button", { name: "Continue", exact: true });
}

async function storedWeek(scenario: { readonly backend: { card(): Promise<unknown> } }) {
  const card = (await scenario.backend.card()) as { readonly week: { readonly value: unknown } };
  return card.week.value;
}

test.describe("Plan creation's usual week step", () => {
  test("fills the week in from intervals.icu rides and accepts it with Looks right", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page, backend } = scenario;
      await startCreationFromCalendar(page);
      await backend.seedUsualWeekHistory();
      await pickFocus(page, "General fitness");
      const week = stepCard(page, "week");
      await expect(week).toContainText(
        "Filled in from the hours you rode each week on intervals.icu.",
      );
      await expect(
        week.getByRole("img", { name: /^Hours ridden in each of the last 6 weeks: /u }),
      ).toBeVisible();
      await expect(week.getByRole("group", { name: "Hours a week" })).toContainText("7 h");
      await expect(week.getByRole("group", { name: "Longest ride" })).toContainText("3 h");
      for (const day of ["Tuesday", "Thursday", "Saturday", "Sunday"])
        await expect(week.getByRole("button", { name: day, exact: true })).toHaveAttribute(
          "aria-pressed",
          "true",
        );
      for (const day of ["Monday", "Wednesday", "Friday"])
        await expect(week.getByRole("button", { name: day, exact: true })).toHaveAttribute(
          "aria-pressed",
          "false",
        );
      await week.getByRole("button", { name: "Looks right", exact: true }).click();
      await expect(stepCard(page, "limits")).toBeVisible();
      await expect(answeredRow(page, "week")).toContainText(/^Week7 h · .+ · longest 3 h/u);
      expect(await storedWeek(scenario)).toMatchObject({
        mode: "fixed",
        usableWeekdays: [2, 4, 6, 7],
        weeklyHoursLimit: 7,
        longestWorkoutHours: 3,
        source: { kind: "history" },
      });
    } finally {
      await scenario.finish();
    }
  });

  test("offers each starting week when intervals.icu has no recent rides", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page } = scenario;
      await startCreationFromCalendar(page);
      await pickFocus(page, "General fitness");
      const presets = [
        { name: "3 days · 4 h a week", preset: "3-days-4h", hours: 4 },
        { name: "4 days · 6 h a week", preset: "4-days-6h", hours: 6 },
        { name: "5 days · 8 h a week", preset: "5-days-8h", hours: 8 },
      ] as const;
      for (const [index, choice] of presets.entries()) {
        const week = stepCard(page, "week");
        await expect(week).toContainText(
          "Pick a starting week; intervals.icu has no rides from the last 6 weeks.",
        );
        await week
          .getByRole("radiogroup", { name: "Starting week" })
          .getByRole("radio", { name: new RegExp(`^${choice.name}`, "u") })
          .click();
        if (index === 0) {
          await expect(
            continueButton(page),
            "Continue waits for how the athlete has ridden lately",
          ).toBeDisabled();
          await week.getByRole("radio", { name: "Most weeks", exact: true }).click();
        }
        await continueButton(page).click();
        await expect(stepCard(page, "limits")).toBeVisible();
        await expect(answeredRow(page, "week")).toContainText(`${choice.hours} h · `);
        expect(await storedWeek(scenario)).toMatchObject({
          weeklyHoursLimit: choice.hours,
          baseline: "regular",
          source: { kind: "preset", preset: choice.preset },
        });
        if (index < presets.length - 1)
          await answeredRow(page, "week").getByRole("button", { name: "Change week" }).click();
      }
    } finally {
      await scenario.finish();
    }
  });

  test("waits for hours, the longest ride, the starting point and a ride day in a fixed week of your own", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page } = scenario;
      await startCreationFromCalendar(page);
      await pickFocus(page, "General fitness");
      const week = stepCard(page, "week");
      await week.getByRole("radio", { name: /^Set my own/u }).click();
      const own = week.getByRole("group", { name: "Your own week" });
      await expect(own, "Set my own opens empty controls").toBeVisible();
      await expect(continueButton(page)).toBeDisabled();
      const tuesday = own.getByRole("button", { name: "Tuesday", exact: true });
      await tuesday.click();
      await own.getByRole("button", { name: "Longer", exact: true }).click();
      await week.getByRole("radio", { name: "Some weeks", exact: true }).click();
      await expect(continueButton(page), "Continue waits for the hours").toBeDisabled();
      await own.getByRole("button", { name: "More", exact: true }).click();
      await expect(continueButton(page)).toBeEnabled();
      await tuesday.click();
      await expect(continueButton(page), "a fixed week needs a ride day").toBeDisabled();
      await tuesday.click();
      await expect(continueButton(page)).toBeEnabled();
      await continueButton(page).click();
      await expect(stepCard(page, "limits")).toBeVisible();
      expect(await storedWeek(scenario)).toEqual({
        mode: "fixed",
        usableWeekdays: [2],
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        baseline: "occasional",
        source: { kind: "athlete" },
      });
    } finally {
      await scenario.finish();
    }
  });

  test("waits only for the longest ride in a flexible week of your own", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page } = scenario;
      await startCreationFromCalendar(page);
      await pickFocus(page, "General fitness");
      const week = stepCard(page, "week");
      await week.getByRole("radio", { name: /^Set my own/u }).click();
      const own = week.getByRole("group", { name: "Your own week" });
      await own.getByRole("checkbox", { name: /My ride days change from week to week/u }).check();
      await expect(
        own.getByRole("button", { name: "Tuesday", exact: true }),
        "a flexible week asks for no ride days",
      ).toHaveCount(0);
      await own.getByRole("button", { name: "More", exact: true }).click();
      await week.getByRole("radio", { name: "Starting again", exact: true }).click();
      await expect(continueButton(page), "Continue waits for the longest ride").toBeDisabled();
      await own.getByRole("button", { name: "Longer", exact: true }).click();
      await expect(continueButton(page)).toBeEnabled();
      await continueButton(page).click();
      await expect(stepCard(page, "limits")).toBeVisible();
      await expect(answeredRow(page, "week")).toContainText("ride days change");
      expect(await storedWeek(scenario)).toEqual({
        mode: "flexible",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        baseline: "starting-again",
        source: { kind: "athlete" },
      });
    } finally {
      await scenario.finish();
    }
  });

  test("edits a week filled in from intervals.icu, and the ride-days box makes it flexible", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page, backend } = scenario;
      await startCreationFromCalendar(page);
      await backend.seedUsualWeekHistory();
      await pickFocus(page, "General fitness");
      const week = stepCard(page, "week");
      const hours = week.getByRole("group", { name: "Hours a week" });
      const longest = week.getByRole("group", { name: "Longest ride" });
      await hours.getByRole("button", { name: "More", exact: true }).click();
      await expect(hours).toContainText("7 h 30");
      await longest.getByRole("button", { name: "Longer", exact: true }).click();
      await expect(longest).toContainText("3 h 30");
      const monday = week.getByRole("button", { name: "Monday", exact: true });
      await monday.click();
      await expect(monday).toHaveAttribute("aria-pressed", "true");

      const flexible = week.getByRole("checkbox", {
        name: "My ride days change from week to week",
      });
      await flexible.check();
      await expect(monday, "a flexible week asks for no ride days").toHaveCount(0);
      await expect(week).toContainText("You pick a day for each workout during the week.");
      await flexible.uncheck();
      await expect(monday, "the ride days come back as they were").toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(week).not.toContainText("You pick a day for each workout during the week.");
      await flexible.check();
      await week.getByRole("button", { name: "Looks right", exact: true }).click();
      await expect(stepCard(page, "limits")).toBeVisible();
      await expect(answeredRow(page, "week")).toContainText(
        "7 h 30 · ride days change · longest 3 h 30",
      );

      await skipLimits(page);
      await expect(draftChip(page, /^Any days$/u)).toBeVisible();
      await expect(draftChip(page, /^Up to 7 h 30 a week$/u)).toBeVisible();
      await expect(draftChip(page, /^Longest 3 h 30$/u)).toBeVisible();
      const firstWeek = draftCard(page).getByRole("region", { name: "Week 1", exact: true });
      await expect(firstWeek.getByText("Any day", { exact: true }).first()).toBeVisible();
      await expect(
        firstWeek.getByText(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+ Jan$/u),
        "a flexible week dates no workout",
      ).toHaveCount(0);
    } finally {
      await scenario.finish();
    }
  });
});
