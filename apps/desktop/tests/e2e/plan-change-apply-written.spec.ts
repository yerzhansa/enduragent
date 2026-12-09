import { expect, test, type Locator } from "@playwright/test";
import type { PlanMirrorEvent } from "@enduragent/engine";
import {
  cell,
  close,
  isoDay,
  launch,
  openCalendar,
  snap,
  type Scenario,
} from "../helpers/calendar-app.js";

const MONDAY = 19980105;
const TITLE = "Limit weekday duration";
const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

function isoWeekday(dateKey: number): number {
  const day = new Date(`${isoDay(dateKey)}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

function longestSent(events: readonly PlanMirrorEvent[], planId: string): PlanMirrorEvent {
  const event = events
    .filter((entry) => entry.externalId?.includes(planId) === true && entry.dateKey > MONDAY)
    .sort((left, right) => (right.durationS ?? 0) - (left.durationS ?? 0))[0];
  if (event?.durationS == null) throw new TypeError("No workout with a length on intervals.icu");
  return event;
}

async function launchSent(playwright: Parameters<typeof launch>[0]) {
  let sent: { readonly planId: string; readonly event: PlanMirrorEvent } | undefined;
  const scenario = await launch(playwright, async (backend, calendar) => {
    const seed = await backend.seedActiveTraining();
    if (seed.planId === null) throw new TypeError("Training Plan was not activated");
    await backend.calendarIdle();
    sent = { planId: seed.planId, event: longestSent(calendar.events, seed.planId) };
    return isoDay(MONDAY);
  });
  if (sent === undefined) throw new TypeError("No workout was sent to intervals.icu");
  return { scenario, event: sent.event };
}

async function previewLimit(scenario: Scenario, event: PlanMirrorEvent): Promise<number> {
  const limit = Math.round((event.durationS ?? 0) / 60) - 20;
  const text = `Keep this weekday under ${limit} minutes`;
  scenario.backend.checker.understand(text, {
    kind: "weekday-duration",
    day: isoWeekday(event.dateKey),
    minutes: limit,
  });
  await openCalendar(scenario);
  await cell(scenario, event.dateKey).getByRole("button").click();
  await scenario.page
    .getByRole("dialog")
    .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
    .click();
  const composer = scenario.page.locator("#message");
  const day = new Date(`${isoDay(event.dateKey)}T12:00:00Z`);
  const month = day.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  await expect(composer).toHaveValue(
    `Please change my ride on ${WEEKDAYS[isoWeekday(event.dateKey) - 1]}, ${day.getUTCDate()} ${month}:`,
  );
  await composer.fill(text);
  await scenario.page.getByRole("button", { name: "Send message", exact: true }).click();
  await scenario.page
    .getByRole("region", { name: "Did I read this right?", exact: true })
    .getByRole("button", { name: "See changes", exact: true })
    .click();
  return limit;
}

function changeCard(scenario: Scenario, status: "Pending" | "Applied"): Locator {
  return scenario.page
    .locator('[data-conversation-projection^="plan-change"]')
    .getByRole("region", { name: TITLE, exact: true })
    .filter({ has: scenario.page.getByText(status, { exact: true }) });
}

async function applyAndRead(scenario: Scenario): Promise<Locator> {
  const apply = changeCard(scenario, "Pending").getByRole("button", {
    name: "Apply to Plan",
    exact: true,
  });
  await expect(apply).toBeVisible();
  await expect(apply).toBeEnabled();
  await apply.click();
  const notice = scenario.page.locator("#plan-changes-notice");
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(changeCard(scenario, "Applied")).toBeVisible();
  return notice;
}

function updatesTo(scenario: Scenario, eventId: number) {
  return scenario.calendar.updates.filter((update) => update.eventId === eventId);
}

async function shoot(scenario: Scenario, name: string, notice: Locator) {
  for (const colorScheme of ["light", "dark"] as const) {
    await scenario.page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await expect(scenario.page.locator("html")).toHaveAttribute("data-theme", colorScheme);
    for (const width of [1180, 720]) {
      await scenario.fixture.setViewport(width, 860);
      await expect.poll(() => scenario.page.evaluate(() => innerWidth)).toBe(width);
      await notice.scrollIntoViewIfNeeded();
      expect(
        await scenario.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      ).toBe(true);
      await snap(scenario, `${name}-${width}-${colorScheme}`);
      await snap(scenario, `${name}-notice-${width}-${colorScheme}`, notice);
    }
  }
}

test.describe("Apply to Plan says what intervals.icu has", () => {
  test("writes a confirmed preview to intervals.icu at once and says so", async ({
    playwright,
  }) => {
    test.setTimeout(150_000);
    const { scenario, event } = await launchSent(playwright);
    try {
      const limit = await previewLimit(scenario, event);
      expect(updatesTo(scenario, event.id)).toEqual([]);
      const notice = await applyAndRead(scenario);
      await expect(notice).toHaveText(
        "Change applied. intervals.icu has it for the weeks already sent; later weeks get it when they go out.",
      );
      expect(updatesTo(scenario, event.id)).toEqual([
        expect.objectContaining({ eventId: event.id, durationS: limit * 60 }),
      ]);
      expect(scenario.backend.changeApplyResponses.at(-1)?.result).toMatchObject({
        status: "applied",
        intervals: "written-later-weeks",
      });
      await shoot(scenario, "applied-written", notice);
    } finally {
      await close(scenario);
    }
  });

  test("says the change is not on intervals.icu yet when the write fails", async ({
    playwright,
  }) => {
    test.setTimeout(150_000);
    const { scenario, event } = await launchSent(playwright);
    try {
      await previewLimit(scenario, event);
      scenario.calendar.failNextUpdate = true;
      const notice = await applyAndRead(scenario);
      await expect(notice).toHaveText(
        "Change applied to your Plan. It is not on intervals.icu yet.",
      );
      expect(scenario.backend.changeApplyResponses.at(-1)?.result).toMatchObject({
        status: "applied",
        intervals: "waiting",
      });
      await shoot(scenario, "applied-waiting", notice);
    } finally {
      await close(scenario);
    }
  });
});
