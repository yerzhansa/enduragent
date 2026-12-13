import { expect, test, type PlaywrightWorkerArgs } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  close,
  isoDay,
  launch,
  openCalendar,
  openWorkoutCard,
  rideKey,
  type Scenario,
} from "../helpers/calendar-app.js";
import { createNewChatFeed, turnItem, type NewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage, type NewChatPage } from "../helpers/new-chat-page.js";

const MONDAY = 19980105;
const UNSENT = "Should I add an easy spin before the weekend?";
const ABOUT_RIDE = /^What do you make of my ride “Synthetic road ride” on [^\n]+\?$/u;
const ABOUT_CHANGE =
  /^Please change my ride on (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]+:$/u;
const LONG = "Hold the endurance pace, keep cadence smooth and fuel every forty minutes. ".repeat(
  4,
);

interface Asking extends NewChatPage {
  readonly scenario: Scenario;
  readonly feed: NewChatFeed;
}

async function withPlanAndRide(
  playwright: PlaywrightWorkerArgs["playwright"],
  run: (asking: Asking) => Promise<void>,
): Promise<void> {
  const items = Array.from({ length: 12 }, (_, index) =>
    turnItem(index + 1, `Question ${index + 1}`, LONG),
  );
  const feed = createNewChatFeed({ items });
  const scenario = await launch(
    playwright,
    async (backend) => {
      const seed = await backend.seedActiveTraining();
      if (seed.planId === null) throw new TypeError("Training Plan was not activated");
      await backend.calendarIdle();
      await backend.recordSuccessfulSync(Date.parse(`${isoDay(MONDAY)}T06:00:00Z`));
      await backend.seedCalendarRide({
        key: rideKey(1),
        dateKey: addCivilDays(MONDAY, -1),
        name: "Synthetic road ride",
        movingS: 3_600,
        distanceM: 28_000,
      });
      return isoDay(MONDAY);
    },
    "light",
    { keepsDraftText: true, newChat: feed },
  );
  try {
    await run({ ...newChatPage(scenario.page), scenario, feed });
  } finally {
    await close(scenario);
  }
}

async function askAboutRide({ scenario: { page } }: Asking): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
  await page.getByRole("button", { name: "Ask the coach about this ride", exact: true }).click();
}

async function askAboutWorkout({ scenario }: Asking): Promise<void> {
  await openCalendar(scenario);
  await openWorkoutCard(scenario.page, scenario.page.locator("[data-workout-id]").first());
  await scenario.page
    .getByRole("dialog")
    .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
    .click();
}

const cursor = ({ box }: NewChatPage): Promise<readonly unknown[]> =>
  box.evaluate((input: HTMLTextAreaElement) => [
    input.selectionStart === input.value.length,
    input.selectionEnd === input.value.length,
  ]);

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
    expect(await cursor(asking)).toEqual([true, true]);
    await scenario.page.keyboard.type(" Be honest.");
    await expect(box).toHaveValue(`${UNSENT}\n\n${added} Be honest.`);
  });
});

test("Ask from Calendar names the date", async ({ playwright }) => {
  await withPlanAndRide(playwright, async (asking) => {
    await askAboutWorkout(asking);
    await expect(asking.box).toHaveValue(ABOUT_CHANGE);
    await expect(asking.box).toBeFocused();
    expect(await cursor(asking)).toEqual([true, true]);
    expect(asking.feed.actions).toEqual([]);
  });
});

test("the added question is in view, and it goes to the Coach", async ({
  playwright,
}, testInfo) => {
  await withPlanAndRide(playwright, async (asking) => {
    const { box, log, feed, scenario } = asking;
    await box.fill(Array.from({ length: 30 }, (_, line) => `Line ${line + 1}`).join("\n"));
    await log.hover();
    await scenario.page.mouse.wheel(0, -2_000);
    await expect(asking.jumpToLatest).toBeVisible();

    await askAboutRide(asking);
    await expect(box).toBeFocused();
    await expect(box).toHaveValue(/Synthetic road ride/u);
    const hidden = await box.evaluate(
      (input) => input.scrollHeight - input.scrollTop - input.clientHeight,
    );
    expect(hidden).toBeLessThanOrEqual(1);
    await expect(asking.jumpToLatest).toHaveCount(0);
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
