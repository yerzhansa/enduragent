import { expect, test } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  ABOUT_CHANGE,
  ABOUT_RIDE,
  askAboutRide,
  askAboutWorkout,
  expectAddedTextInView,
  openActivityReview,
  scrollUp,
  withPlanAndRide,
} from "../helpers/ask-coach.js";
import { isoDay, snap } from "../helpers/calendar-app.js";
import { openView } from "../helpers/coach-setup.js";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const TEST_REQUEST = "Please add a 20-minute FTP test to my Plan, so we can check my FTP.";
const SUNDAY = 19980301;

async function proposeFtp(backend: PlanCreationBackend): Promise<void> {
  const settings = (ftp: number, daysAgo: number) => ({
    id: 77,
    ftp,
    indoorFtp: null,
    updated: `${isoDay(addCivilDays(SUNDAY, -daysAgo))}T08:00:00.120+00:00`,
  });
  backend.icuFtp.settings = settings(268, 60);
  await backend.syncFtp();
  await backend.landIcuEstimates(
    Array.from({ length: 14 }, (_, offset) => addCivilDays(SUNDAY, -offset)),
    291,
  );
  backend.icuFtp.settings = settings(282, 20);
  await backend.syncFtp();
}

test.describe("Ask the coach after another button made the Chat draft", () => {
  test("shows the ride question, the caret and the latest message after Plan a 20-minute test made the draft", async ({
    playwright,
  }) => {
    await withPlanAndRide(
      playwright,
      async (asking) => {
        const { box, feed, scenario } = asking;
        const { page } = scenario;
        await scrollUp(asking);
        await openActivityReview(asking);
        await page.locator("[data-ride-ftp]").getByRole("button", { name: "FTP history" }).click();
        await page
          .getByRole("complementary", { name: "FTP" })
          .getByRole("region", { name: "The coach’s FTP proposal" })
          .getByRole("button", { name: "Plan a 20-minute test" })
          .click();
        await expect(box).toHaveValue(TEST_REQUEST);
        await expectAddedTextInView(asking);
        await snap(scenario, "ask-coach-test-request");

        await scrollUp(asking);
        await askAboutRide(asking);
        await expect(box).toHaveValue(/Synthetic road ride/u);
        const [request, question] = (await box.inputValue()).split("\n\n");
        expect(request).toBe(TEST_REQUEST);
        expect(question).toMatch(ABOUT_RIDE);
        await expectAddedTextInView(asking);
        await snap(scenario, "ask-coach-ride-question");
        expect(feed.actions, "asking the coach sent a message").toEqual([]);
      },
      { today: SUNDAY, prepare: proposeFtp },
    );
  });

  test("shows the ride question after the Calendar Ask made a Plan-change draft, and sends it to Chat", async ({
    playwright,
  }) => {
    const earlierDraft = "Should I add an easy spin before the weekend?";
    await withPlanAndRide(playwright, async (asking) => {
      const { box, feed, scenario } = asking;
      await box.fill(earlierDraft);
      await askAboutWorkout(asking);
      await expect(box).toHaveValue(/Please change my ride on/u);
      await expectAddedTextInView(asking);
      await openView(scenario.page, "Calendar");
      await askAboutRide(asking);
      await expect(box).toHaveValue(/Synthetic road ride/u);
      const text = await box.inputValue();
      const [unsent, change, question] = text.split("\n\n");
      expect(unsent).toBe(earlierDraft);
      expect(change).toMatch(ABOUT_CHANGE);
      expect(question, "the ride question did not go after the earlier draft").toMatch(ABOUT_RIDE);
      await expectAddedTextInView(asking);
      await snap(scenario, "ask-coach-calendar-then-ride");

      await asking.send.click();
      await expect(box, "the composer kept the sent ride question").toHaveValue("");
      await expect(asking.athleteMessages.last()).toContainText("Synthetic road ride");
      await expect(asking.waiting, "the sent ride question stayed in Queued messages").toHaveCount(
        0,
      );
      await snap(scenario, "ask-coach-ride-question-sent");
      expect(feed.actions).toEqual([expect.objectContaining({ kind: "send", text })]);
      expect(
        scenario.backend.creationRequests.filter(({ method }) => method === "plan_change.preview"),
        "the ride question went into a Plan-change request",
      ).toEqual([]);
    });
  });
});
