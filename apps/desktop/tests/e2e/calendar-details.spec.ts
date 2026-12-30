import { expect, test } from "@playwright/test";
import type { PlanMirrorEvent } from "@enduragent/engine";
import { close, isoDay, launch, openCalendar, snap } from "../helpers/calendar-app.js";
import { recordScreencast } from "../helpers/screencast.js";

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
      const day = new Date(`${isoDay(later.dateKey)}T12:00:00Z`);
      const [weekday, month] = (["weekday", "month"] as const).map((part) =>
        day.toLocaleDateString("en-US", { [part]: "long", timeZone: "UTC" }),
      );
      await expect(page.locator("#message")).toHaveValue(
        `Please change my ride on ${weekday}, ${day.getUTCDate()} ${month}:`,
      );
      expect(scenario.backend.chatSubmissions, "asking the coach sent a message").toBe(0);
    } finally {
      await close(scenario);
    }
  });

  test("says Replace Plan and End Plan in one line each and keeps the detail behind ⓘ", async ({
    playwright,
  }, testInfo) => {
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTraining();
      if (seed.planId === null) throw new TypeError("Training Plan was not activated");
      await backend.calendarIdle();
      return isoDay(MONDAY);
    });
    const page = scenario.page;
    const stopScreencast = await recordScreencast(page.context(), page, { testInfo });
    try {
      await openCalendar(scenario);
      await page.getByRole("button", { name: "Plan details", exact: true }).click();
      const sheet = page.locator("[data-plan-details]");
      await expect(sheet.getByRole("heading", { name: "Plan details" })).toBeVisible();
      await expect(sheet).toContainText(
        "Build a new Plan with the coach, then approve its calendar changes.",
      );
      await expect(sheet).toContainText(
        "Stops the Plan today; you see which workouts come off before anything changes.",
      );
      await expect(sheet, "no engineering words in Plan details").not.toContainText("Change Set");
      await expect(sheet).not.toContainText("first two weeks go out");
      await snap(scenario, "details-info-closed");

      const replaceTip = page.getByRole("dialog", { name: "How replacing a Plan works" });
      const endTip = page.getByRole("dialog", { name: "What ending a Plan keeps" });
      const replace = sheet.getByRole("button", { name: "How replacing a Plan works" });
      await replace.hover();
      await expect(replaceTip, "hovering ⓘ shows how replacing works").toContainText(
        "the old Plan’s workouts from tomorrow on come off first",
      );
      await snap(scenario, "details-info-replace");

      const end = sheet.getByRole("button", { name: "What ending a Plan keeps" });
      await end.click();
      await page.mouse.move(0, 0);
      await expect(endTip, "clicking ⓘ keeps what ending keeps on screen").toContainText(
        "Today’s workout and past ones stay.",
      );
      await snap(scenario, "details-info-end");
      await page.keyboard.press("Escape");
      await expect(endTip).toBeHidden();
      await expect(end).toBeFocused();
      await expect(sheet, "Escape closes only the ⓘ").toBeVisible();

      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(replace).toBeFocused();
      await expect(replaceTip, "keyboard focus on ⓘ shows the detail").toContainText(
        "Then the new Plan’s first two weeks go on.",
      );
      await snap(scenario, "details-info-focus");
    } finally {
      await stopScreencast(testInfo.outputPath("plan-details-info.webm"));
      await close(scenario);
    }
  });

  test("keeps the test's mouse on ⓘ while a window next to it opens and closes", async ({
    playwright,
  }) => {
    test.skip(
      process.platform !== "linux",
      "Only on Linux do shown test windows share one real mouse pointer.",
    );
    const scenario = await launch(
      playwright,
      async (backend) => {
        const seed = await backend.seedActiveTraining();
        if (seed.planId === null) throw new TypeError("Training Plan was not activated");
        await backend.calendarIdle();
        return isoDay(MONDAY);
      },
      "light",
      { inspectMain: true },
    );
    try {
      const { fixture, page } = scenario;
      await openCalendar(scenario);
      await page.getByRole("button", { name: "Plan details", exact: true }).click();
      const replace = page
        .locator("[data-plan-details]")
        .getByRole("button", { name: "How replacing a Plan works" });
      await replace.hover();
      await fixture.evaluateMain(`
        const { createRequire } = process.getBuiltinModule("module");
        const { BrowserWindow } = createRequire(process.cwd() + "/package.json")("electron");
        const neighbour = new BrowserWindow({ width: 1180, height: 820, show: false });
        neighbour.showInactive();
        await new Promise((shown) => setTimeout(shown, 100));
        neighbour.destroy();
      `);
      await expect(
        page.getByRole("dialog", { name: "How replacing a Plan works" }),
        "the info text opens although another window came and went",
      ).toBeVisible();
      expect(
        await replace.evaluate((button) => button.matches(":hover")),
        "the button still has the test's mouse",
      ).toBe(true);
    } finally {
      await close(scenario);
    }
  });
});
