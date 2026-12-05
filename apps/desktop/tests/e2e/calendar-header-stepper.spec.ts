import { expect, test, type Page } from "@playwright/test";
import { recordScreencast } from "../helpers/screencast.js";
import { close, isoDay, launch, openCalendar, snap } from "../helpers/calendar-app.js";

const MONDAY = 19980105;
const STEPPER = ["Previous week", "Today", "Next week"] as const;

interface HeaderButton {
  readonly name: string;
  readonly left: number;
  readonly right: number;
}

async function headerButtons(page: Page): Promise<readonly HeaderButton[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".calendar-view [data-page-header] button")]
      .map((button) => {
        const rect = button.getBoundingClientRect();
        return {
          name: button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "",
          left: Math.round(rect.left),
          right: Math.round(rect.right),
        };
      })
      .sort((first, second) => first.left - second.left),
  );
}

async function resizeTo(
  page: Page,
  setViewport: (w: number, h: number) => Promise<void>,
  width: number,
) {
  await setViewport(width, 820);
  await page.setViewportSize({ width, height: 820 });
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
}

test.describe("Calendar header", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`keeps Previous, Today and Next together and Plan details outside them at every window width (${theme})`, async ({
      playwright,
    }, testInfo) => {
      test.setTimeout(90_000);
      const scenario = await launch(
        playwright,
        async (backend) => {
          const seed = await backend.seedActiveTraining();
          if (seed.planId === null) throw new TypeError("Training Plan was not activated");
          await backend.calendarIdle();
          return isoDay(MONDAY);
        },
        theme,
      );
      const { page, fixture } = scenario;
      const stopRecording = await recordScreencast(page.context(), page, { testInfo });
      try {
        await openCalendar(scenario);
        const details = page.getByRole("button", { name: "Plan details", exact: true });
        await expect(details).toBeVisible();

        for (const width of [1280, 860, 760] as const) {
          await resizeTo(page, (w, h) => fixture.setViewport(w, h), width);
          await snap(scenario, `calendar-header-${width}-${theme}`);
          const buttons = await headerButtons(page);
          const reads = buttons.map((button) => button.name).join(" | ");
          const at = `${width}px window, header reads "${reads}"`;

          const first = buttons.findIndex((button) => button.name === STEPPER[0]);
          expect
            .soft(
              buttons.slice(first, first + STEPPER.length).map((button) => button.name),
              `${at}: the date stepper is split; Previous week, Today and Next week must sit side by side`,
            )
            .toEqual([...STEPPER]);
          expect
            .soft(buttons.at(-1)?.name, `${at}: Next week must be the last control on the right`)
            .toBe("Next week");

          const planDetails = buttons.find((button) => button.name === "Plan details");
          const previous = buttons.find((button) => button.name === "Previous week");
          const today = buttons.find((button) => button.name === "Today");
          if (planDetails === undefined || previous === undefined || today === undefined)
            throw new Error(`${at}: a header control is missing`);
          expect
            .soft(planDetails.right, `${at}: Plan details must sit left of the date stepper`)
            .toBeLessThan(previous.left);
          expect
            .soft(
              previous.left - planDetails.right,
              `${at}: Plan details must stand clearly apart from the date stepper`,
            )
            .toBeGreaterThanOrEqual(2 * (today.left - previous.right));
        }

        await details.focus();
        await page.keyboard.press("Tab");
        await expect
          .soft(
            page.getByRole("button", { name: "Previous week", exact: true }),
            "Tab from Plan details must move to Previous week, in the order the athlete sees",
          )
          .toBeFocused();

        await details.click();
        await expect(
          page.locator("[data-plan-details]").getByRole("heading", { name: "Plan details" }),
          "Plan details still opens from its new place",
        ).toBeVisible();
        await snap(scenario, `calendar-header-details-open-${theme}`);
      } finally {
        await stopRecording(testInfo.outputPath("video.webm")).catch(() => undefined);
        await close(scenario);
      }
    });
  }
});
