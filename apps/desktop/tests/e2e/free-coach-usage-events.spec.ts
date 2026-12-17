import { coachSetupCard, openView } from "../helpers/coach-setup.js";
import { usdFor } from "../helpers/fake-credits-service.js";
import { expect, test } from "../helpers/free-coach-app.js";
import {
  COPY,
  aiPicker,
  askCoach,
  captured,
  chatNotice,
  connectApiKeyFromPicker,
  finishGrant,
  privacyAccount,
  signInFromCoach,
} from "../helpers/free-coach-steps.js";

test.describe.configure({ timeout: 180_000 });

const FREE_COACH_EVENTS = [
  "free_grants_paused_shown",
  "free_credits_low",
  "buy_credits_clicked",
  "free_credits_exhausted",
  "enduragent_account_erased",
] as const;

test("all five Free Coach events and the Free Coach provider reach the local usage Worker, are accepted, and carry only their catalog fields (SC-006, FR-070, FR-071)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  fakes.account.setCredits(8);
  fakes.credits.grants.push({ kind: "error", code: "grants_paused" });
  await coachSetupCard(page).getByRole("button", { name: "Choose AI", exact: true }).click();
  await aiPicker(page).getByRole("button", { name: COPY.continueWithGoogle }).click();
  await freeCoach.answerGoogle();
  const paused = page.locator('[data-free-coach-result="paused"]');
  await expect(paused).toContainText(COPY.paused);
  await paused.getByRole("button", { name: "Try again", exact: true }).click();
  await finishGrant(freeCoach, fakes);

  await chatNotice(page, "free-coach-low")
    .getByRole("button", { name: "Buy credits", exact: true })
    .click();
  await expect(chatNotice(page, "buy-credits")).toContainText(COPY.buyMessage);
  fakes.openRouter.turns.push({ kind: "reply", costUsd: usdFor(8) });
  await askCoach(page, "Plan Saturday's endurance ride.");
  const out = chatNotice(page, "free-coach-out");
  await expect(out).toContainText(COPY.out);
  await out.getByRole("button", { name: "Choose another AI", exact: true }).click();
  await connectApiKeyFromPicker(page);

  await openView(page, "Settings");
  await privacyAccount(page)
    .getByRole("button", { name: "Delete Enduragent account", exact: true })
    .click();
  await page.getByRole("button", { name: "Continue with Google", exact: true }).click();
  await freeCoach.answerGoogle();
  await expect(privacyAccount(page)).toContainText(COPY.privacyDeleted);

  await expect
    .poll(() => FREE_COACH_EVENTS.map((name) => captured(fakes.worker, name).length))
    .toEqual([1, 1, 1, 1, 1]);
  expect(captured(fakes.worker, "free_grants_paused_shown")).toEqual([{}]);
  expect(captured(fakes.worker, "free_credits_low")).toEqual([{}]);
  expect(captured(fakes.worker, "buy_credits_clicked")).toEqual([
    { placement: "low_credits_notice" },
  ]);
  expect(captured(fakes.worker, "free_credits_exhausted")).toEqual([{}]);
  expect(captured(fakes.worker, "enduragent_account_erased")).toEqual([{}]);
  expect(captured(fakes.worker, "provider_connected")).toContainEqual({
    provider: "enduragent-free",
  });
  expect(
    captured(fakes.worker, "provider_connected").filter(
      ({ provider }) => provider === "enduragent-free",
    ),
  ).toHaveLength(1);
  for (const event of fakes.worker.captured) {
    if ((FREE_COACH_EVENTS as readonly string[]).includes(event.event)) {
      expect(event.properties.surface).toBe("desktop");
    }
  }
  expect(fakes.worker.refused).toEqual([]);
});

test("with CI=1, a Free Coach run sends no usage event at all (FR-074)", async ({
  openDevice,
  fakes,
}) => {
  const device = await openDevice({ name: "ci", env: { CI: "1" } });
  const { page } = device;
  await signInFromCoach(device, fakes, 8);
  await chatNotice(page, "free-coach-low")
    .getByRole("button", { name: "Buy credits", exact: true })
    .click();
  fakes.openRouter.turns.push({ kind: "reply", costUsd: usdFor(8) });
  await askCoach(page, "Plan Saturday's endurance ride.");
  await expect(chatNotice(page, "free-coach-out")).toContainText(COPY.out);
  // Nothing arrives to wait for, so give the app's senders a moment before checking.
  await page.waitForTimeout(3_000);
  expect(fakes.worker.captured).toEqual([]);
  expect(fakes.worker.refused).toEqual([]);
});
