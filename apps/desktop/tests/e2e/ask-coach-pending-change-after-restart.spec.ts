import { expect, test } from "@playwright/test";
import { ABOUT_RIDE, askAboutRide, withPlanAndRide } from "../helpers/ask-coach.js";
import { showPlan, snap } from "../helpers/calendar-app.js";
import { openView } from "../helpers/coach-setup.js";

test("sends the ride question to Chat, not into a Plan change left pending before a restart", async ({
  playwright,
}) => {
  await withPlanAndRide(
    playwright,
    async (asking) => {
      const { box, feed, scenario } = asking;
      const { page, backend } = scenario;
      await showPlan(backend, feed);
      expect(feed.state().plan?.pending).toHaveLength(1);
      feed.startAgain();
      await page.reload();
      await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
        timeout: 30_000,
      });
      await openView(page, "Coach");
      await expect(asking.athleteMessages).toHaveCount(12);
      const previews = () =>
        backend.creationRequests.filter(({ method }) => method === "plan_change.preview");
      const previewsBefore = previews().length;

      await askAboutRide(asking);
      await expect(box).toHaveValue(ABOUT_RIDE);
      const question = await box.inputValue();
      await asking.send.click();

      await expect
        .poll(() => feed.actions, { message: "the ride question did not reach the coach in Chat" })
        .toEqual([expect.objectContaining({ kind: "send", text: question })]);
      await expect(
        asking.athleteMessages.last(),
        "the ride question did not reach Chat as the athlete's message",
      ).toContainText(question);
      expect(previews(), "the ride question went into the pending Plan change").toHaveLength(
        previewsBefore,
      );
      await snap(scenario, "ask-coach-after-restart-sent");
    },
    {
      async prepare(backend) {
        const { active } = await backend.library();
        if (active === null) throw new TypeError("Training Plan was not activated");
        const preview = await backend.previewChange({
          commandId: "ask-coach-pending-change",
          planId: active.planId,
          expectedVersion: active.version,
          intent: { kind: "weekday-duration", day: 1, minutes: 30 },
        });
        expect(preview.status).toBe("previewed");
      },
    },
  );
});
