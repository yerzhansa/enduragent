import { expect, test } from "@playwright/test";
import {
  ABOUT_CHANGE,
  ABOUT_RIDE,
  askAboutRide,
  askAboutWorkout,
  expectAddedTextInView,
  scrollUp,
  withPlanAndRide,
} from "../helpers/ask-coach.js";

const UNSENT = "Should I add an easy spin before the weekend?";

test("Ask the coach adds its text below unsent text with the cursor after it", async ({
  playwright,
}) => {
  await withPlanAndRide(playwright, async (asking) => {
    const { box, scenario } = asking;
    await box.fill(UNSENT);
    await askAboutRide(asking);
    await expect(box).toBeFocused();
    const [unsent, added] = (await box.inputValue()).split("\n\n");
    expect(unsent).toBe(UNSENT);
    expect(added).toMatch(ABOUT_RIDE);
    await expectAddedTextInView(asking);
    await scenario.page.keyboard.type(" Be honest.");
    await expect(box).toHaveValue(`${UNSENT}\n\n${added} Be honest.`);
  });
});

test("Ask from Calendar names the date", async ({ playwright }) => {
  await withPlanAndRide(playwright, async (asking) => {
    await askAboutWorkout(asking);
    await expect(asking.box).toHaveValue(ABOUT_CHANGE);
    await expectAddedTextInView(asking);
    expect(asking.feed.actions).toEqual([]);
  });
});

test("the added question is in view, and it goes to the Coach", async ({
  playwright,
}, testInfo) => {
  await withPlanAndRide(playwright, async (asking) => {
    const { box, feed, scenario } = asking;
    await box.fill(Array.from({ length: 30 }, (_, line) => `Line ${line + 1}`).join("\n"));
    await scrollUp(asking);
    await askAboutRide(asking);
    await expect(box).toHaveValue(/Synthetic road ride/u);
    await expectAddedTextInView(asking);
    await expect(asking.coachMessages.last()).toBeInViewport();
    await scenario.page.screenshot({ path: testInfo.outputPath("asked.png") });

    const question = await box.inputValue();
    await box.press("Enter");
    await expect(box).toHaveValue("");
    await expect
      .poll(() => feed.actions)
      .toEqual([expect.objectContaining({ kind: "send", text: question })]);
    await expect(asking.athleteMessages.last()).toContainText("Synthetic road ride");
    expect(
      scenario.backend.creationRequests.filter(({ method }) => method === "plan_change.preview"),
    ).toEqual([]);
  });
});
