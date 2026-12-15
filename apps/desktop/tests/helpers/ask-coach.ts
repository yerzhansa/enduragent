import { expect } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  close,
  isoDay,
  launch,
  openCalendar,
  openWorkoutCard,
  rideKey,
  type Playwright,
  type Scenario,
} from "./calendar-app.js";
import { createNewChatFeed, turnItem, type NewChatFeed } from "./new-chat-feed.js";
import { newChatPage, type NewChatPage } from "./new-chat-page.js";
import type { PlanCreationBackend } from "./plan-creation-backend.js";

export const ABOUT_RIDE = /^What do you make of my ride “Synthetic road ride” on [^\n]+\?$/u;
export const ABOUT_CHANGE =
  /^Please change my ride on (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]+:$/u;
const MONDAY = 19980105;
const LONG = "Hold the endurance pace, keep cadence smooth and fuel every forty minutes. ".repeat(
  4,
);

export interface Asking extends NewChatPage {
  readonly scenario: Scenario;
  readonly feed: NewChatFeed;
}

export async function withPlanAndRide(
  playwright: Playwright,
  run: (asking: Asking) => Promise<void>,
  options: {
    readonly today?: number;
    readonly prepare?: (backend: PlanCreationBackend) => Promise<void>;
  } = {},
): Promise<void> {
  const { today = MONDAY, prepare } = options;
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
      backend.setCivilDate(isoDay(today));
      await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
      await backend.seedCalendarRide({
        key: rideKey(1),
        dateKey: addCivilDays(today, -1),
        name: "Synthetic road ride",
        movingS: 3_600,
        distanceM: 28_000,
      });
      await prepare?.(backend);
      return isoDay(today);
    },
    "light",
    { keepsDraftText: true, chatFeed: feed },
  );
  try {
    await run({ ...newChatPage(scenario.page), scenario, feed });
  } finally {
    await close(scenario);
  }
}

export async function openActivityReview({ scenario: { page } }: Asking): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

export async function askAboutRide(asking: Asking): Promise<void> {
  await openActivityReview(asking);
  await asking.scenario.page
    .getByRole("button", { name: "Ask the coach about this ride", exact: true })
    .click();
}

export async function askAboutWorkout({ scenario }: Asking): Promise<void> {
  await openCalendar(scenario);
  await openWorkoutCard(scenario.page, scenario.page.locator("[data-workout-id]").first());
  await scenario.page
    .getByRole("dialog")
    .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
    .click();
}

export async function scrollUp({ log, jumpToLatest, scenario }: Asking): Promise<void> {
  await log.hover();
  await scenario.page.mouse.wheel(0, -2_000);
  await expect(jumpToLatest).toBeVisible();
}

export async function expectAddedTextInView({ box, jumpToLatest, log }: Asking): Promise<void> {
  await expect(box).toBeFocused();
  await expect
    .poll(
      () =>
        box.evaluate((input: HTMLTextAreaElement) => ({
          cursorAtEnd:
            input.selectionStart === input.value.length &&
            input.selectionEnd === input.value.length,
          lastLineShows: input.scrollHeight - input.scrollTop - input.clientHeight <= 1,
        })),
      { message: "the added text is not in view with the cursor after it" },
    )
    .toEqual({ cursorAtEnd: true, lastLineShows: true });
  await expect(jumpToLatest, "the conversation does not show its latest message").toHaveCount(0);
  await expect
    .poll(() => log.evaluate((view) => view.scrollHeight - view.scrollTop - view.clientHeight))
    .toBeLessThanOrEqual(1);
}
