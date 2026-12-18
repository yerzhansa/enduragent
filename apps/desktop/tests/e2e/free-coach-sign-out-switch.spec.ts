import type { Page } from "@playwright/test";
import { openView, settingsSetup } from "../helpers/coach-setup.js";
import { FREE_MODEL_A } from "../helpers/fake-credits-service.js";
import { expect, test } from "../helpers/free-coach-app.js";
import {
  COPY,
  FREE_COACH_REPLY,
  OWN_AI_REPLY,
  askCoach,
  chooseFreeCoachInSettings,
  coachSection,
  filesHolding,
  finishGrant,
  freeCoachRow,
  privacyAccount,
  saveApiKey,
  signInFromCoach,
  watchCoachSectionText,
} from "../helpers/free-coach-steps.js";

test.describe.configure({ timeout: 150_000 });

async function openApiKeyFromSwitchAi(page: Page) {
  await openView(page, "Settings");
  await freeCoachRow(page).locator('[data-setup-trigger="ai"]').click();
  await page.locator('[data-setup-menu="ai"] [data-lane="api-key"]').click();
  const panel = settingsSetup(page).locator('[data-setup-panel="api-key"]');
  await expect(panel).toBeVisible();
  return panel;
}

test("with 30 credits, switching to an API key removes the Free Coach key with no Credits call, and signing in again shows 30 credits (US7.2, US7.4, SC-003)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 30);
  const key = fakes.account.key ?? "";
  const creditsCalls = fakes.credits.requests.length;

  const panel = await openApiKeyFromSwitchAi(page);
  const freeCoachRoute = await watchCoachSectionText(page, [FREE_MODEL_A]);
  await saveApiKey(panel);
  await expect(panel).toHaveCount(0, { timeout: 30_000 });
  await expect(freeCoachRow(page)).toHaveCount(0);
  await expect(coachSection(page)).toContainText("Active");
  expect(await freeCoachRoute()).toBe(0);
  await expect(privacyAccount(page)).toContainText(COPY.privacyAccount);
  expect(fakes.credits.requests).toHaveLength(creditsCalls);
  expect(await filesHolding([freeCoach.athleteHome, freeCoach.userData], key)).toEqual([]);
  await openView(page, "Coach");
  await askCoach(page, "Plan Saturday's endurance ride.", OWN_AI_REPLY);

  await chooseFreeCoachInSettings(page);
  await finishGrant(freeCoach, fakes);
  await expect(freeCoachRow(page)).toContainText(COPY.creditsLeft(30));
  expect(fakes.credits.paths().at(-1)).toBe("POST /desktop/google-grant");
  await openView(page, "Coach");
  await askCoach(page, "And a recovery spin on Sunday?", FREE_COACH_REPLY);
});

test("Sign out removes the Free Coach key from this computer and makes no Credits call (US7.1, SC-003)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 30);
  const key = fakes.account.key ?? "";
  const creditsCalls = fakes.credits.requests.length;
  await openView(page, "Settings");
  await freeCoachRow(page).getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(freeCoachRow(page)).toHaveCount(0, { timeout: 30_000 });
  await expect(privacyAccount(page)).toContainText(COPY.privacyAccount);
  await expect(coachSection(page)).toContainText("Not configured");
  await expect(coachSection(page)).not.toContainText("Free Coach");
  expect(fakes.credits.requests).toHaveLength(creditsCalls);
  expect(fakes.account.key).toBe(key);
  expect(await filesHolding([freeCoach.athleteHome, freeCoach.userData], key)).toEqual([]);
});

test("a switch whose sign-in is not finished, or that is canceled, keeps Free Coach connected (US7.3, D-014)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 30);

  await openView(page, "Settings");
  await freeCoachRow(page).locator('[data-setup-trigger="ai"]').click();
  await page.locator('[data-setup-menu="ai"] [data-lane="openrouter"]').click();
  const openRouterPanel = settingsSetup(page).locator('[data-setup-panel="openrouter"]');
  await openRouterPanel
    .getByRole("button", { name: /Sign in/u })
    .first()
    .click();
  await expect.poll(async () => (await freeCoach.openedExternalUrls()).length).toBeGreaterThan(1);
  const authorize = new URL((await freeCoach.openedExternalUrls()).at(-1) ?? "");
  const callback = new URL(authorize.searchParams.get("callback_url") ?? "");
  callback.hostname = "127.0.0.1";
  callback.searchParams.set("error", "access_denied");
  callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
  await (await fetch(callback)).arrayBuffer();
  await expect(settingsSetup(page)).toContainText("not finished");
  await expect(freeCoachRow(page)).toContainText(COPY.creditsLeft(30));

  const canceled = await openApiKeyFromSwitchAi(page);
  await canceled.getByRole("button", { name: "Cancel API key setup", exact: true }).click();
  await expect(canceled).toHaveCount(0);
  await expect(freeCoachRow(page)).toContainText(COPY.creditsLeft(30));

  await openView(page, "Coach");
  await askCoach(page, "Plan Saturday's endurance ride.", FREE_COACH_REPLY);
  expect(fakes.openRouter.chats.filter((chat) => !chat.freeCoach)).toEqual([]);
});
