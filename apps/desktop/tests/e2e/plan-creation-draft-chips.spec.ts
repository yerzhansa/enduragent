import { expect, test, type Locator } from "@playwright/test";
import {
  acceptHistoryWeek,
  closePopover,
  draftCard,
  draftChip,
  openChip,
  pickFocus,
  skipLimits,
  type FlowScenario,
} from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";

async function card(scenario: FlowScenario) {
  const value = await scenario.backend.card();
  if (value === null) throw new TypeError("Plan creation is not open");
  return value;
}

async function undo(popover: Locator, label: string | RegExp) {
  const back = popover.getByRole("button", { name: label });
  await expect(back, "Undo turns on once the value changes").toBeEnabled();
  await back.click();
}

test.describe("Plan creation's Draft chips", () => {
  test("edits the start, hours, ride days, longest ride and FTP, and Undo takes each back", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(180_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
    });
    try {
      const { page, backend } = scenario;
      await startCreationFromCalendar(page);
      await backend.seedUsualWeekHistory();
      await pickFocus(page, "General fitness");
      await acceptHistoryWeek(page);
      await skipLimits(page);
      const draft = draftCard(page);
      await expect(draft.getByRole("group", { name: "Edit the Draft" })).toBeVisible();

      const firstDay = await page.evaluate(
        () =>
          (window as unknown as { enduragentAuth: { platform: { firstDayOfWeek: number } } })
            .enduragentAuth.platform.firstDayOfWeek,
      );
      let popover = await openChip(page, /^Starts Mon 5 Jan/u);
      await expect(popover).toContainText(
        firstDay === 1
          ? "The next Monday, the first day of your week."
          : "The first day of your next week.",
      );
      await popover.getByRole("button", { name: "Wed 7 Jan", exact: true }).click();
      await expect(draftChip(page, /^Starts Wed 7 Jan/u)).toBeVisible();
      expect((await card(scenario)).overrides.start).toBe("1998-01-07");
      await undo(popover, "Back to Mon 5 Jan");
      await expect(draftChip(page, /^Starts Mon 5 Jan/u)).toBeVisible();
      expect((await card(scenario)).overrides.start).toBeUndefined();
      await closePopover(page);

      popover = await openChip(page, /^Up to 7 h a week/u);
      await expect(popover).toContainText(
        "Your three fullest weeks on intervals.icu averaged 7 h.",
      );
      await popover.getByRole("button", { name: "More", exact: true }).click();
      await expect(draftChip(page, /^Up to 7 h 30 a week/u)).toBeVisible();
      expect((await card(scenario)).week.value).toMatchObject({
        weeklyHoursLimit: 7.5,
        source: { kind: "athlete" },
      });
      await undo(popover, "Back to 7 h");
      await expect(draftChip(page, /^Up to 7 h a week/u)).toBeVisible();
      expect((await card(scenario)).week.value).toMatchObject({
        weeklyHoursLimit: 7,
        source: { kind: "history" },
      });
      await closePopover(page);

      popover = await openChip(page, /^Tue, Thu, Sat, Sun$/u);
      await popover.getByRole("button", { name: "Monday", exact: true }).click();
      await expect(draftChip(page, /^Mon, Tue, Thu, Sat, Sun$/u)).toBeVisible();
      expect((await card(scenario)).week.value).toMatchObject({
        usableWeekdays: [1, 2, 4, 6, 7],
      });
      await undo(popover, "Back to your ride days");
      await expect(draftChip(page, /^Tue, Thu, Sat, Sun$/u)).toBeVisible();
      expect((await card(scenario)).week.value).toMatchObject({
        usableWeekdays: [2, 4, 6, 7],
        source: { kind: "history" },
      });
      await closePopover(page);

      popover = await openChip(page, /^Longest 3 h/u);
      await popover.getByRole("button", { name: "Shorter", exact: true }).click();
      await expect(draftChip(page, /^Longest 2 h 30$/u)).toBeVisible();
      await expect(draftChip(page, /^Longest 3 h$/u), "the old longest ride is gone").toHaveCount(
        0,
      );
      await expect(draftChip(page, /./u), "the Draft keeps all five chips").toHaveCount(5);
      expect((await card(scenario)).week.value).toMatchObject({ longestWorkoutHours: 2.5 });
      await undo(popover, "Back to 3 h");
      await expect(draftChip(page, /^Longest 3 h/u)).toBeVisible();
      expect((await card(scenario)).week.value).toMatchObject({
        longestWorkoutHours: 3,
        source: { kind: "history" },
      });
      await closePopover(page);

      popover = await openChip(page, /^FTP 276 W/u);
      await expect(popover).toContainText("Estimated from your rides.");
      await popover.getByRole("radio", { name: /Type a number/u }).click();
      const watts = popover.getByRole("textbox", { name: "FTP in watts" });
      await watts.fill("250");
      await watts.press("Enter");
      await expect(draftChip(page, /^FTP 250 W/u)).toBeVisible();
      expect((await card(scenario)).overrides.ftp).toEqual({ kind: "typed", watts: 250 });
      await undo(popover, "Back to 276 W");
      await expect(draftChip(page, /^FTP 276 W/u)).toBeVisible();
      expect((await card(scenario)).overrides.ftp).toBeUndefined();
      await closePopover(page);
    } finally {
      await scenario.finish();
    }
  });
});
