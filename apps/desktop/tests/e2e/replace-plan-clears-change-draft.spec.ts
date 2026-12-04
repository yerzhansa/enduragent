import { expect, test } from "@playwright/test";
import { close, isoDay, launch, openCalendar, snap } from "../helpers/calendar-app.js";

const MONDAY = 19980105;
const EARLIER_DRAFT = "Should I add an easy spin before the weekend?";

test.describe("Replace Plan after an unsent Ask the coach to change your Plan", () => {
  test("leaves Plan Change mode like Cancel, brings back the earlier draft, and keeps the change request away from the replaced Plan", async ({
    playwright,
  }) => {
    const scenario = await launch(
      playwright,
      async (backend) => {
        const seed = await backend.seedActiveTraining();
        if (seed.planId === null) throw new TypeError("Training Plan was not activated");
        await backend.calendarIdle();
        await backend.recordSuccessfulSync(Date.parse(`${isoDay(MONDAY)}T06:00:00Z`));
        return isoDay(MONDAY);
      },
      "light",
      { keepsDraftText: true },
    );
    const requests = (method: string) =>
      scenario.backend.creationRequests.filter((request) => request.method === method).length;
    try {
      const page = scenario.page;
      const composer = page.locator("#message");
      const changeBar = page.locator("[data-plan-change-composer-bar]");
      await composer.fill(EARLIER_DRAFT);

      await openCalendar(scenario);
      await page.locator("[data-workout-id]").nth(1).click();
      const card = page.getByRole("dialog");
      await expect(card, "clicking a workout opens no card").toBeVisible();
      await card
        .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
        .click();
      await expect(composer).toHaveValue(
        /^Please change my (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day rides:$/u,
      );
      await expect(changeBar).toContainText("Your earlier draft comes back after this change.");
      await snap(scenario, "replace-change-draft-before-replace");

      await openCalendar(scenario);
      await page.getByRole("button", { name: "Plan details", exact: true }).click();
      await page
        .locator("[data-plan-details]")
        .getByRole("button", { name: "Replace Plan", exact: true })
        .click();
      const question = page.locator('[data-parity="question.card"][data-question="goal"]');
      await expect(question).toContainText("Plan creation · question 1 of 10");
      await snap(scenario, "replace-change-draft-after-replace");
      await expect(changeBar, "Replace Plan left the composer in Plan Change mode").toHaveCount(0);
      await expect(
        composer,
        "the unsent change request about the replaced Plan stayed in the composer",
      ).not.toHaveValue(/Please change/u);
      await expect(composer, "Replace Plan did not bring back the earlier draft").toHaveValue(
        EARLIER_DRAFT,
      );
      await expect(page.getByRole("button", { name: "Send message", exact: true })).toBeDisabled();
      await expect(
        question.locator('[data-parity="question.title"]'),
        "leaving Plan Change mode took focus away from intake question 1",
      ).toBeFocused();

      await question.getByRole("button", { name: "Later", exact: true }).click();
      await expect(composer).toBeEnabled();
      await page.getByRole("button", { name: "Send message", exact: true }).click();
      await expect
        .poll(() => scenario.backend.chatSubmissions, {
          message: "Send after Replace did not reach the coach as a Chat message",
        })
        .toBeGreaterThan(0);
      await expect(composer).toHaveValue("");
      await expect(page.getByText(EARLIER_DRAFT, { exact: true }).first()).toBeVisible();
      expect(
        requests("plan_change.preview"),
        "Send after Replace asked for a Plan Change on the Plan being replaced",
      ).toBe(0);

      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(question).toBeVisible();
      const answersBefore = requests("plan_creation.answer");
      await question.locator('[data-parity="choice.row"][data-answer="fitness"]').click();
      await expect(
        page.locator('[data-parity="question.card"]').filter({ hasText: "question 2 of 10" }),
        "answering intake question 1 did not move Plan creation on",
      ).toBeVisible();
      expect(requests("plan_creation.answer")).toBe(answersBefore + 1);
      expect(requests("plan_change.preview")).toBe(0);
      await snap(scenario, "replace-change-draft-question-2");
    } finally {
      await close(scenario);
    }
  });
});
