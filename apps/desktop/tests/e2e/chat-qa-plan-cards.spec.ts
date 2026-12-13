import { expect, test, type Locator, type TestInfo } from "@playwright/test";
import {
  close,
  isoDay,
  launch,
  openCalendar,
  openWorkoutCard,
  type Scenario,
} from "../helpers/calendar-app.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";
import { launchPlanChangeChat, type PlanChangeChat } from "../helpers/plan-change-chat.js";
import { draftCard, pickFocus, skipLimits, stepCard } from "../helpers/plan-creation-flow.js";
import { recordScreencast } from "../helpers/screencast.js";

const MONDAY = 19980105;
const TITLE = "Limit weekday duration";
const ANSWER = "wednesdays at most 30 minutes";

type NewChatScenario = Scenario & { readonly chat: PlanChangeChat; finish(): Promise<void> };

async function launchActiveNewChat(
  playwright: Parameters<typeof launch>[0],
  testInfo: TestInfo,
): Promise<NewChatScenario> {
  const { scenario, chat } = await launchPlanChangeChat(playwright, async (backend) => {
    await backend.seedActiveTraining();
    await backend.calendarIdle();
    return isoDay(MONDAY);
  });
  const stopVideo = await recordScreencast(scenario.page.context(), scenario.page, {
    testInfo: { retry: testInfo.retry },
  });
  return Object.assign(scenario, {
    chat,
    async finish() {
      try {
        await stopVideo(testInfo.outputPath("video.webm")).catch(() => undefined);
      } finally {
        await close(scenario);
      }
    },
  });
}

function pendingCard(scenario: Scenario): Locator {
  return scenario.page
    .getByRole("region", { name: TITLE, exact: true })
    .and(scenario.page.locator('[data-coach-card="plan-change"]'));
}

async function sendChangeInNewChat(scenario: NewChatScenario, text: string): Promise<Locator> {
  const { box, send } = newChatPage(scenario.page);
  await openCalendar(scenario);
  await openWorkoutCard(scenario.page, scenario.page.locator("[data-workout-id]").first());
  await scenario.page
    .getByRole("dialog")
    .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
    .click();
  await expect(box).toHaveValue(/^Please change my ride on \w+, \d{1,2} \w+:$/u);
  await box.fill(text);
  await send.click();
  const pending = pendingCard(scenario);
  await expect(pending).toBeVisible();
  return pending;
}

test.describe("Chat QA plan cards", () => {
  test("#22 the diff in the new Chat folds unchanged weeks into one line", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchActiveNewChat(playwright, testInfo);
    try {
      const capped = "wednesdays at most 75 minutes";
      scenario.chat.reads(capped, { intent: { kind: "weekday-duration", day: 3, minutes: 75 } });
      const pending = await sendChangeInNewChat(scenario, capped);
      await expect(pending).toContainText(
        "Your training stays the same until you apply these changes.",
      );
      const preview = (await scenario.backend.library()).changes.find(
        (change) => change.status === "pending",
      );
      if (preview === undefined) throw new TypeError("The pending preview is unavailable");
      const unchanged = preview.totals.before.weeks
        .filter(
          (week) =>
            preview.totals.after.weeks.find((after) => after.number === week.number)?.minutes ===
            week.minutes,
        )
        .map((week) => week.number);
      expect(unchanged, "only Week 4's Wednesday is already under 75 minutes").toEqual([4]);
      const totals = pending.getByRole("table", { name: "Before and after totals", exact: true });
      for (const number of unchanged)
        await expect(
          totals.getByRole("rowheader", { name: `Week ${number}`, exact: true }),
          `Week ${number} does not change, so it leaves the diff`,
        ).toHaveCount(0);
      await expect(totals.getByText(/^(\d+) min → \1 min$/u)).toHaveCount(0);
      const unchangedLine = pending.getByText("Week 4 stays the same.", { exact: true });
      await unchangedLine.scrollIntoViewIfNeeded();
      await expect(unchangedLine).toBeInViewport();
    } finally {
      await scenario.finish();
    }
  });

  test("#26 Evidence in the new Chat closes on Apply", async ({ playwright }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchActiveNewChat(playwright, testInfo);
    try {
      scenario.chat.reads(ANSWER, { intent: { kind: "weekday-duration", day: 3, minutes: 30 } });
      const pending = await sendChangeInNewChat(scenario, ANSWER);
      await pending.getByRole("button", { name: "View evidence", exact: true }).click();
      const evidence = scenario.page.getByRole("table", { name: "Source details", exact: true });
      await expect(evidence).toBeVisible();
      await pending.getByRole("button", { name: "Apply to Plan", exact: true }).click();
      const applied = scenario.page
        .locator('[data-coach-card-line="plan-change"]')
        .filter({ hasText: `Applied · ${TITLE}` });
      await expect(applied).toBeVisible({ timeout: 15_000 });
      await expect(
        evidence,
        "the Evidence panel opened on the preview closes once it is applied",
      ).toHaveCount(0);
    } finally {
      await scenario.finish();
    }
  });

  test("#14 #15 Plan creation without intervals.icu says nothing is connected", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, undefined, undefined, {
      calendarConnected: false,
    });
    try {
      const { page } = scenario;
      await startCreationFromCalendar(page);
      await pickFocus(page, "General fitness");
      const week = stepCard(page, "week");
      await expect(
        week,
        "a not-connected athlete is not told intervals.icu has no rides",
      ).toContainText("Pick a starting week; no training data is connected yet.");
      await expect(week).not.toContainText("intervals.icu has no rides");
      await week
        .getByRole("radiogroup", { name: "Starting week" })
        .getByRole("radio")
        .first()
        .click();
      await week.getByRole("radio", { name: "Most weeks", exact: true }).click();
      await week.getByRole("button", { name: "Continue", exact: true }).click();
      await skipLimits(page);
      const footer = draftCard(page).locator('[data-parity="draft.footer"]');
      await expect(
        footer,
        "the Draft footer makes the same promise as the Activate dialog",
      ).toContainText("Calendar updates wait until intervals.icu is connected.");
      await expect(footer).not.toContainText("go to intervals.icu after you approve them");
    } finally {
      await scenario.finish();
    }
  });
});
