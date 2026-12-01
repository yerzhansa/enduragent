import { expect, test } from "@playwright/test";
import type { PlanMirrorEvent } from "@enduragent/engine";
import { cell, close, isoDay, launch, openCalendar, snap } from "../helpers/calendar-app.js";
import { recordScreencast } from "../helpers/screencast.js";

const MONDAY = 19980105;
const KEPT_NAME = "Endurance ride (outdoor loop)";

function editedSteps(steps: string): string {
  const edited = steps.replace(/^- (\d+m) \d+-\d+%$/mu, "- $1 62-70%");
  if (edited === steps) throw new TypeError("No step with a % range to edit");
  return edited;
}

test.describe("A workout kept from intervals.icu", () => {
  test("no longer lists the Plan's steps after Keep your version of new steps", async ({
    playwright,
  }, testInfo) => {
    let edited: PlanMirrorEvent | undefined;
    const scenario = await launch(playwright, async (backend, calendar) => {
      const seed = await backend.seedActiveTraining();
      if (seed.planId === null) throw new TypeError("Training Plan was not activated");
      backend.icuFtp.settings = {
        id: 77,
        ftp: 250,
        indoorFtp: null,
        updated: "1998-01-02T08:00:00.000+00:00",
      };
      await backend.syncFtp();
      await backend.calendarRun();
      const planId = seed.planId;
      edited = calendar.events
        .filter(
          (event) =>
            event.externalId?.includes(planId) === true &&
            event.dateKey > MONDAY &&
            /^- \d+m \d+-\d+%$/mu.test(event.description ?? ""),
        )
        .sort((left, right) => left.dateKey - right.dateKey)[0];
      if (edited?.description == null)
        throw new TypeError("No workout with steps on intervals.icu");
      calendar.editByAthlete(edited.id, {
        name: KEPT_NAME,
        description: editedSteps(edited.description),
      });
      await backend.calendarRun();
      return isoDay(MONDAY);
    });
    const context = scenario.browser.contexts()[0];
    if (context === undefined) throw new TypeError("No browser context");
    const stopVideo = await recordScreencast(context, scenario.page, { testInfo });
    try {
      if (edited === undefined) throw new TypeError("No edited workout");
      await openCalendar(scenario);
      const day = cell(scenario, edited.dateKey);
      await expect(day.getByRole("button")).toContainText("Changed in intervals.icu");
      await day.getByRole("button").click();
      const change = scenario.page.locator("[data-change-sheet]");
      await expect(change).toHaveAttribute("data-change-sheet", "edited");
      await expect(change.getByRole("table")).toContainText("62-70%");
      await snap(scenario, "kept-edit-change-sheet-light");
      await change.getByRole("button", { name: /^Keep / }).click();
      await expect(change).toBeHidden({ timeout: 15_000 });
      await expect(day.getByRole("button")).toContainText(KEPT_NAME);
      await day.getByRole("button").click();
      const sheet = scenario.page.locator("[data-workout-sheet]");
      await expect(sheet.getByRole("heading", { level: 2 })).toHaveText(KEPT_NAME);
      await expect(sheet.locator("[data-workout-copy]")).toHaveText(
        "On intervals.icu, with your edit",
      );
      await snap(scenario, "kept-edit-card-light");
      await expect(sheet.getByRole("list", { name: "Steps", exact: true })).toHaveCount(0);
      await expect(sheet.locator("[data-workout-ftp]")).toHaveCount(0);
      expect(scenario.calendar.events.find((event) => event.id === edited?.id)).toMatchObject({
        name: KEPT_NAME,
        description: editedSteps(edited.description ?? ""),
      });
    } finally {
      await snap(scenario, "kept-edit-end-light").catch(() => undefined);
      await stopVideo(testInfo.outputPath("video.webm")).catch(() => undefined);
      await close(scenario);
    }
  });
});
