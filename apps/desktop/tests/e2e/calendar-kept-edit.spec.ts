import { expect, test } from "@playwright/test";
import type { PlanMirrorEvent } from "@enduragent/engine";
import { cell, close, isoDay, launch, openCalendar, snap } from "../helpers/calendar-app.js";
import { recordScreencast } from "../helpers/screencast.js";

const MONDAY = 19980105;
const KEPT_NAME = "Endurance ride (outdoor loop)";

function editedSteps(steps: string, range = "62-70%"): string {
  const edited = steps.replace(/^- 40m \d+-\d+%$/mu, `- 40m ${range}`);
  if (edited === steps) throw new TypeError("No 40m main step with a % range to edit");
  return edited;
}

test.describe("A workout kept from intervals.icu", () => {
  test("hides the Plan's steps after Keep your version of new steps, and Put back sends them again", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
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
      if (edited?.description == null) throw new TypeError("No edited workout");
      const planSteps = edited.description;
      const eventId = edited.id;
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
      await expect(sheet.getByRole("list", { name: "Steps", exact: true })).toHaveCount(0);
      await expect(sheet.locator("[data-workout-ftp]")).toHaveCount(0);
      await expect(sheet.locator("[data-workout-load]")).toHaveCount(0);
      await expect(sheet.locator("[data-workout-zone]")).toHaveCount(0);
      await expect(sheet.getByRole("heading", { name: "Why this workout" })).toHaveCount(0);
      await expect(sheet.getByRole("textbox", { name: "Note for the coach" })).toBeEditable();
      await expect(
        sheet.getByRole("button", { name: "Ask the coach to change your Plan", exact: true }),
      ).toBeEnabled();
      await snap(scenario, "kept-edit-card-light");
      expect(scenario.calendar.events.find((event) => event.id === eventId)).toMatchObject({
        name: KEPT_NAME,
        description: editedSteps(planSteps),
      });
      await sheet.getByRole("button", { name: "Close", exact: true }).click();
      await expect(sheet).toBeHidden();

      scenario.calendar.editByAthlete(eventId, { description: editedSteps(planSteps, "65-72%") });
      await scenario.backend.calendarRun();
      await scenario.page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: "Chat", exact: true })
        .click();
      await openCalendar(scenario);
      await expect(day.getByRole("button")).toContainText("Changed in intervals.icu");
      await day.getByRole("button").click();
      await expect(change).toHaveAttribute("data-change-sheet", "edited");
      const stepsRow = change.getByRole("row").filter({
        has: scenario.page.getByRole("rowheader", { name: "Steps", exact: true }),
      });
      await expect(stepsRow.getByRole("cell").first()).toContainText("40m 56-75%");
      await expect(stepsRow.getByRole("cell").last()).toContainText("40m 65-72%");
      await snap(scenario, "kept-edit-second-change-sheet-light");
      const writes = scenario.calendar.updates.filter(
        (update) => update.eventId === eventId,
      ).length;
      const putBack = change.getByRole("button", { name: /^Put (back|the Plan.s version back)/u });
      await expect(putBack).toBeEnabled();
      await putBack.click();
      await expect(change).toBeHidden({ timeout: 15_000 });
      await expect
        .poll(() => scenario.calendar.updates.filter((update) => update.eventId === eventId))
        .toHaveLength(writes + 1);
      expect(
        scenario.calendar.updates.filter((update) => update.eventId === eventId).at(-1),
      ).toMatchObject({ eventId, name: KEPT_NAME, description: planSteps });
      expect(scenario.calendar.events.find((event) => event.id === eventId)?.description).toBe(
        planSteps,
      );

      await expect(day.getByRole("button")).not.toContainText("Changed in intervals.icu");
      await day.getByRole("button").click();
      await expect(sheet.getByRole("heading", { level: 2 })).toHaveText(KEPT_NAME);
      const steps = sheet.getByRole("list", { name: "Steps", exact: true });
      await steps.scrollIntoViewIfNeeded();
      await expect(steps).toBeVisible();
      await expect(steps).toBeInViewport();
      await expect(steps.getByRole("listitem").nth(1)).toContainText("56–75%");
      await expect(sheet.locator("[data-workout-ftp]")).toBeVisible();
      await snap(scenario, "put-back-card-light");
      await sheet.getByRole("button", { name: "Close", exact: true }).click();
      await expect(sheet).toBeHidden();
    } finally {
      await snap(scenario, "kept-edit-end-light").catch(() => undefined);
      await stopVideo(testInfo.outputPath("video.webm")).catch(() => undefined);
      await close(scenario);
    }
  });
});
