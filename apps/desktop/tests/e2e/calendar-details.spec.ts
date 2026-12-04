import { expect, test } from "@playwright/test";
import type { PlanMirrorEvent } from "@enduragent/engine";
import { close, isoDay, launch, openCalendar, snap } from "../helpers/calendar-app.js";

const MONDAY = 19980105;

test.describe("Plan details", () => {
  test("ends the Plan from Plan details and keeps the workout the athlete changed", async ({
    playwright,
  }) => {
    let planId = "";
    let changed: PlanMirrorEvent | undefined;
    const scenario = await launch(playwright, async (backend, calendar) => {
      const seed = await backend.seedActiveTraining();
      if (seed.planId === null) throw new TypeError("Training Plan was not activated");
      planId = seed.planId;
      await backend.calendarIdle();
      changed = calendar.events
        .filter((event) => event.externalId?.includes(planId) === true && event.dateKey > MONDAY)
        .sort((left, right) => left.dateKey - right.dateKey)[0];
      if (changed === undefined) throw new TypeError("No later workout on intervals.icu");
      calendar.editByAthlete(changed.id, { name: "My own long ride" });
      await backend.calendarRun();
      return isoDay(MONDAY);
    });
    try {
      if (changed === undefined) throw new TypeError("No changed workout");
      await openCalendar(scenario);
      const page = scenario.page;
      const details = page.getByRole("button", { name: "Plan details", exact: true });
      await expect(details, "the Calendar offers Plan details").toBeVisible();
      await details.click();
      const sheet = page.locator("[data-plan-details]");
      await expect(sheet.getByRole("heading", { name: "Plan details" })).toBeVisible();
      await expect(sheet).toContainText("Plan saved");
      await snap(scenario, "details-light");
      await sheet.getByRole("button", { name: "End Plan", exact: true }).click();
      const confirm = page.locator("[data-end-confirm]");
      await expect(confirm).toContainText("from tomorrow on.");
      await expect(confirm).toContainText("you changed in intervals.icu stays, as your own");
      await expect(confirm).toContainText("My own long ride");
      await snap(scenario, "end-confirm-light");
      const laterPlanEvents = () =>
        scenario.calendar.events.filter(
          (event) => event.externalId?.includes(planId) === true && event.dateKey > MONDAY,
        );
      const removed = laterPlanEvents().length - 1;
      expect(removed).toBeGreaterThan(1);
      await confirm.getByRole("button", { name: "End Plan", exact: true }).click();
      await expect(sheet).toBeHidden({ timeout: 15_000 });
      await expect.poll(() => laterPlanEvents().map((event) => event.id)).toEqual([changed.id]);
      await snap(scenario, "ended-light");
      const ended = page.getByRole("heading", { name: "Plan ended", exact: true });
      await expect(ended, "the Calendar says the Plan ended").toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole("heading", { name: "No Plan yet" })).toHaveCount(0);
      const summary = page.getByText(
        `${removed} workouts removed from intervals.icu; 1 kept as your own.`,
        { exact: true },
      );
      await expect(summary, "the Calendar says what End Plan removed and kept").toBeVisible({
        timeout: 15_000,
      });
      const kept = page.locator(`[data-date-key="${changed.dateKey}"] [data-kept-workout-id]`);
      await expect(kept, "the kept workout is on its day").toHaveCount(1);
      await expect(kept).toBeVisible();
      await expect(kept).toContainText("My own long ride");
      await expect(kept).toContainText("Kept as your own");
      const row = kept.locator("xpath=ancestor::*[@role='row'][1]");
      await expect(row.getByRole("rowheader")).not.toContainText("Nothing planned");
      await expect(row.getByRole("rowheader")).toContainText("planned");
      await snap(scenario, "ended-summary-light");
      await page
        .getByRole("button", { name: "Start a Plan in Chat", exact: true })
        .click({ trial: true });
    } finally {
      await close(scenario);
    }
  });

  test("offers to change the Plan from a workout card and drafts a change to that weekday", async ({
    playwright,
  }) => {
    let planId = "";
    let later: PlanMirrorEvent | undefined;
    const scenario = await launch(playwright, async (backend, calendar) => {
      const seed = await backend.seedActiveTraining();
      if (seed.planId === null) throw new TypeError("Training Plan was not activated");
      planId = seed.planId;
      await backend.calendarIdle();
      later = calendar.events
        .filter((event) => event.externalId?.includes(planId) === true && event.dateKey > MONDAY)
        .sort((left, right) => left.dateKey - right.dateKey)[0];
      return isoDay(MONDAY);
    });
    try {
      if (later === undefined) throw new TypeError("No later workout on intervals.icu");
      await openCalendar(scenario);
      const page = scenario.page;
      const tile = page.locator(`[data-date-key="${later.dateKey}"] [data-workout-id]`).first();
      await expect(tile).toBeVisible();
      await tile.click();
      const card = page.getByRole("dialog");
      await expect(card).toBeVisible();
      await snap(scenario, "workout-card-light", card);
      await expect(
        card.getByRole("button", { name: "Ask the coach to change it", exact: true }),
      ).toHaveCount(0);
      const ask = card.getByRole("button", {
        name: "Ask the coach to change your Plan",
        exact: true,
      });
      await expect(ask).toBeVisible();
      await expect(ask).toBeEnabled();
      await ask.click();
      const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(
        new Date(`${isoDay(later.dateKey)}T12:00:00Z`),
      );
      await expect(page.locator("#message")).toHaveValue(`Please change my ${weekday} rides:`);
      expect(scenario.backend.chatSubmissions, "asking the coach sent a message").toBe(0);
    } finally {
      await close(scenario);
    }
  });
});
