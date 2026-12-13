import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { PlanChangeWorkoutSchema, PlanCreationDraftSchema } from "@enduragent/coach-contract";
import { launchDesktopFixture, type RunningDesktopFixture } from "../helpers/desktop-fixture.js";
import { planChangeChat, type PlanChangeChat } from "../helpers/plan-change-chat.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const token = "d".repeat(43);
const previews = fileURLToPath(new URL("./previews/plan-change-ftp/", import.meta.url));

interface Scenario {
  readonly backend: PlanCreationBackend;
  readonly chat: PlanChangeChat;
  readonly fixture: RunningDesktopFixture;
  readonly scratch: string;
  readonly colorScheme: "light" | "dark";
  readonly width: number;
  readonly seed: Awaited<ReturnType<PlanCreationBackend["seedActiveTraining"]>>;
  browser: Browser;
  page: Page;
}

type Playwright = PlaywrightWorkerArgs["playwright"];

async function connect(
  playwright: Playwright,
  fixture: RunningDesktopFixture,
  colorScheme: "light" | "dark",
  initializeAppearance = false,
) {
  const browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
  const page = browser
    .contexts()[0]
    ?.pages()
    .find((candidate) => candidate.url().startsWith("enduragent://app/"));
  if (page === undefined) throw new TypeError("Plan Change renderer is unavailable");
  await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
    timeout: 30_000,
  });
  await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
  if (initializeAppearance) {
    const navigation = page.getByRole("navigation", { name: "Main navigation" });
    await navigation.getByRole("button", { name: "Settings", exact: true }).click();
    const appearance = page
      .getByRole("group", { name: "Appearance", exact: true })
      .getByRole("button", { name: colorScheme === "light" ? "Light" : "Dark", exact: true });
    await appearance.click();
    await expect(appearance).toHaveAttribute("aria-pressed", "true");
    await navigation.getByRole("button", { name: "Coach", exact: true }).click();
  }
  await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
  expect(await page.evaluate(() => localStorage.getItem("enduragent.ui.appearance"))).toBe(
    colorScheme,
  );
  return { browser, page };
}

