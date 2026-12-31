import type { Locator, Page } from "@playwright/test";
import { openCoachApiKeyPanel } from "../helpers/coach-setup.js";
import { expect, test } from "./fixtures/open-on-coach-desktop.js";

const LOWEST_WINDOW = { width: 1280, height: 600 };

const WAYS_TO_THE_END = {
  "the End key": {
    open: (box: Locator) => box.press("Enter"),
    goToEnd: (page: Page) => page.keyboard.press("End"),
  },
  "the mouse wheel": {
    open: (box: Locator) => box.click(),
    goToEnd: async (page: Page) => {
      await page.getByRole("option").nth(1).hover();
      await page.mouse.wheel(0, 400);
    },
  },
};

function hiddenRows(list: Locator): Promise<number> {
  return list.evaluate((element) => element.scrollHeight - element.clientHeight);
}

function isOnTop(row: Locator): Promise<boolean> {
  return row.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });
}

test.describe("The Provider list with Reduce Motion on, in the lowest window", () => {
  for (const [name, way] of Object.entries(WAYS_TO_THE_END)) {
    test(`${name} leaves no arrow over the last provider`, async ({ openOnCoach }) => {
      const { page } = openOnCoach;
      await page.setViewportSize(LOWEST_WINDOW);
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      const panel = await openCoachApiKeyPanel(page);
      const box = panel.locator("#onboarding-llm-provider-coach");
      await box.evaluate((element) => element.scrollIntoView({ block: "end" }));

      await way.open(box);
      const list = page.getByRole("listbox");
      const arrow = page.locator('[data-slot="select-scroll-down-button"]');
      const last = list.getByRole("option").last();
      await expect(arrow, "the list is longer than the room under the box").toBeVisible();
      await expect(list.getByRole("option").first(), "the open list has the focus").toBeFocused();
      await way.goToEnd(page);

      await expect.poll(() => hiddenRows(list), "the list opens to its full height").toBe(0);
      await expect(arrow, "a list with no hidden rows has no scroll arrow").toHaveCount(0);
      expect(await isOnTop(last), "nothing lies over the last provider").toBe(true);
      const provider = (await last.innerText()).trim();
      await last.click();
      await expect(list).toHaveCount(0);
      await expect(box).toContainText(provider);
    });
  }
});
