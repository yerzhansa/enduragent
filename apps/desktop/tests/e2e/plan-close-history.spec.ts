import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Browser, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { launchDesktopFixture, type RunningDesktopFixture } from "../helpers/desktop-fixture.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const token = "d".repeat(43);

interface Scenario {
  readonly backend: PlanCreationBackend;
  readonly fixture: RunningDesktopFixture;
  readonly scratch: string;
  readonly colorScheme: "light" | "dark";
  readonly width: number;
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
  if (page === undefined) throw new TypeError("Plan Creation renderer is unavailable");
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
  const scratch = await mkdtemp(join(tmpdir(), "plan-close-history-"));
  const backend = new PlanCreationBackend(join(scratch, "store.db"));
  let fixture: RunningDesktopFixture | undefined;
  try {
    await backend.open();
    await backend.seedLibrary({ creation: false, active: true, closed: false });
    fixture = await launchDesktopFixture({
      script: backend.script,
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
    await expect.poll(() => backend.planListRequests.length).toBe(2);
    return { backend, fixture, scratch, ...appearance, ...connected };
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

async function relaunch(scenario: Scenario, playwright: Playwright): Promise<void> {
  await scenario.browser.close();
  await scenario.fixture.relaunch(() => scenario.backend.reopen());
  await scenario.fixture.setViewport(scenario.width, 820);
  Object.assign(scenario, await connect(playwright, scenario.fixture, scenario.colorScheme));
  expect(await scenario.page.evaluate(() => innerWidth)).toBe(scenario.width);
}

async function capture(scenario: Scenario, name: string): Promise<void> {
  const screenshotPath = test.info().outputPath(`${name}.png`);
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
    await test.info().attach("stored-creation", {
      body: JSON.stringify({
        card: await scenario.backend.card(),
        library: await scenario.backend.library(),
        stored: await scenario.backend.inspectActivation(),
        planListRequests: scenario.backend.planListRequests,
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

async function openDetails(scenario: Scenario) {
  await scenario.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Calendar", exact: true })
    .click();
  await expect(scenario.page.locator('[data-calendar-state="ready"]')).toBeVisible();
  await scenario.page.getByRole("button", { name: "Plan details", exact: true }).click();
  const sheet = scenario.page.locator("[data-plan-details]");
  await expect(sheet.getByRole("heading", { name: "Plan details" })).toBeVisible();
  return sheet;
}

async function expectPlanEnded(scenario: Scenario) {
  await expect(scenario.page.locator("[data-plan-details]")).toBeHidden({ timeout: 15_000 });
  await expect(
    scenario.page.getByRole("heading", { name: "Plan ended", exact: true }),
  ).toBeVisible();
  await expect(scenario.page.getByRole("heading", { name: "No Plan yet" })).toHaveCount(0);
}

for (const appearance of [
  { width: 1180, colorScheme: "light" },
  { width: 1180, colorScheme: "dark" },
  { width: 720, colorScheme: "light" },
  { width: 720, colorScheme: "dark" },
] as const) {
  test(`cancels and ends the Plan offline in Plan details, then keeps it ended after relaunch at ${appearance.width} in ${appearance.colorScheme}`, async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, appearance);
    try {
      const before = await scenario.backend.inspectActivation();
      const sheet = await openDetails(scenario);
      const confirm = scenario.page.locator("[data-end-confirm]");
      await sheet.getByRole("button", { name: "End Plan", exact: true }).click();
      await expect(confirm.getByRole("button")).toHaveText(["Cancel", "End Plan"]);
      await capture(scenario, "end-confirmation");
      await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(confirm).toBeHidden();
      expect(await scenario.backend.inspectActivation()).toEqual(before);
      await sheet.getByRole("button", { name: "End Plan", exact: true }).click();
      await confirm.getByRole("button", { name: "End Plan", exact: true }).click();
      await expectPlanEnded(scenario);
      const after = await scenario.backend.inspectActivation();
      expect(after.planningPlans).toEqual([
        expect.objectContaining({
          status: "closed",
          close_reason: "stopped",
          close_actor: "athlete",
          version: 2,
        }),
      ]);
      expect(after.plans).toEqual([expect.objectContaining({ status: "ended" })]);
      expect(after.jobs).toEqual([expect.objectContaining({ kind: "cleanup", status: "pending" })]);
      expect(after.commands).toEqual([expect.objectContaining({ command_name: "plan.close" })]);
      expect(after.revisions).toEqual(before.revisions);
      expect(after.workouts).toEqual(before.workouts);
      await capture(scenario, "ended-offline");
      await relaunch(scenario, playwright);
      await scenario.page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: "Calendar", exact: true })
        .click();
      await expectPlanEnded(scenario);
      expect(await scenario.backend.inspectActivation()).toEqual(after);
      await capture(scenario, "ended-after-relaunch");
    } finally {
      await close(scenario);
    }
  });

  test(`rejects a stale End Plan and retries a failed one at ${appearance.width} in ${appearance.colorScheme}`, async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, appearance);
    try {
      let sheet = await openDetails(scenario);
      const confirm = scenario.page.locator("[data-end-confirm]");
      await sheet.getByRole("button", { name: "End Plan", exact: true }).click();
      await scenario.backend.bumpActivePlanVersion();
      await confirm.getByRole("button", { name: "End Plan", exact: true }).click();
      await expect(
        scenario.page.getByText(
          "The Plan changed meanwhile, so it was not ended. Open Plan details again.",
          { exact: true },
        ),
      ).toBeVisible();
      const stale = await scenario.backend.inspectActivation();
      expect(stale.planningPlans).toEqual([
        expect.objectContaining({ status: "active", version: 2, close_reason: null }),
      ]);
      expect(stale.plans).toEqual([expect.objectContaining({ status: "active" })]);
      expect(stale.jobs).toEqual([]);
      await capture(scenario, "stale-end");
      await sheet.getByRole("button", { name: "Close", exact: true }).click();
      await expect(sheet).toBeHidden();
      await scenario.page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: "Coach", exact: true })
        .click();
      sheet = await openDetails(scenario);
      scenario.backend.failNextClose();
      await sheet.getByRole("button", { name: "End Plan", exact: true }).click();
      await confirm.getByRole("button", { name: "End Plan", exact: true }).click();
      await expect(
        scenario.page.getByText(
          "The app did not answer, so ending could not be confirmed. Try again.",
          { exact: true },
        ),
      ).toBeVisible();
      expect(await scenario.backend.inspectActivation()).toEqual(stale);
      await capture(scenario, "failed-end");
      expect(scenario.backend.closeRequests).toHaveLength(2);
      const failedRequest = scenario.backend.closeRequests[1];
      expect(failedRequest?.params).toMatchObject({
        commandId: expect.any(String),
        planId: stale.planningPlans[0]?.plan_id,
        expectedVersion: 2,
      });
      await confirm.getByRole("button", { name: "End Plan", exact: true }).click();
      await expectPlanEnded(scenario);
      expect(scenario.backend.closeRequests).toHaveLength(3);
      expect(scenario.backend.closeRequests[2]?.params).toEqual(failedRequest?.params);
      const ended = await scenario.backend.inspectActivation();
      expect(ended.planningPlans).toEqual([
        expect.objectContaining({
          status: "closed",
          version: 3,
          close_reason: "stopped",
          close_actor: "athlete",
        }),
      ]);
      expect(ended.plans).toEqual([expect.objectContaining({ status: "ended" })]);
      expect(ended.revisions).toEqual(stale.revisions);
      expect(ended.workouts).toEqual(stale.workouts);
      await capture(scenario, "retried-end");
    } finally {
      await close(scenario);
    }
  });

  test(`completes after the final day at ${appearance.width} in ${appearance.colorScheme}`, async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, appearance);
    try {
      await scenario.backend.bumpActivePlanVersion();
      const stale = await scenario.backend.inspectActivation();
      const navigation = scenario.page.getByRole("navigation", { name: "Main navigation" });
      scenario.backend.setCivilDate("1998-01-28");
      await navigation.getByRole("button", { name: "Calendar", exact: true }).click();
      const activeWeek = scenario.page.getByText(/^Active endurance Plan · Training Week 4 of 4/u);
      await expect(activeWeek).toBeVisible();
      expect(await scenario.backend.inspectActivation()).toEqual(stale);
      await navigation.getByRole("button", { name: "Coach", exact: true }).click();
      scenario.backend.setCivilDate("1998-01-29");
      await navigation.getByRole("button", { name: "Calendar", exact: true }).click();
      await expect
        .poll(async () => (await scenario.backend.inspectActivation()).planningPlans)
        .toEqual([
          expect.objectContaining({
            status: "closed",
            version: 3,
            close_reason: "completed",
            close_actor: "system:plan-completion",
            closed_at_ms: Date.parse("1998-01-29T00:00:00.000Z"),
          }),
        ]);
      await expect(activeWeek).toHaveCount(0);
      const completed = await scenario.backend.inspectActivation();
      expect(completed.plans).toEqual([expect.objectContaining({ status: "ended" })]);
      expect(completed.revisions).toEqual(stale.revisions);
      await capture(scenario, "completed");
    } finally {
      await close(scenario);
    }
  });
}