async function launch(
  playwright: Playwright,
  appearance: { readonly width: number; readonly colorScheme: "light" | "dark" },
): Promise<Scenario> {
  const scratch = await mkdtemp(join(tmpdir(), "plan-change-ftp-"));
  const backend = new PlanCreationBackend(join(scratch, "store.db"), false, {
    lightPlanList: true,
  });
  const chat = planChangeChat(backend);
  let fixture: RunningDesktopFixture | undefined;
  try {
    await backend.open();
    const seed = await backend.seedActiveTraining();
    await chat.showPlan();
    fixture = await launchDesktopFixture({
      script: chat.wrap(backend.script),
      chatFeed: chat.feed,
      token,
      width: appearance.width,
      height: 820,
      colorScheme: appearance.colorScheme,
      reducedMotion: true,
      hidden: true,
      routeChatAttachmentComposer: true,
    });
    await fixture.setViewport(appearance.width, 820);
    const connected = await connect(playwright, fixture, appearance.colorScheme, true);
    expect(await connected.page.evaluate(() => innerWidth)).toBe(appearance.width);
    return { backend, chat, fixture, scratch, seed, ...appearance, ...connected };
  } catch (error) {
    try {
      await fixture?.close();
    } finally {
      try {
        await backend.close();
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    }
    throw error;
  }
}

async function capture(scenario: Scenario, name: string): Promise<void> {
  await mkdir(previews, { recursive: true });
  const screenshotPath = join(previews, `${name}-${scenario.width}-${scenario.colorScheme}.png`);
  await scenario.page.screenshot({ path: screenshotPath });
  await test.info().attach(`${name}-screenshot`, {
    path: screenshotPath,
    contentType: "image/png",
  });
  await test.info().attach(`${name}-dom`, {
    body: await scenario.page.content(),
    contentType: "text/html",
  });
  expect(
    await scenario.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
  await expect(scenario.page.locator("html")).toHaveAttribute("data-theme", scenario.colorScheme);
}

async function close(scenario: Scenario): Promise<void> {
  try {
    await test.info().attach("stored-plan-change", {
      body: JSON.stringify({
        card: await scenario.backend.card(),
        activation: await scenario.backend.inspectActivation(),
        requests: scenario.backend.creationRequests,
        seed: scenario.seed,
        library: await scenario.backend.library(),
        responses: scenario.backend.changeApplyResponses,
      }),
      contentType: "application/json",
    });
    await capture(scenario, "final");
  } finally {
    await scenario.browser.close().catch(() => {});
    try {
      const cleanup = await scenario.fixture.close();
      await test.info().attach("cleanup", {
        body: JSON.stringify(cleanup),
        contentType: "application/json",
      });
      expect(cleanup).toEqual({ livePids: [], listenerCount: 0 });
    } finally {
      try {
        await scenario.backend.close();
      } finally {
        await rm(scenario.scratch, { recursive: true, force: true });
      }
    }
  }
}

type Stored = Awaited<ReturnType<PlanCreationBackend["inspectActivation"]>>;

const appearances = [
  { width: 1180, colorScheme: "light" },
  { width: 1180, colorScheme: "dark" },
  { width: 720, colorScheme: "light" },
  { width: 720, colorScheme: "dark" },
] as const;
const changeTitle = "Correct FTP";
const inverseTitle = `Undo: ${changeTitle}`;

function changes(scenario: Scenario) {
  return scenario.page.getByRole("log", { name: "Coach conversation" });
}

function changeCard(scenario: Scenario, title: string) {
  return changes(scenario)
    .getByRole("region", { name: title, exact: true })
    .and(scenario.page.locator('[data-coach-card="plan-change"]'));
}

function decidedLine(scenario: Scenario, text: string) {
  return changes(scenario)
    .locator('[data-coach-card-line="plan-change"]')
    .filter({ hasText: text });
}

function storedWorkouts(stored: Stored) {
  return stored.workouts.map((row) =>
    PlanChangeWorkoutSchema.parse(JSON.parse(String(row.structure_json))),
  );
}

for (const appearance of appearances) {
  test(`keeps a past FTP change undoable at ${appearance.width} in ${appearance.colorScheme}`, async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, appearance);
    try {
      const initial = await scenario.backend.inspectActivation();
      expect(storedWorkouts(initial).every((workout) => workout.power === null)).toBe(true);
      const past = await scenario.backend.seedPastFtpChange(scenario.seed.planId, 220);
      const changed =
        (await scenario.backend.library()).decided?.find(
          (change) => change.changeId === past.changeId,
        )?.changedWorkouts ?? 0;
      expect(changed).toBeGreaterThan(0);
      const pastDiff = Array.from({ length: changed });
      await scenario.chat.showPlan();
      const applied = decidedLine(scenario, `Applied · ${changeTitle}`);
      await expect(applied.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
      await capture(scenario, "applied-ftp-change");
      await applied.getByRole("button", { name: "Undo", exact: true }).click();
      const inverse = changeCard(scenario, inverseTitle);
      await expect(inverse.getByRole("heading")).toBeFocused();
      const totals = scenario.page.getByRole("rowheader", { name: /^(?:Plan totals|Week \d+)$/u });
      await expect(
        inverse
          .getByRole("table", { name: "Before and after totals", exact: true })
          .getByRole("row")
          .filter({ hasNot: totals })
          .getByRole("cell"),
      ).toHaveText(pastDiff.map(() => / · 220 W → .* · \d+ min/));
      await capture(scenario, "undo-preview");
      await inverse.getByRole("button", { name: "Apply to Plan", exact: true }).click();
      await expect(decidedLine(scenario, `Undone · ${changeTitle}`)).toBeVisible();
      const restored = await scenario.backend.inspectActivation();
      expect(restored.planningPlans[0]).toMatchObject({ version: 3, current_revision_number: 3 });
      const restoredDraft = PlanCreationDraftSchema.parse(
        JSON.parse(String(restored.revisions[2]?.snapshot_json)),
      );
      expect(restoredDraft.ftp).toBeNull();
      expect(restoredDraft.weeks).toEqual(scenario.seed.draft.weeks);
      expect(storedWorkouts(restored)).toEqual(storedWorkouts(initial));
      await capture(scenario, "restored");
    } finally {
      await close(scenario);
    }
  });
}
