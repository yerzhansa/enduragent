import { expect, test } from "@playwright/test";
import { syncRaces } from "../helpers/plan-creation-sources.js";
import {
  acceptHistoryWeek,
  answeredRow,
  answers,
  draftCard,
  pickFocus,
  skipLimits,
  stepCard,
} from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";

test.describe("Plan creation's goal step", () => {
  test("takes a race synced from intervals.icu as the goal with one tap", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
      backend.setSyncedEventCandidate({
        id: 41,
        name: "Valley Gran Fondo",
        start_date_local: "1998-03-01T08:00:00",
        category: "RACE_A",
      });
    });
    try {
      const { page } = scenario;
      await startCreationFromCalendar(page);
      const races = stepCard(page, "goal").getByRole("radiogroup", { name: "Races" });
      const race = races.getByRole("radio", { name: /Valley Gran Fondo/u });
      await expect(race, "the synced race is offered unselected").toHaveAttribute(
        "aria-checked",
        "false",
      );
      await expect(race).toContainText(/Sun 1 Mar · A race · 8 weeks away/u);
      await race.click();
      await expect(stepCard(page, "week")).toBeVisible();
      await expect(answeredRow(page, "goal")).toContainText("Valley Gran Fondo · Sun 1 Mar");
      expect((await scenario.backend.card())?.goal).toMatchObject({ kind: "event-candidate" });
    } finally {
      await scenario.finish();
    }
  });

  test("builds a Focus for 8 weeks, then 12 weeks after Change goal", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page } = scenario;
      await startCreationFromCalendar(page);
      const length = stepCard(page, "goal").getByRole("radiogroup", { name: "Plan length" });
      await expect(length.getByRole("radio", { name: "8 weeks", exact: true })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await pickFocus(page, "Raise FTP");
      await expect(answeredRow(page, "goal")).toContainText("Raise FTP · 8 weeks");
      expect((await scenario.backend.card())?.goal).toEqual({
        kind: "focus",
        focus: "raise-ftp",
        weeks: 8,
      });

      await answeredRow(page, "goal").getByRole("button", { name: "Change goal" }).click();
      await expect(
        stepCard(page, "goal").getByRole("button", { name: /^Raise FTP/u }),
        "the reopened goal step keeps the current choice selected",
      ).toHaveAttribute("aria-pressed", "true");
      await pickFocus(page, "Endurance", "12 weeks");
      await expect(answeredRow(page, "goal")).toContainText("Endurance · 12 weeks");
      expect((await scenario.backend.card())?.goal).toEqual({
        kind: "focus",
        focus: "endurance",
        weeks: 12,
      });
    } finally {
      await scenario.finish();
    }
  });

  test("sets another Plan length with the Other stepper, from 4 weeks up", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page } = scenario;
      await startCreationFromCalendar(page);
      const goal = stepCard(page, "goal");
      await goal.getByRole("radio", { name: "Other length, 4 to 24 weeks" }).click();
      const stepper = goal.getByRole("group", { name: "Plan length in weeks, 4 to 24" });
      await expect(stepper).toBeVisible();
      const fewer = stepper.getByRole("button", { name: "One week fewer" });
      const more = stepper.getByRole("button", { name: "One week more" });
      await expect(stepper, "Other opens on 10 weeks").toContainText("10 weeks");
      for (let step = 0; step < 6; step++) await fewer.click();
      await expect(stepper).toContainText("4 weeks");
      await expect(fewer, "the stepper stops at 4 weeks").toBeDisabled();
      for (let step = 0; step < 10; step++) await more.click();
      await expect(stepper).toContainText("14 weeks");
      await pickFocus(page, "Climbing");
      await expect(answeredRow(page, "goal")).toContainText("Climbing · 14 weeks");
      expect((await scenario.backend.card())?.goal).toEqual({
        kind: "focus",
        focus: "climbing",
        weeks: 14,
      });
    } finally {
      await scenario.finish();
    }
  });

  test("takes another event by its name and date", async ({ playwright }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page } = scenario;
      await startCreationFromCalendar(page);
      const goal = stepCard(page, "goal");
      await goal.getByRole("radio", { name: /Another event/u }).click();
      const use = goal.getByRole("button", { name: "Use this event" });
      await expect(use, "an event needs its name and date first").toBeDisabled();
      await goal.getByLabel("Event name").fill("Hill Climb");
      await goal.getByLabel("Event date").fill("1998-04-19");
      await use.click();
      await expect(stepCard(page, "week")).toBeVisible();
      await expect(answeredRow(page, "goal")).toContainText("Hill Climb · Sun 19 Apr");
      expect((await scenario.backend.card())?.goal).toEqual({
        kind: "event-manual",
        name: "Hill Climb",
        date: "1998-04-19",
      });
    } finally {
      await scenario.finish();
    }
  });

  test("lists every upcoming A, B and C race by date, unselected, and takes the one tapped", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
      syncRaces(backend, [
        {
          id: 51,
          name: "Valley Gran Fondo",
          start_date_local: "1998-04-19T08:00:00",
          category: "RACE_A",
        },
        {
          id: 52,
          name: "Spring Classic",
          start_date_local: "1998-03-01T09:00:00",
          category: "RACE_B",
        },
        {
          id: 53,
          name: "Winter Crit",
          start_date_local: "1998-02-01T10:00:00",
          category: "RACE_C",
        },
        {
          id: 54,
          name: "December Cross",
          start_date_local: "1997-12-20T10:00:00",
          category: "RACE_A",
        },
      ]);
    });
    try {
      const { page, backend } = scenario;
      await startCreationFromCalendar(page);
      const races = stepCard(page, "goal").getByRole("radiogroup", { name: "Races" });
      const rows = races.locator('[data-parity="goal.race"]');
      await expect(rows).toHaveCount(3);
      await expect(races.getByRole("radio", { name: /^Another event/u })).toBeVisible();
      await expect(rows.nth(0)).toContainText("Winter Crit");
      await expect(rows.nth(0)).toContainText("Sun 1 Feb · C race · 4 weeks away");
      await expect(rows.nth(1)).toContainText("Spring Classic");
      await expect(rows.nth(1)).toContainText("Sun 1 Mar · B race · 8 weeks away");
      await expect(rows.nth(2)).toContainText("Valley Gran Fondo");
      await expect(rows.nth(2)).toContainText("Sun 19 Apr · A race · 15 weeks away");
      for (const row of await rows.all())
        await expect(row).toHaveAttribute("aria-checked", "false");
      await expect(races, "a race already past is not offered").not.toContainText("December Cross");

      await backend.seedUsualWeekHistory();
      await rows.nth(1).click();
      await expect(answeredRow(page, "goal")).toContainText("Spring Classic · Sun 1 Mar");
      await acceptHistoryWeek(page);
      await skipLimits(page);
      await expect(draftCard(page).getByRole("heading", { level: 3 })).toHaveText(
        "8 weeks to Spring Classic",
      );
      await answers(page)
        .locator('[data-parity="draft.answer.goal"]')
        .getByRole("button", { name: "Change", exact: true })
        .click();
      await expect(rows.nth(1), "the reopened goal step shows the race taken").toHaveAttribute(
        "aria-checked",
        "true",
      );
      await expect(rows.nth(0)).toHaveAttribute("aria-checked", "false");
      await expect(rows.nth(2)).toHaveAttribute("aria-checked", "false");
    } finally {
      await scenario.finish();
    }
  });
});
