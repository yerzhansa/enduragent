import { expect, test, type Locator, type Page } from "@playwright/test";
import type { DesktopFixtureScript } from "../helpers/desktop-fixture.js";
import { close, launch, snap, type Scenario } from "../helpers/calendar-app.js";
import { textContrast, watchFleetingText } from "../helpers/text-contrast.js";

const TODAY = "1998-01-05";
const TYPE_SCALE = ["12px", "14px", "16px", "20px", "24px"];
const DARK_INK = /^rgb\(\d{1,2}, \d{1,2}, \d{1,2}\)$/u;
const LIGHT_INK = /^rgb\(2\d\d, 2\d\d, 2\d\d\)$/u;
const OPAQUE = /^(?:rgb\([\d, ]+\)|color\(srgb [\d. ]+\))$/u;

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

async function applyScheme(page: Page, scheme: "light" | "dark"): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).color), {
      message: `the ${scheme} colours are applied`,
    })
    .toMatch(scheme === "dark" ? LIGHT_INK : DARK_INK);
}

async function inEachView(
  scenario: Scenario,
  name: string,
  check: (scheme: string) => Promise<void>,
) {
  const { page } = scenario;
  for (const scheme of ["light", "dark"] as const) {
    await applyScheme(page, scheme);
    await check(scheme);
    await snap(scenario, `${name}-${scheme}-1280`);
  }
  await page.setViewportSize({ width: 760, height: 860 });
  await applyScheme(page, "light");
  await snap(scenario, `${name}-light-760`);
  await page.setViewportSize({ width: 1280, height: 860 });
}

const empty = { total: 0, visible: 0, restrictions: [], other: 0 };
const stravaDropped = {
  total: 3,
  visible: 0,
  restrictions: [{ reason: "source-restricted", source: "STRAVA", count: 3 }],
  other: 0,
};

function syncResult(referenceSucceeded: boolean): readonly string[] {
  return [
    JSON.stringify({ event: { phase: "started", completed: 0, total: 1 } }),
    JSON.stringify({ event: { phase: "completed", completed: 1, total: 1 } }),
    JSON.stringify({
      schemaVersion: 1,
      published: false,
      referenceSucceeded,
      requests: { store: 0, reference: 0, total: 0 },
      droppedActivities: { overall: stravaDropped, recent7Days: empty },
    }),
  ];
}

class StravaSync {
  failNext = false;

  readonly wrap = (script: DesktopFixtureScript): DesktopFixtureScript => ({
    ...script,
    onRequest: (request) =>
      (request as { method?: string }).method === "sync"
        ? syncResult(!this.failNext)
        : script.onRequest(request),
  });
}

test("the sidebar Sync label and every Settings heading meet WCAG AA in light and dark", async ({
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
    const headings = page
      .getByRole("region", { name: "Settings", exact: true })
      .getByRole("heading", { level: 2 });
    await expect(headings.getByText("Channels", { exact: true })).toBeVisible();
    await inEachView(scenario, "settings", async (scheme) => {
      for (const heading of await headings.all()) {
        await heading.scrollIntoViewIfNeeded();
        await expectReadable(
          `Settings heading "${await heading.innerText()}" in ${scheme}`,
          heading,
        );
      }
      await headings.getByText("Channels", { exact: true }).scrollIntoViewIfNeeded();
    });
  } finally {
    await close(scenario);
  }
});

class HeldSave {
  private release: () => void = () => undefined;

  readonly wrap = (script: DesktopFixtureScript): DesktopFixtureScript => ({
    ...script,
    onRequest: async (request) => {
      if ((request as { method?: string }).method === "configureRuntime") {
        await new Promise<void>((resolve) => {
          this.release = resolve;
        });
      }
      return script.onRequest(request);
    },
  });

  free(): void {
    this.release();
  }
}

for (const scheme of ["light", "dark"] as const) {
  test(`the Settings loading and saving texts meet WCAG AA in ${scheme}`, async ({
    playwright,
  }) => {
    const save = new HeldSave();
    const scenario = await launch(
      playwright,
      async (backend) => {
        await backend.seedActiveTraining();
        await backend.calendarIdle();
        return TODAY;
      },
      scheme,
      { wrapScript: save.wrap },
    );
    try {
      const { page } = scenario;
      await applyScheme(page, scheme);
      const loading = await watchFleetingText(page, "Loading settings…");
      await nav(page, "Settings").click();
      await expect.poll(loading, { message: "Loading settings… was shown" }).not.toBeNull();
      const shown = await loading();
      test.info().annotations.push({
        type: `Loading settings… in ${scheme}`,
        description: `${shown?.fontSize}, ${shown?.ratio.toFixed(2)}:1`,
      });
      expect
        .soft(TYPE_SCALE, "Loading settings… font size is on the type scale")
        .toContain(shown?.fontSize);
      expect
        .soft(shown?.ratio, "Loading settings… is under WCAG AA 4.5:1")
        .toBeGreaterThanOrEqual(4.5);
      const timezone = page.getByLabel("Timezone", { exact: true });
      await timezone.fill("Europe/Berlin");
      await timezone.press("Enter");
      const saving = page.locator("[data-page-subtitle-text]");
      await expect(saving).toHaveText("Saving…");
      await expectReadable(`Settings Saving… in ${scheme}`, saving);
      await snap(scenario, `settings-saving-${scheme}-1280`);
    } finally {
      save.free();
      await close(scenario);
    }
  });
}

test("the sidebar sync detail and Strava label meet WCAG AA at rest and on hover", async ({
  playwright,
}) => {
  const sync = new StravaSync();
  const scenario = await launch(
    playwright,
    async (backend) => {
      await backend.seedActiveTraining();
      await backend.calendarIdle();
      return TODAY;
    },
    "light",
    { wrapScript: sync.wrap },
  );
  try {
    const { page } = scenario;
    const chip = page.locator("button.sync-chip");
    const corner = { position: { x: 4, y: 4 } };
    const strava = page.locator("[data-sync-restriction] span").first();
    await chip.click(corner);
    await expect(strava).toBeVisible();
    sync.failNext = true;
    await chip.click(corner);
    await expect(page.locator("[data-sync-chip]")).toHaveAttribute("data-status", "attention");
    const texts = {
      "Sync detail": page.locator("[data-sync-detail]"),
      "Strava label": strava,
      "Strava Fix link": page.locator("[data-sync-restriction] span").nth(1),
    };
    const expectAllReadable = async (state: string) => {
      for (const [name, text] of Object.entries(texts))
        await expectReadable(`${name} ${state}`, text);
    };
    await inEachView(scenario, "sync-detail", async (scheme) => {
      await page.mouse.move(0, 0);
      await expectAllReadable(`in ${scheme}`);
      await chip.hover(corner);
      await expect
        .poll(() => chip.evaluate((button) => getComputedStyle(button).backgroundColor), {
          message: "the hover background is painted and opaque",
        })
        .toMatch(OPAQUE);
      await expectAllReadable(`on hover in ${scheme}`);
    });
  } finally {
    await close(scenario);
  }
});
