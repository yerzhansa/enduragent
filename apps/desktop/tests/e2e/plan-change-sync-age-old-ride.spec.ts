import { expect, test } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import {
  cell,
  close,
  isoDay,
  openCalendar,
  rideKey,
  snap,
  type Playwright,
  type Scenario,
} from "../helpers/calendar-app.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { launchPlanChangeChat, type PlanChangeChat } from "../helpers/plan-change-chat.js";

const pausedNotice = "Not applied: your synced training is more than 24 hours old.";
const HOUR_MS = 60 * 60 * 1_000;

interface QuietDays {
  readonly today: number;
  readonly skipped: { readonly id: string; readonly dateKey: number };
  readonly next: { readonly id: string; readonly dateKey: number };
  readonly syncedAtMs: number;
}

async function quietDays(backend: PlanCreationBackend): Promise<QuietDays> {
  const seed = await backend.seedActiveTraining();
  if (seed.planId === null) throw new TypeError("Training Plan was not activated");
  await backend.calendarIdle();
  const workouts = (await backend.physicalWorkouts(seed.planId))
    .flatMap((workout) =>
      workout.dateKey === null ? [] : [{ ...workout, dateKey: workout.dateKey }],
    )
    .sort((left, right) => left.dateKey - right.dateKey);
  const first = workouts[0];
  if (first === undefined) throw new TypeError("Training Plan has no workouts");
  const skipped = workouts.find(
    (workout) =>
      workout.dateKey >= addCivilDays(first.dateKey, 5) &&
      workouts.some((later) => later.dateKey > addCivilDays(workout.dateKey, 1)),
  );
  if (skipped === undefined) throw new TypeError("Training Plan has no workout to skip");
  const today = addCivilDays(skipped.dateKey, 1);
  const next = workouts.find((workout) => workout.dateKey > today);
  if (next === undefined) throw new TypeError("Training Plan has no workout after today");
  backend.setCivilDate(isoDay(today));
  await backend.seedCalendarRide({
    key: rideKey(1),
    dateKey: addCivilDays(today, -4),
    name: "Last ride",
    movingS: 3_600,
    distanceM: 30_000,
    averageWatts: 170,
  });
  const syncedAtMs = Date.parse(`${isoDay(today)}T06:00:00Z`);
  await backend.recordSuccessfulSync(syncedAtMs);
  backend.setSyncClock(syncedAtMs + 5 * 60 * 1_000);
  await backend.calendarRun();
  return {
    today,
    skipped: { id: skipped.id, dateKey: skipped.dateKey },
    next: { id: next.id, dateKey: next.dateKey },
    syncedAtMs,
  };
}

async function launchQuietDays(playwright: Playwright): Promise<{
  readonly scenario: Scenario;
  readonly chat: PlanChangeChat;
  readonly days: QuietDays;
}> {
  let days: QuietDays | undefined;
  const { scenario, chat } = await launchPlanChangeChat(
    playwright,
    async (backend) => {
      days = await quietDays(backend);
      return isoDay(days.today);
    },
    { keepsDraftText: true },
  );
  if (days === undefined) throw new TypeError("Quiet days seed did not run");
  return { scenario, chat, days };
}

test.describe("Sync age counts from the last sync, not the newest ride", () => {
  test("marks yesterday's skipped workout Missed after this morning's sync", async ({
    playwright,
  }) => {
    const { scenario, days } = await launchQuietDays(playwright);
    try {
      await openCalendar(scenario);
      const skipped = cell(scenario, days.skipped.dateKey).locator(
        `[data-workout-id="${days.skipped.id}"]`,
      );
      await expect(skipped).toBeVisible();
      await snap(scenario, "calendar-yesterday-skipped");
      await expect(skipped).not.toContainText("Not synced yet");
      await expect(skipped).toContainText("Missed");
    } finally {
      await close(scenario);
    }
  });

  test("lets the athlete ask the coach for a change right after a sync", async ({ playwright }) => {
    const { scenario, chat, days } = await launchQuietDays(playwright);
    try {
      const page = scenario.page;
      await openCalendar(scenario);
      const workout = page.locator(`[data-workout-id="${days.next.id}"]`);
      await workout.click();
      const card = page.getByRole("dialog");
      await expect(card).toBeVisible();
      await card
        .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
        .click();
      const { box: composer, send } = newChatPage(page);
      await expect(composer).toHaveValue(
        /^Please change my ride on (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]+:$/u,
      );
      await snap(scenario, "chat-ask-coach");
      await expect(page.getByText(pausedNotice)).toHaveCount(0);
      expect((await scenario.backend.library()).changesPaused).toBeNull();

      const request = "Keep my longest ride to 2 hours";
      chat.reads(request, { intent: { kind: "longest-workout", minutes: 120 } });
      await composer.fill(request);
      await send.click();
      const change = page.locator('[data-coach-card="plan-change"]');
      await expect(change).toBeVisible();
      await expect(change.getByText(pausedNotice)).toHaveCount(0);
      await snap(scenario, "chat-change-understood");

      scenario.backend.setSyncClock(days.syncedAtMs + 25 * HOUR_MS);
      await chat.showPlan();
      await page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: "Calendar", exact: true })
        .click();
      await page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: "Coach", exact: true })
        .click();
      await expect(change.getByText(pausedNotice, { exact: true })).toBeVisible();
      await expect(newChatPage(page).notice).toHaveCount(0);
      expect((await scenario.backend.library()).changesPaused).toEqual({
        reason: "sync-stale",
        lastSuccessfulSyncAtMs: days.syncedAtMs,
      });
      await snap(scenario, "chat-paused-a-day-after-sync");
    } finally {
      await close(scenario);
    }
  });
});
