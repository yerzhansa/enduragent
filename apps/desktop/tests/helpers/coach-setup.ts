import { expect, type Locator, type Page } from "@playwright/test";

export type SetupPlacement = "coach" | "settings";

export interface ApiKeyEntry {
  readonly slot: string;
  readonly key: string;
  readonly provider?: string;
}

export function coachSetupCard(page: Page): Locator {
  return page.locator('[data-coach-card="setup"]');
}

export function settingsSetup(page: Page): Locator {
  return page.locator('[data-setup-host="settings"]');
}

export function ridesChip(page: Page): Locator {
  return page.locator('[data-coach-card="rides-chip"]');
}

export async function openView(page: Page, name: "Coach" | "Calendar" | "Settings"): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true })
    .click();
}

export async function expectOpenOnCoach(page: Page): Promise<void> {
  const shell = page.locator("[data-shell]");
  await expect(shell).toHaveAttribute("data-shell", "app", { timeout: 45_000 });
  await expect(shell).toHaveAttribute("data-view", "chat");
  await expect(coachSetupCard(page)).toBeVisible({ timeout: 30_000 });
}

export async function openCoachApiKeyPanel(page: Page): Promise<Locator> {
  const card = coachSetupCard(page);
  await card.getByRole("button", { name: "Choose AI", exact: true }).click();
  await expect(card.locator('[data-setup-panel="ai-picker"]')).toBeVisible();
  await card.getByRole("button", { name: "Use an API key instead", exact: true }).click();
  const panel = card.locator('[data-setup-panel="api-key"]');
  await expect(panel).toBeVisible();
  return panel;
}

export async function openSettingsApiKeyPanel(page: Page): Promise<Locator> {
  const setup = settingsSetup(page);
  await setup.locator('[data-setup-trigger="ai"]').click();
  await page.locator('[data-setup-menu="ai"] [data-lane="api-key"]').click();
  const panel = setup.locator('[data-setup-panel="api-key"]');
  await expect(panel).toBeVisible();
  return panel;
}

export async function fillApiKeyPanel(
  page: Page,
  panel: Locator,
  placement: SetupPlacement,
  entry: ApiKeyEntry,
): Promise<void> {
  if (entry.provider !== undefined) {
    await panel.locator(`#onboarding-llm-provider-${placement}`).click();
    await page.getByRole("option", { name: entry.provider, exact: true }).click();
  }
  await panel.locator(`input[data-slot="${entry.slot}"]`).fill(entry.key);
  await panel.getByRole("button", { name: "Save API key", exact: true }).click();
}

export async function connectApiKeyInCoach(page: Page, entry: ApiKeyEntry): Promise<void> {
  const panel = await openCoachApiKeyPanel(page);
  await fillApiKeyPanel(page, panel, "coach", entry);
  await expect(coachSetupCard(page).locator('[data-setup-row="ai"]')).toHaveCount(0, {
    timeout: 30_000,
  });
}

export async function connectApiKeyInSettings(page: Page, entry: ApiKeyEntry): Promise<void> {
  const panel = await openSettingsApiKeyPanel(page);
  await fillApiKeyPanel(page, panel, "settings", entry);
  await expect(panel).toHaveCount(0);
}

export async function connectApiKeyForNewChat(page: Page, entry: ApiKeyEntry): Promise<void> {
  await expect(page.locator("[data-shell]")).toHaveAttribute("data-shell", "app", {
    timeout: 45_000,
  });
  await openView(page, "Settings");
  await connectApiKeyInSettings(page, entry);
  await openView(page, "Coach");
}

export async function dropRideFile(page: Page, path: string): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const data = { items: [], files: [path], dragOperationsMask: 1 };
  try {
    for (const type of ["dragEnter", "dragOver", "drop"] as const) {
      await session.send("Input.dispatchDragEvent", { type, x: 400, y: 300, data });
    }
  } finally {
    await session.detach();
  }
}

export async function onboardWithApiKeyAndRide(
  page: Page,
  entry: ApiKeyEntry,
  ride: string,
): Promise<void> {
  await expectOpenOnCoach(page);
  await connectApiKeyInCoach(page, entry);
  await expect(coachSetupCard(page)).toHaveCount(0);
  await expect(ridesChip(page), "Coach asks for rides once the AI is connected").toBeVisible();
  await dropRideFile(page, ride);
  await expect(ridesChip(page), "the dropped ride gives Coach its training data").toHaveCount(0, {
    timeout: 30_000,
  });
  const shell = page.locator("[data-shell]");
  await expect(shell).toHaveAttribute("data-shell", "app");
  await expect(shell).toHaveAttribute("data-view", "chat");
}
