import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  acceptHistoryWeek,
  closePopover,
  draftCard,
  draftChip,
  openChip,
  pickFocus,
  skipLimits,
  stepCard,
  type FlowScenario,
} from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";

function shownWeeks(page: Page): Locator {
  return draftCard(page).locator('[data-parity="draft.weeks"]').getByRole("region");
}

function week(page: Page, number: number): Locator {
  return draftCard(page)
    .locator('[data-parity="draft.weeks"]')
    .getByRole("region", { name: `Week ${number}`, exact: true });
}

async function reachDraft(scenario: FlowScenario): Promise<void> {
  await startCreationFromCalendar(scenario.page);
  await scenario.backend.seedUsualWeekHistory();
  await pickFocus(scenario.page, "General fitness");
  await acceptHistoryWeek(scenario.page);
  await skipLimits(scenario.page);
}

async function rideDates(region: Locator): Promise<string[]> {
  return (await region.innerText()).match(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+ Jan$/gmu) ?? [];
}

async function estimatedFtp(backend: FlowScenario["backend"]): Promise<void> {
  await backend.syncFtp();
  await backend.landIcuEstimates([19980104], 276);
}

test.describe("Plan creation's Draft as it renders", () => {
  test("shows the phases and Weeks 1 and 2, and Show all opens every week", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, estimatedFtp);
    try {
      const { page } = scenario;
      await reachDraft(scenario);
      const draft = draftCard(page);
      await expect(draft.getByRole("heading", { level: 3 })).toHaveText(
        "8 weeks · General fitness",
      );
      const phases = draft.locator('[data-parity="draft.phases"]');
      await expect(phases).toContainText("Phases");
      const chart = phases.getByRole("img");
      await expect(chart).toHaveAttribute(
        "aria-label",
        /^Weekly time over 8 weeks: Base weeks 1 to /u,
      );
      await expect(chart.locator("span"), "one bar for each week of the Plan").toHaveCount(8);

      await expect(shownWeeks(page), "the Draft opens with Weeks 1 and 2").toHaveCount(2);
      await expect(week(page, 1)).toContainText("5–11 Jan");
      await expect(week(page, 2)).toContainText("12–18 Jan");
      expect(await rideDates(week(page, 1)), "Week 1 rides on the usual ride days").toEqual([
        "Tue 6 Jan",
        "Thu 8 Jan",
        "Sat 10 Jan",
        "Sun 11 Jan",
      ]);
      const showAll = draft.getByRole("button", { name: "Show all 8 weeks", exact: true });
      await expect(showAll).toHaveAttribute("aria-expanded", "false");
      await showAll.click();
      await expect(shownWeeks(page)).toHaveCount(8);
      for (let number = 1; number <= 8; number++)
        await expect(shownWeeks(page).nth(number - 1)).toHaveAccessibleName(`Week ${number}`);
      await expect(week(page, 8)).toContainText("23 Feb–1 Mar");
      const showFewer = draft.getByRole("button", { name: "Show weeks 1 and 2", exact: true });
      await expect(showFewer).toHaveAttribute("aria-expanded", "true");
      await showFewer.click();
      await expect(shownWeeks(page)).toHaveCount(2);
      await expect(showAll).toBeVisible();
    } finally {
      await scenario.finish();
    }
  });

  for (const race of [
    { name: "Valley Gran Fondo", date: "1998-08-02", weeksAway: 30 },
    { name: "Valley Gran Fondo", date: "1998-03-15", weeksAway: 10 },
  ]) {
    const title =
      race.weeksAway > 24
        ? "a race 30 weeks away shows a base Plan and its end date, not '12 weeks to' the race"
        : "a race 10 weeks away still counts the weeks to the race";
    test(title, async ({ playwright }, testInfo) => {
      test.setTimeout(120_000);
      const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
        await estimatedFtp(backend);
        backend.setSyncedEventCandidate({
          id: 41,
          name: race.name,
          start_date_local: `${race.date}T08:00:00`,
          category: "RACE_A",
        });
      });
      try {
        const { page } = scenario;
        await startCreationFromCalendar(page);
        await scenario.backend.seedUsualWeekHistory();
        await stepCard(page, "goal")
          .getByRole("radiogroup", { name: "Races" })
          .getByRole("radio", { name: /Valley Gran Fondo/u })
          .click();
        await acceptHistoryWeek(page);
        const summary = page.getByRole("article", { name: "Draft Plan, updated" });
        await expect(summary).toBeVisible();
        const preview = await summary.innerText();
        await skipLimits(page);
        const heading = draftCard(page).getByRole("heading", { level: 3 });
        const note = "This base Plan ends Sun 29 Mar; Valley Gran Fondo comes later, on Sun 2 Aug.";
        if (race.weeksAway > 24) {
          await expect(heading, "12 weeks do not reach a race 30 weeks away").not.toHaveText(
            /weeks to Valley Gran Fondo/u,
          );
          expect(preview).not.toContain("weeks to Valley Gran Fondo");
          await expect(heading).toHaveText("12-week base Plan");
          await expect(draftCard(page)).toContainText(note);
          expect(preview).toContain("12-week base Plan");
          expect(preview).toContain(note);
        } else {
          await expect(heading).toHaveText("10 weeks to Valley Gran Fondo");
          expect(preview).toContain("10 weeks to Valley Gran Fondo");
          await expect(draftCard(page)).not.toContainText("base Plan");
        }
      } finally {
        await scenario.finish();
      }
    });
  }

  test("moves workouts, dates and watts with each chip edit", async ({ playwright }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, estimatedFtp);
    try {
      const { page } = scenario;
      await reachDraft(scenario);
      const hard = week(page, 1).getByText(/^3 × 13m at /u);
      await expect(hard).toHaveText("3 × 13m at 243–259 W");

      let popover = await openChip(page, /^FTP 276 W$/u);
      await popover.getByRole("radio", { name: /^By feel/u }).click();
      await expect(draftChip(page, /^FTP by feel$/u)).toBeVisible();
      await expect(hard, "by feel, a target reads as a share of FTP").toHaveText(
        "3 × 13m at 88–94%",
      );
      await expect(shownWeeks(page).getByText(/ W$/u)).toHaveCount(0);
      await popover.getByRole("radio", { name: "Type a number", exact: true }).click();
      const watts = popover.getByRole("textbox", { name: "FTP in watts" });
      await watts.fill("250");
      await watts.press("Enter");
      await expect(draftChip(page, /^FTP 250 W$/u)).toBeVisible();
      await expect(hard, "88% and 94% of a 250 W FTP").toHaveText("3 × 13m at 220–235 W");
      await closePopover(page);

      popover = await openChip(page, /^Starts Mon 5 Jan$/u);
      await popover.getByRole("button", { name: "Wed 7 Jan", exact: true }).click();
      await expect(draftChip(page, /^Starts Wed 7 Jan$/u)).toBeVisible();
      await closePopover(page);
      await expect(week(page, 1), "Week 1 starts on the new start").toContainText("7–13 Jan");
      expect(await rideDates(week(page, 1)), "nothing is planned before the new start").toEqual([
        "Thu 8 Jan",
        "Sat 10 Jan",
        "Sun 11 Jan",
        "Tue 13 Jan",
      ]);

      popover = await openChip(page, /^Tue, Thu, Sat, Sun$/u);
      await popover.getByRole("button", { name: "Friday", exact: true }).click();
      await expect(draftChip(page, /^Tue, Thu, Fri, Sat, Sun$/u)).toBeVisible();
      await closePopover(page);
      await expect
        .poll(() => rideDates(week(page, 1)), { message: "Week 1 also rides on Friday" })
        .toEqual(["Thu 8 Jan", "Fri 9 Jan", "Sat 10 Jan", "Sun 11 Jan", "Tue 13 Jan"]);
    } finally {
      await scenario.finish();
    }
  });
});
