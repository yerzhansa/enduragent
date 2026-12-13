import { expect, test } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import {
  acceptHistoryWeek,
  answers,
  draftCard,
  draftChip,
  pickFocus,
  skipLimits,
} from "../helpers/plan-creation-flow.js";
import {
  coachInFeed,
  launchNewChatFlow,
  startCreationFromCalendar,
} from "../helpers/new-chat-plan-creation.js";

test.describe("Plan creation changed from the Coach conversation", () => {
  test("rebuilds the Draft for each change the coach makes, and leaves it alone when one does not fit", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
    });
    try {
      const { page, backend } = scenario;
      await startCreationFromCalendar(page);
      await backend.seedUsualWeekHistory();
      await pickFocus(page, "General fitness");
      await acceptHistoryWeek(page);
      await skipLimits(page);
      await expect(draftChip(page, /^Longest 3 h$/u)).toBeVisible();
      const conversation = page.locator("main");
      const coach = coachInFeed(scenario);
      const chat = newChatPage(page);

      coach.onMessage("Make my longest ride 4 hours", "Your longest ride is now 4 hours.", {
        kind: "week",
        longestWorkoutHours: 4,
      });
      await chat.say("Make my longest ride 4 hours");
      await expect(conversation.getByText("Your longest ride is now 4 hours.")).toBeVisible();
      await expect(draftChip(page, /^Longest 4 h$/u)).toBeVisible();
      await expect(answers(page).locator('[data-parity="draft.answer.week"]')).toContainText(
        "longest 4 h",
      );

      coach.onMessage("I can't ride on Fridays", "Fridays are now off.", {
        kind: "add-limit",
        rule: { kind: "weekday-unavailable", day: 5 },
      });
      await chat.say("I can't ride on Fridays");
      await expect(conversation.getByText("Fridays are now off.")).toBeVisible();
      await expect(answers(page).locator('[data-parity="draft.answer.limits"]')).toContainText(
        "No rides on Fri",
      );

      coach.onMessage("My FTP is 260", "Your FTP is now 260 W.", {
        kind: "overrides",
        ftp: { kind: "typed", watts: 260 },
      });
      await chat.say("My FTP is 260");
      await expect(draftChip(page, /^FTP 260 W$/u)).toBeVisible();
      await expect(
        draftCard(page)
          .getByText(/ at 229–244 W$/u)
          .first(),
        "the hard targets are 88% and 94% of the coach's 260 W",
      ).toBeVisible();

      coach.onMessage(
        "Take Tuesdays off my limits",
        "That change did not fit. Change it in the card.",
        {
          kind: "remove-limit",
          rule: { kind: "weekday-unavailable", day: 2 },
        },
      );
      await chat.say("Take Tuesdays off my limits");
      await expect(
        conversation.getByText("That change did not fit. Change it in the card."),
      ).toBeVisible();
      expect(coach.results.map((result) => result.status)).toEqual([
        "changed",
        "changed",
        "changed",
        "rejected",
      ]);
      await expect(answers(page).locator('[data-parity="draft.answer.limits"]')).toContainText(
        "No rides on Fri",
      );
      await expect(draftChip(page, /^Longest 4 h$/u)).toBeVisible();
      await expect(draftChip(page, /^FTP 260 W$/u)).toBeVisible();
    } finally {
      await scenario.finish();
    }
  });
});
