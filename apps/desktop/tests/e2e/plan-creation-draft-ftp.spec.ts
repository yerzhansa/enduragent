import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  acceptHistoryWeek,
  closePopover,
  draftCard,
  draftChip,
  openChip,
  pickFocus,
  skipLimits,
  stepCard,
  type FlowScenario,
} from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";

function week(page: Page, number: number): Locator {
  return draftCard(page)
    .locator('[data-parity="draft.weeks"]')
    .getByRole("region", { name: `Week ${number}`, exact: true });
}

function wattTargets(page: Page): Locator {
  return draftCard(page).locator('[data-parity="draft.weeks"]').getByText(/ W$/u);
}

async function reachDraft(scenario: FlowScenario): Promise<void> {
  await startCreationFromCalendar(scenario.page);
  await scenario.backend.seedUsualWeekHistory();
  await pickFocus(scenario.page, "General fitness");
  await acceptHistoryWeek(scenario.page);
  await skipLimits(scenario.page);
}

test.describe("Plan creation's FTP chip", () => {
  test("puts an FTP test in week 1, rides by feel, and refuses watts out of range", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
    });
    try {
      const { page } = scenario;
      await reachDraft(scenario);
      const popover = await openChip(page, /^FTP 276 W$/u);
      const options = popover.getByRole("radiogroup", { name: "FTP" });
      await expect(options.getByRole("radio", { name: /^276 W/u })).toBeChecked();
      await expect(popover.getByRole("button", { name: "Back to 276 W" })).toBeDisabled();
      await expect(week(page, 1).getByText("FTP test", { exact: true })).toHaveCount(0);

      await options.getByRole("radio", { name: /^Test first/u }).click();
      await expect(draftChip(page, /^FTP test first$/u)).toBeVisible();
      await expect(
        week(page, 1).getByText("FTP test", { exact: true }),
        "An FTP test goes in week 1",
      ).toHaveCount(1);
      await expect(week(page, 2).getByText("FTP test", { exact: true })).toHaveCount(0);
      await expect(wattTargets(page), "there are no watts before the test").toHaveCount(0);

      await options.getByRole("radio", { name: /^By feel/u }).click();
      await expect(draftChip(page, /^FTP by feel$/u)).toBeVisible();
      await expect(week(page, 1).getByText("FTP test", { exact: true })).toHaveCount(0);
      await expect(week(page, 1)).toContainText("Controlled effort");
      await expect(wattTargets(page), "workouts use effort, not watts").toHaveCount(0);

      await options.getByRole("radio", { name: "Type a number", exact: true }).click();
      const watts = popover.getByRole("textbox", { name: "FTP in watts" });
      for (const typed of ["49", "601", "2a0"]) {
        await watts.fill(typed);
        await watts.press("Enter");
        await expect(popover.getByRole("alert")).toHaveText("Enter whole watts from 50 to 600.");
        await expect(watts).toHaveAttribute("aria-invalid", "true");
        await expect(
          draftChip(page, /^FTP by feel$/u),
          `${typed} leaves the Draft's FTP as it was`,
        ).toBeVisible();
      }
      await watts.fill("600");
      await expect(popover.getByRole("alert")).toHaveCount(0);
      await watts.press("Enter");
      await expect(draftChip(page, /^FTP 600 W$/u)).toBeVisible();
      await expect(wattTargets(page).first()).toBeVisible();

      await popover.getByRole("button", { name: "Back to 276 W" }).click();
      await expect(draftChip(page, /^FTP 276 W$/u)).toBeVisible();
      await expect(options.getByRole("radio", { name: /^276 W/u })).toBeChecked();
      await closePopover(page);
    } finally {
      await scenario.finish();
    }
  });

  test("rides by feel by default when there is no FTP", async ({ playwright }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page } = scenario;
      await reachDraft(scenario);
      await expect(draftChip(page, /^FTP by feel$/u)).toBeVisible();
      await expect(wattTargets(page)).toHaveCount(0);
      const popover = await openChip(page, /^FTP by feel$/u);
      const options = popover.getByRole("radiogroup", { name: "FTP" });
      await expect(options.getByRole("radio"), "no FTP is offered to keep").toHaveCount(3);
      await expect(options.getByRole("radio", { name: /^By feel/u })).toBeChecked();
      const back = popover.getByRole("button", { name: "Back to the default" });
      await expect(back).toBeDisabled();

      await options.getByRole("radio", { name: "Type a number", exact: true }).click();
      await popover.getByRole("textbox", { name: "FTP in watts" }).fill("230");
      await popover.getByRole("textbox", { name: "FTP in watts" }).press("Enter");
      await expect(draftChip(page, /^FTP 230 W$/u)).toBeVisible();
      await expect(wattTargets(page).first()).toBeVisible();
      await back.click();
      await expect(draftChip(page, /^FTP by feel$/u)).toBeVisible();
      await expect(wattTargets(page)).toHaveCount(0);
      await closePopover(page);
    } finally {
      await scenario.finish();
    }
  });

  test("uses the intervals.icu FTP, and Back to it after Test first", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
      await backend.landFtpChange(250);
    });
    try {
      const { page, backend } = scenario;
      await startCreationFromCalendar(page);
      await backend.seedUsualWeekHistory();
      await pickFocus(page, "General fitness");
      await expect(stepCard(page, "week")).toContainText(
        "Also used: you rode in 6 of 6 weeks, and your intervals.icu FTP is 250 W.",
      );
      await acceptHistoryWeek(page);
      await skipLimits(page);
      await expect(draftChip(page, /^FTP 250 W$/u)).toBeVisible();
      await expect(week(page, 1).getByText(/^3 × 13m at /u)).toHaveText("3 × 13m at 220–235 W");
      const popover = await openChip(page, /^FTP 250 W$/u);
      const options = popover.getByRole("radiogroup", { name: "FTP" });
      const intervals = options.getByRole("radio", { name: "250 W From intervals.icu." });
      await expect(intervals).toBeChecked();
      await options.getByRole("radio", { name: /^Test first/u }).click();
      await expect(draftChip(page, /^FTP test first$/u)).toBeVisible();
      await expect(intervals).not.toBeChecked();
      await popover.getByRole("button", { name: "Back to 250 W" }).click();
      await expect(draftChip(page, /^FTP 250 W$/u)).toBeVisible();
      await expect(intervals).toBeChecked();
      await expect(week(page, 1).getByText("FTP test", { exact: true })).toHaveCount(0);
      await closePopover(page);
    } finally {
      await scenario.finish();
    }
  });
});
