import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { close, launch, type Playwright, type Scenario } from "./calendar-app.js";
import type { PlanCreationBackend } from "./plan-creation-backend.js";
import { recordScreencast } from "./screencast.js";

export const TODAY = "1998-01-05";

export interface FlowScenario extends Scenario {
  finish(): Promise<void>;
}

export async function launchFlow(
  playwright: Playwright,
  testInfo: TestInfo,
  prepare: (backend: PlanCreationBackend, databasePath: string) => Promise<void> = async () =>
    undefined,
  extraEnv?: Readonly<Record<string, string>>,
  options: Omit<NonNullable<Parameters<typeof launch>[3]>, "extraEnv"> = {},
): Promise<FlowScenario> {
  const scenario = await launch(
    playwright,
    async (backend, _calendar, databasePath) => {
      await prepare(backend, databasePath);
      return TODAY;
    },
    "light",
    extraEnv === undefined ? options : { ...options, extraEnv },
  );
  const stopVideo = await recordScreencast(scenario.page.context(), scenario.page, {
    testInfo: { retry: testInfo.retry },
  });
  return Object.assign(scenario, {
    async finish() {
      try {
        await stopVideo(testInfo.outputPath("video.webm")).catch(() => undefined);
      } finally {
        await close(scenario);
      }
    },
  });
}

export function coachPage(page: Page): Locator {
  return page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true });
}

export async function startCreation(page: Page): Promise<void> {
  await coachPage(page).click();
  await page.locator("#message").fill("/plan");
  await page.locator("#message").press("Enter");
  await expect(
    stepCard(page, "goal").getByRole("heading", { name: /What are you training for\?/u }),
    "Plan creation opens on the three-input Goal step",
  ).toBeVisible();
}

export function stepCard(page: Page, step: "goal" | "week" | "limits"): Locator {
  return page.locator(`[data-parity="step.${step}"]`);
}

export function draftCard(page: Page): Locator {
  return page.locator('[data-parity="draft.card"]');
}

export function answers(page: Page): Locator {
  return page.getByRole("article", { name: "Your answers" });
}

export function answeredRow(page: Page, name: "goal" | "week"): Locator {
  return page.locator(`[data-parity="step.answered.${name}"]`);
}

export async function pickFocus(
  page: Page,
  focus: "Raise FTP" | "Endurance" | "Climbing" | "General fitness",
  weeks?: "8 weeks" | "12 weeks",
): Promise<void> {
  const goal = stepCard(page, "goal");
  if (weeks !== undefined)
    await goal
      .getByRole("radiogroup", { name: "Plan length" })
      .getByRole("radio", { name: weeks, exact: true })
      .click();
  await goal.getByRole("button", { name: new RegExp(`^${focus}`, "u") }).click();
}

export async function acceptHistoryWeek(page: Page): Promise<void> {
  await stepCard(page, "week").getByRole("button", { name: "Looks right", exact: true }).click();
  await expect(stepCard(page, "limits")).toBeVisible();
}

export async function skipLimits(page: Page): Promise<void> {
  await stepCard(page, "limits").getByRole("button", { name: "Skip", exact: true }).click();
  await expect(draftCard(page)).toBeVisible();
}

export function draftChip(page: Page, name: RegExp): Locator {
  return draftCard(page).getByRole("group", { name: "Edit the Draft" }).getByRole("button", {
    name,
  });
}

export async function openChip(page: Page, name: RegExp): Promise<Locator> {
  await draftChip(page, name).click();
  const popover = page.getByRole("dialog");
  await expect(popover).toBeVisible();
  return popover;
}

export async function closePopover(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

export async function activate(page: Page): Promise<void> {
  await draftCard(page).getByRole("button", { name: "Activate Plan", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /^Activate (?:new )?Plan$/u }).click();
}

export async function cardVersion(backend: PlanCreationBackend): Promise<number> {
  return (await backend.card())?.version ?? 0;
}
