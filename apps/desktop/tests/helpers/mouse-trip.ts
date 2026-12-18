import { expect, type Locator, type Page } from "@playwright/test";

const FOCUSABLE = "a[href],button,input,textarea,select,summary,label,[tabindex],[contenteditable]";

type Point = readonly [number, number];

async function points(page: Page): Promise<{ empty: Point | null; inLog: Point | null }> {
  return page.evaluate((focusable) => {
    const log = document.querySelector('[role="log"]');
    let empty: [number, number] | null = null;
    let inLog: [number, number] | null = null;
    for (let y = 5; y < innerHeight; y += 10) {
      for (let x = 5; x < innerWidth; x += 10) {
        const closest = document.elementFromPoint(x, y)?.closest(focusable);
        if (closest === undefined) continue;
        if (empty === null && closest === null) empty = [x, y];
        if (inLog === null && closest === log) inLog = [x, y];
      }
    }
    return { empty, inLog };
  }, FOCUSABLE);
}

export async function clickBackIntoLog(page: Page, log: Locator, trip: boolean): Promise<void> {
  const { empty, inLog } = await points(page);
  expect(inLog, "a spot in the conversation with nothing focusable on it").not.toBeNull();
  if (trip) {
    expect(empty, "a spot on the page with nothing focusable on it").not.toBeNull();
    await page.mouse.click(...(empty as Point));
    expect(
      await page.evaluate(() => document.activeElement === document.body),
      "a click on blank space drops focus to the page",
    ).toBe(true);
  }
  await page.mouse.click(...(inLog as Point));
  await expect(log, "the athlete clicked back into the conversation").toBeFocused();
}
