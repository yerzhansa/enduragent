import { coachSetupCard, openView, settingsSetup } from "../helpers/coach-setup.js";
import { expect, test } from "../helpers/free-coach-app.js";
import {
  COPY,
  FREE_COACH_REPLY,
  OWN_AI_REPLY,
  aiPicker,
  askCoach,
  captured,
  chooseFreeCoachInSettings,
  connectApiKeyInSettings,
  freeCoachRow,
  signInFromCoach,
} from "../helpers/free-coach-steps.js";

test.describe.configure({ timeout: 150_000 });

test("free credits are paused for new accounts: the AI choice says so, and a paused answer opens Or use your own AI with no key stored (US5.1, US5.2, D-002)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  fakes.credits.catalog = { ...fakes.credits.catalog, freeGrants: "paused" };
  await coachSetupCard(page).getByRole("button", { name: "Choose AI", exact: true }).click();
  const picker = aiPicker(page);
  const freeCoachButton = picker.getByRole("button", { name: COPY.continueWithGoogle });
  await expect(picker.getByRole("button").first()).toHaveText(COPY.continueWithGoogle);
  await expect(picker).toContainText(COPY.pausedSubtitle);
  await expect(freeCoachButton).toBeEnabled();

  fakes.credits.grants.push({ kind: "error", code: "grants_paused" });
  await freeCoachButton.click();
  await freeCoach.answerGoogle();
  await expect(page.locator('[data-free-coach-result="paused"]')).toContainText(COPY.paused);
  await expect(aiPicker(page).getByText(COPY.ownAi, { exact: true })).toBeVisible();
  await expect(
    aiPicker(page).getByRole("button", { name: "Use an API key instead", exact: true }),
  ).toBeVisible();
  expect(fakes.account.key).toBeNull();
  expect(fakes.openRouter.keyReadCount()).toBe(0);
  await expect.poll(() => captured(fakes.worker, "free_grants_paused_shown")).toEqual([{}]);
  expect(captured(fakes.worker, "provider_connected")).toEqual([]);
});

test("free credits are paused for new accounts, and an account that has credits still signs in with Chat and Settings as before (US5.1, US5.3)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  fakes.credits.catalog = { ...fakes.credits.catalog, freeGrants: "paused" };
  fakes.account.started = true;
  await signInFromCoach(freeCoach, fakes, 30);
  expect(fakes.credits.paths()).toEqual(["GET /desktop/catalog", "POST /desktop/google-grant"]);

  await askCoach(page, "Plan Saturday's endurance ride.", FREE_COACH_REPLY);
  await openView(page, "Settings");
  const row = freeCoachRow(page);
  await expect(row).toContainText(COPY.creditsLeft(30));
  await expect(row).not.toContainText(COPY.pausedSubtitle);
  await expect(row.getByRole("button", { name: "Buy credits", exact: true })).toBeEnabled();
  expect(captured(fakes.worker, "free_grants_paused_shown")).toEqual([]);
});

test("free credits are paused for new accounts: from the Settings menu with an API key lane, the answer shows in place and the lane keeps replying (CL-012)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await connectApiKeyInSettings(page);
  await openView(page, "Coach");
  await askCoach(page, "Plan Saturday's endurance ride.", OWN_AI_REPLY);

  fakes.credits.grants.push({ kind: "error", code: "grants_paused" });
  await chooseFreeCoachInSettings(page);
  await freeCoach.answerGoogle();
  const setup = settingsSetup(page);
  await expect(setup.locator('[data-free-coach-result="paused"]')).toContainText(COPY.paused);
  await expect(page.locator('[data-setup-panel="ai-picker"]')).toHaveCount(0);
  await expect(page.locator('[data-setup-menu="ai"]')).toHaveCount(0);
  expect(fakes.account.key).toBeNull();
  await expect.poll(() => captured(fakes.worker, "free_grants_paused_shown")).toEqual([{}]);

  await openView(page, "Coach");
  await askCoach(page, "And a recovery spin on Sunday?", OWN_AI_REPLY);
  expect(fakes.openRouter.freeCoachTurns()).toHaveLength(0);
});
