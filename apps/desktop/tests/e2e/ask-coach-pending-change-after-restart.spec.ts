import { expect, test } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  close,
  isoDay,
  launch,
  openCalendar,
  openWorkoutCard,
  relaunch,
  rideKey,
  snap,
} from "../helpers/calendar-app.js";
import { recordScreencast } from "../helpers/screencast.js";

const MONDAY = 19980105;
const CHANGE_REQUEST = "Keep Monday rides to 30 minutes";

test("sends the ride question to Chat, not into a Plan change left pending before a restart", async ({
  playwright,
}, testInfo) => {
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
    { keepsDraftText: true },
  );
  let stop: ((path: string) => Promise<void>) | undefined;
  try {
    scenario.backend.checker.understand(CHANGE_REQUEST, {
      kind: "weekday-duration",
      day: 1,
      minutes: 30,
    });
    await openCalendar(scenario);
    await openWorkoutCard(scenario.page, scenario.page.locator("[data-workout-id]").first());
    await scenario.page
      .getByRole("dialog")
      .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
      .click();
    await scenario.page.locator("textarea#message").fill(CHANGE_REQUEST);
    await scenario.page.getByRole("button", { name: "Send message", exact: true }).click();
    await scenario.page
      .getByRole("region", { name: "Did I read this right?", exact: true })
      .getByRole("button", { name: "See changes", exact: true })
      .click();
    await expect
      .poll(async () =>
        (await scenario.backend.library()).changes.some((change) => change.status === "pending"),
      )
      .toBe(true);

    await relaunch(playwright, scenario, isoDay(MONDAY));
    const page = scenario.page;
    const context = scenario.browser.contexts()[0];
    if (context === undefined) throw new TypeError("Playwright did not find the Electron context");
    stop = await recordScreencast(context, page, { testInfo });
    await expect(
      page.locator('[data-conversation-projection^="plan-change"]').getByText("Pending", {
        exact: true,
      }),
    ).toBeVisible();
    const previews = () =>
      scenario.backend.creationRequests.filter(
        (request) => request.method === "plan_change.preview",
      ).length;
    const previewsBefore = previews();

    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Activity review", exact: true })
      .click();
    await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
    await page.getByRole("button", { name: "Ask the coach about this ride", exact: true }).click();
    const composer = page.locator("textarea#message");
    await expect(composer).toHaveValue(
      /^What do you make of my ride “Synthetic road ride” on [^\n]+\?$/u,
    );
    const question = await composer.inputValue();
    const chatBefore = scenario.backend.chatSubmissions;
    await page.getByRole("button", { name: "Send message", exact: true }).click();

    await expect
      .poll(() => scenario.backend.chatSubmissions, {
        message: "the ride question did not reach the coach in Chat",
      })
      .toBeGreaterThan(chatBefore);
    await expect(
      page.locator(".chat-message--athlete").filter({ hasText: question }),
      "the ride question did not reach Chat as the athlete's message",
    ).toBeVisible();
    expect(previews(), "the ride question went into the pending Plan change").toBe(previewsBefore);
    await expect(page.getByText("I could not use that answer")).toHaveCount(0);
    await snap(scenario, "ask-coach-after-restart-sent");
  } finally {
    await stop?.(testInfo.outputPath("video.webm")).catch(() => undefined);
    await close(scenario);
  }
});
