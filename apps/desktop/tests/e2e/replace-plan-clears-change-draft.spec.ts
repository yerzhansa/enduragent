import { expect, test } from "@playwright/test";
import { isoDay, openCalendar, snap } from "../helpers/calendar-app.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { launchNewChatFlow } from "../helpers/new-chat-plan-creation.js";
import { coachPage, stepCard } from "../helpers/plan-creation-flow.js";

const MONDAY = 19980105;
const EARLIER_DRAFT = "Should I add an easy spin before the weekend?";
const ASKED =
  /^Please change my ride on (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]+:$/u;

test.describe("Replace Plan after an unsent Ask the coach to change your Plan", () => {
  test("opens Plan creation, keeps the unsent text, and sends it to the Coach as a message", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(
      playwright,
      testInfo,
      async (backend) => {
        const seed = await backend.seedActiveTraining();
        if (seed.planId === null) throw new TypeError("Training Plan was not activated");
        await backend.calendarIdle();
        await backend.recordSuccessfulSync(Date.parse(`${isoDay(MONDAY)}T06:00:00Z`));
      },
      undefined,
      { keepsDraftText: true },
    );
    const requests = (method: string) =>
      scenario.backend.creationRequests.filter((request) => request.method === method).length;
    try {
      const { page, feed } = scenario;
      const chat = newChatPage(page);
      await coachPage(page).click();
      await chat.box.fill(EARLIER_DRAFT);

      await openCalendar(scenario);
      await page.locator("[data-workout-id]").nth(1).click();
      const card = page.getByRole("dialog");
      await expect(card, "clicking a workout opens no card").toBeVisible();
      await card
        .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
        .click();
      await expect
        .poll(async () => (await chat.box.inputValue()).split("\n\n"))
        .toEqual([EARLIER_DRAFT, expect.stringMatching(ASKED)]);
      const typed = await chat.box.inputValue();
      await snap(scenario, "replace-change-draft-before-replace");

      await openCalendar(scenario);
      await page.getByRole("button", { name: "Plan details", exact: true }).click();
      await page
        .locator("[data-plan-details]")
        .getByRole("button", { name: "Replace Plan", exact: true })
        .click();
      await expect
        .poll(async () => (await scenario.backend.card())?.step ?? null, {
          message: "Replace Plan did not open a Plan creation at the goal step",
        })
        .toBe("goal");
      await expect(stepCard(page, "goal")).toBeVisible();
      await snap(scenario, "replace-change-draft-after-replace");
      await expect(chat.box, "Replace Plan lost the unsent text").toHaveValue(typed);
      await expect(chat.box).toBeEnabled();
      await chat.send.click();
      await expect
        .poll(
          () => feed.actions.flatMap((action) => (action.kind === "send" ? [action.text] : [])),
          {
            message: "Send after Replace did not reach the coach as a Chat message",
          },
        )
        .toEqual([typed]);
      await expect(chat.box).toHaveValue("");
      expect(
        requests("plan_change.preview"),
        "Send after Replace asked for a Plan Change on the Plan being replaced",
      ).toBe(0);
    } finally {
      await scenario.finish();
    }
  });
});
