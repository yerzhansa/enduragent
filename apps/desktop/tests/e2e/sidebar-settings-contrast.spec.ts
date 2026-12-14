import { expect, test, type Locator, type Page } from "@playwright/test";
import { close, launch, snap, type Scenario } from "../helpers/calendar-app.js";
import { textContrast } from "../helpers/text-contrast.js";

const TODAY = "1998-01-05";
const TYPE_SCALE = ["12px", "14px", "16px", "20px", "24px"];

const nav = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true });

async function expectReadable(label: string, text: Locator): Promise<void> {
  await expect(text).toBeVisible();
  const fontSize = await text.evaluate((element) => getComputedStyle(element).fontSize);
  const ratio = await textContrast(text);
  test.info().annotations.push({ type: label, description: `${fontSize}, ${ratio.toFixed(2)}:1` });
  expect.soft(TYPE_SCALE, `${label} font size is on the type scale`).toContain(fontSize);
  expect.soft(ratio, `${label} is under WCAG AA 4.5:1`).toBeGreaterThanOrEqual(4.5);
}

async function inEachView(
  scenario: Scenario,
  name: string,
  check: (scheme: string) => Promise<void>,
) {
  for (const scheme of ["light", "dark"] as const) {
    await scenario.page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await check(scheme);
    await snap(scenario, `${name}-${scheme}-1280`);
  }
  await scenario.page.setViewportSize({ width: 760, height: 860 });
  await scenario.page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await snap(scenario, `${name}-light-760`);
  await scenario.page.setViewportSize({ width: 1280, height: 860 });
}

test("the sidebar Sync label and Settings headings meet WCAG AA in light and dark", async ({
  playwright,
}) => {
  const scenario = await launch(playwright, async (backend) => {
    await backend.seedActiveTraining();
    await backend.calendarIdle();
    return TODAY;
  });
  try {
    const { page } = scenario;
    const syncLabel = page.locator("[data-sync-action]");
    await inEachView(scenario, "sidebar", (scheme) =>
      expectReadable(`Sidebar Sync label in ${scheme}`, syncLabel),
    );
    await nav(page, "Settings").click();
    const heading = page.locator(".settings-heading").first();
    await inEachView(scenario, "settings", (scheme) =>
      expectReadable(`Settings heading in ${scheme}`, heading),
    );
  } finally {
    await close(scenario);
  }
});
