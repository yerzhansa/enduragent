import { expect, test, type Page } from "@playwright/test";
import { draftCard, stepCard } from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";

const GROUP_RIDE = "Group ride every Saturday, 2 hours";
const PICK_LINE = "You pick your rides day by day in Chat.";

function day(page: Page, dateKey: number) {
  return page.locator(`[data-date-key="${dateKey}"]`);
}

test.describe("A Plan whose ride days change", () => {
  test("after activation with changing ride days, the Calendar does not call the open days rest days", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(
      playwright,
      testInfo,
      async (backend) => {
        await backend.syncFtp();
        await backend.landIcuEstimates([19980104], 276);
        backend.setSyncedEventCandidate({
          id: 41,
          name: "Valley Gran Fondo",
          start_date_local: "1998-01-18T08:00:00",
          category: "RACE_A",
        });
      },
      undefined,
      { waitForApprove: true },
    );
    try {
      const { page, backend } = scenario;
      await startCreationFromCalendar(page);
      await backend.seedUsualWeekHistory();
      await stepCard(page, "goal")
        .getByRole("radiogroup", { name: "Races" })
        .getByRole("radio", { name: /Valley Gran Fondo/u })
        .click();
      const week = stepCard(page, "week");
      await week.getByRole("checkbox", { name: "My ride days change from week to week" }).check();
      await week.getByRole("button", { name: "Looks right", exact: true }).click();
      const limits = stepCard(page, "limits");
      backend.checker.understandLimits(GROUP_RIDE, {
        rules: [{ kind: "fixed-ride", day: 6, minutes: 120, effort: "easy" }],
        unmatched: [],
      });
      await limits.getByLabel("Limits to plan around").fill(GROUP_RIDE);
      await limits.getByLabel("Limits to plan around").press("Enter");
      await limits.getByRole("button", { name: "Continue", exact: true }).click();
      await draftCard(page).getByRole("button", { name: "Activate Plan", exact: true }).click();

      const dialog = page.getByRole("dialog", { name: "Activate Plan?", exact: true });
      await expect(dialog).toBeVisible();
      const promise = await dialog.innerText();
      await dialog.getByRole("button", { name: "Activate Plan", exact: true }).click();
      await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
      await page.getByRole("button", { name: "Not now", exact: true }).click();
      await expect(day(page, 19980110), "the weekly group ride keeps its day").toContainText(
        "Group ride",
      );
      await expect(day(page, 19980118), "the race keeps its day").toContainText(
        "Valley Gran Fondo",
      );

      const calendar = page.locator(".calendar-view");
      await expect(calendar, "an open day is not a day of rest").not.toContainText("Rest day");
      await expect(day(page, 19980105), "today").toContainText("No ride picked");
      await expect(day(page, 19980107), "a later day").toContainText("No ride picked");
      await expect(calendar).toContainText(PICK_LINE);
      expect(promise, "no promise of two full Training Weeks").not.toContain(
        "your first two Training Weeks",
      );
      expect(promise).toContain(PICK_LINE);
    } finally {
      await scenario.finish();
    }
  });
});
