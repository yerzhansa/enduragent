import { expect, test, type Locator } from "@playwright/test";
import type { PlanChangeIntent, PlanCreationDraft } from "@enduragent/coach-contract";
import type { PlanMirrorEvent } from "@enduragent/engine";
import { cell, close, isoDay, openCalendar, snap, type Scenario } from "../helpers/calendar-app.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { launchPlanChangeChat, type PlanChangeChat } from "../helpers/plan-change-chat.js";

const MONDAY = 19980105;
const CHAT_WIDTHS: readonly number[] = [1180, 720];
const SHOT_HEIGHT = 1800;
const TITLE = "Limit weekday duration";

function isoWeekday(dateKey: number): number {
  const day = new Date(`${isoDay(dateKey)}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

function planEvents(events: readonly PlanMirrorEvent[], planId: string): PlanMirrorEvent[] {
  return events
    .filter((event) => event.externalId?.includes(planId) === true && event.dateKey > MONDAY)
    .sort((left, right) => left.dateKey - right.dateKey);
}

function longest(events: readonly PlanMirrorEvent[]): PlanMirrorEvent {
  const event = [...events].sort(
    (left, right) => (right.durationS ?? 0) - (left.durationS ?? 0),
  )[0];
  if (event?.durationS == null) throw new TypeError("No workout with a length on intervals.icu");
  return event;
}

function sameWeekdayMinutes(draft: PlanCreationDraft, dateKey: number): number[] {
  return draft.weeks
    .flatMap((week) => week.workouts)
    .filter(
      (workout) =>
        workout.date !== null &&
        workout.date !== isoDay(dateKey) &&
        isoWeekday(Number(workout.date.replaceAll("-", ""))) === isoWeekday(dateKey),
    )
    .map((workout) => workout.minutes);
}

interface Kept {
  readonly planId: string;
  readonly event: PlanMirrorEvent;
  readonly keptMinutes: number;
  readonly draft: PlanCreationDraft;
}

async function launchWithEdit(
  playwright: Parameters<typeof launchPlanChangeChat>[0],
  minutesFor: ((event: PlanMirrorEvent, draft: PlanCreationDraft) => number) | null,
): Promise<{ scenario: Scenario; chat: PlanChangeChat; kept: Kept }> {
  let kept: Kept | undefined;
  const { scenario, chat } = await launchPlanChangeChat(playwright, async (backend, calendar) => {
    const seed = await backend.seedActiveTraining();
    if (seed.planId === null) throw new TypeError("Training Plan was not activated");
    await backend.calendarIdle();
    const event = longest(planEvents(calendar.events, seed.planId));
    const keptMinutes =
      minutesFor === null ? Math.round((event.durationS ?? 0) / 60) : minutesFor(event, seed.draft);
    if (minutesFor !== null) {
      calendar.editByAthlete(event.id, { durationS: keptMinutes * 60 });
      await backend.calendarRun();
    }
    kept = { planId: seed.planId, event, keptMinutes, draft: seed.draft };
    return isoDay(MONDAY);
  });
  if (kept === undefined) throw new TypeError("No kept edit was prepared");
  return { scenario, chat, kept };
}

async function keepInCalendar(scenario: Scenario, kept: Kept): Promise<void> {
  await openCalendar(scenario);
  await cell(scenario, kept.event.dateKey).getByRole("button").click();
  const sheet = scenario.page.locator("[data-change-sheet]");
  await expect(sheet).toHaveAttribute("data-change-sheet", "edited");
  await sheet.getByRole("button", { name: /^Keep / }).click();
  await expect(sheet).toBeHidden({ timeout: 15_000 });
  await expect(cell(scenario, kept.event.dateKey)).not.toContainText("Changed in intervals.icu");
}

async function askCoach(
  scenario: Scenario,
  chat: PlanChangeChat,
  kept: Kept,
  text: string,
  intent: PlanChangeIntent,
) {
  chat.reads(text, { intent });
  await cell(scenario, kept.event.dateKey).getByRole("button").click();
  await scenario.page
    .getByRole("dialog")
    .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
    .click();
  const { box, send } = newChatPage(scenario.page);
  await expect(box).toHaveValue(
    /^Please change my ride on (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]+:$/u,
  );
  await box.fill(text);
  await send.click();
}

function pendingCard(scenario: Scenario): Locator {
  return scenario.page
    .getByRole("region", { name: TITLE, exact: true })
    .and(scenario.page.locator('[data-coach-card="plan-change"]'));
}

function workoutRows(scenario: Scenario, card: Locator): Locator {
  const total = scenario.page.getByRole("rowheader", { name: /^(?:Plan totals|Week \d+)$/u });
  return card
    .getByRole("table", { name: "Before and after totals", exact: true })
    .getByRole("row")
    .filter({ hasNot: total });
}

function appliedLine(scenario: Scenario): Locator {
  return scenario.page
    .locator('[data-coach-card-line="plan-change"]')
    .filter({ hasText: `Applied · ${TITLE}` });
}

function updatesTo(scenario: Scenario, eventId: number) {
  return scenario.calendar.updates.filter((update) => update.eventId === eventId);
}

async function shoot(scenario: Scenario, card: Locator, colorScheme: "light" | "dark") {
  await scenario.page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
  await expect(scenario.page.locator("html")).toHaveAttribute("data-theme", colorScheme);
  for (const width of CHAT_WIDTHS) {
    await scenario.fixture.setViewport(width, SHOT_HEIGHT);
    await expect.poll(() => scenario.page.evaluate(() => innerWidth)).toBe(width);
    await card.scrollIntoViewIfNeeded();
    expect(
      await scenario.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBe(true);
    await snap(scenario, `marked-card-${width}-${colorScheme}`, card);
    await snap(scenario, `marked-chat-${width}-${colorScheme}`);
  }
}

test.describe("A coach change over a workout kept from intervals.icu", () => {
  test("is marked, and Approve, keep my leaves the athlete's edit on intervals.icu", async ({
    playwright,
  }) => {
    test.setTimeout(150_000);
    const { scenario, chat, kept } = await launchWithEdit(
      playwright,
      (event) => Math.round((event.durationS ?? 0) / 60) - 15,
    );
    try {
      await keepInCalendar(scenario, kept);
      const limit = kept.keptMinutes - 15;
      const others = sameWeekdayMinutes(kept.draft, kept.event.dateKey).filter(
        (minutes) => minutes > limit,
      );
      await askCoach(scenario, chat, kept, `Keep this weekday under ${limit} minutes`, {
        kind: "weekday-duration",
        day: isoWeekday(kept.event.dateKey),
        minutes: limit,
      });
      const card = pendingCard(scenario);
      await expect(card).toBeVisible();
      const rows = workoutRows(scenario, card);
      await expect(rows).toHaveCount(others.length + 1);
      await expect(rows.filter({ hasText: "Replaces your intervals.icu edit" })).toHaveCount(1);
      await expect(card).toContainText(/You shortened \w{3} \d{1,2} to .+ in intervals\.icu on/u);
      await expect(card).toContainText("Approving puts");
      await expect(card.getByRole("button", { name: "Apply to Plan" })).toHaveCount(0);
      const keepMine = card.getByRole("button", { name: /^Approve, keep my \w{3} \d{1,2}$/u });
      await expect(keepMine).toBeEnabled();
      await expect(
        card.getByRole("button", { name: `Approve ${others.length + 1} changes`, exact: true }),
      ).toBeEnabled();
      await expect(card.getByRole("button", { name: "Cancel", exact: true })).toBeEnabled();
      await shoot(scenario, card, "light");
      await shoot(scenario, card, "dark");
      await scenario.fixture.setViewport(1180, 860);
      await keepMine.click();
      await expect(pendingCard(scenario)).toHaveCount(0, { timeout: 15_000 });
      await expect(appliedLine(scenario)).toBeVisible();
      await scenario.backend.calendarRun();
      expect(updatesTo(scenario, kept.event.id)).toEqual([]);
      expect(scenario.calendar.events.find((event) => event.id === kept.event.id)?.durationS).toBe(
        kept.keptMinutes * 60,
      );
      const changed = planEvents(scenario.calendar.events, kept.planId).filter(
        (event) =>
          event.id !== kept.event.id &&
          isoWeekday(event.dateKey) === isoWeekday(kept.event.dateKey) &&
          Math.round((event.durationS ?? 0) / 60) > limit,
      );
      expect(changed).toEqual([]);
      const { changes, decided = [] } = await scenario.backend.library();
      expect(
        [...changes, ...decided]
          .filter((change) => change.title === TITLE)
          .map((change) => change.status),
      ).toEqual(["applied"]);
      await snap(scenario, "after-keep-mine-1180-dark");
    } finally {
      await close(scenario);
    }
  });

  test("updates a card shown before the Keep and marks it Updated", async ({ playwright }) => {
    test.setTimeout(120_000);
    const { scenario, chat, kept } = await launchWithEdit(playwright, null);
    try {
      const limit = kept.keptMinutes - 20;
      await openCalendar(scenario);
      await askCoach(scenario, chat, kept, `Keep this weekday under ${limit} minutes`, {
        kind: "weekday-duration",
        day: isoWeekday(kept.event.dateKey),
        minutes: limit,
      });
      const shown = pendingCard(scenario);
      await expect(shown.getByRole("button", { name: "Apply to Plan", exact: true })).toBeEnabled();
      await expect(shown).not.toContainText("intervals.icu edit");
      scenario.calendar.editByAthlete(kept.event.id, { durationS: (kept.keptMinutes - 10) * 60 });
      await scenario.backend.calendarRun();
      await keepInCalendar(scenario, kept);
      await scenario.page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: "Coach", exact: true })
        .click();
      const card = pendingCard(scenario);
      await expect(card.getByText("Updated: replaces your intervals.icu edit")).toBeVisible();
      await expect(card).toContainText(/You shortened \w{3} \d{1,2} to .+ in intervals\.icu on/u);
      await expect(card.getByRole("button", { name: "Apply to Plan" })).toHaveCount(0);
      await expect(card.getByRole("button", { name: /^Approve \d+ changes?$/u })).toBeEnabled();
      await scenario.fixture.setViewport(1180, SHOT_HEIGHT);
      await card.scrollIntoViewIfNeeded();
      await snap(scenario, "updated-card-1180-light", card);
      expect(updatesTo(scenario, kept.event.id)).toEqual([]);
    } finally {
      await close(scenario);
    }
  });

  test("Approve 1 change sends the coach's version over the kept edit", async ({ playwright }) => {
    test.setTimeout(120_000);
    const { scenario, chat, kept } = await launchWithEdit(playwright, (event, draft) => {
      const original = Math.round((event.durationS ?? 0) / 60);
      return Math.max(original, ...sameWeekdayMinutes(draft, event.dateKey)) + 30;
    });
    try {
      await keepInCalendar(scenario, kept);
      const limit = kept.keptMinutes - 20;
      await askCoach(scenario, chat, kept, `Keep this weekday under ${limit} minutes`, {
        kind: "weekday-duration",
        day: isoWeekday(kept.event.dateKey),
        minutes: limit,
      });
      const card = pendingCard(scenario);
      await expect(card).toBeVisible();
      await expect(card).toContainText(/You lengthened \w{3} \d{1,2} to .+ in intervals\.icu on/u);
      await expect(card.getByRole("button", { name: /^Approve, keep my/u })).toHaveCount(0);
      const before = updatesTo(scenario, kept.event.id).length;
      await card.getByRole("button", { name: "Approve 1 change", exact: true }).click();
      await expect(pendingCard(scenario)).toHaveCount(0, { timeout: 15_000 });
      await scenario.backend.calendarRun();
      expect(updatesTo(scenario, kept.event.id).slice(before)).toEqual([
        expect.objectContaining({ eventId: kept.event.id, durationS: limit * 60 }),
      ]);
      await snap(scenario, "after-approve-1180-light");
    } finally {
      await close(scenario);
    }
  });
});
