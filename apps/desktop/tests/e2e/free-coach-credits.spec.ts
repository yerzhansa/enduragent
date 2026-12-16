import { openView } from "../helpers/coach-setup.js";
import { usdFor } from "../helpers/fake-credits-service.js";
import { expect, test } from "../helpers/free-coach-app.js";
import {
  COPY,
  askCoach,
  captured,
  chatNotice,
  freeCoachNotices,
  freeCoachRow,
  signInFromCoach,
} from "../helpers/free-coach-steps.js";

test.describe.configure({ timeout: 150_000 });

test("credits of 42, then 8, then 0 show in Settings and Chat, and each balance event fires once (US2.1–US2.4)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 42);

  await openView(page, "Settings");
  const row = freeCoachRow(page);
  await expect(row).toContainText(COPY.creditsLeft(42));
  for (const name of ["Buy credits", "Sign out", "Delete Enduragent account"]) {
    await expect(row.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await expect(row.getByRole("button", { name: "Change what powers your coach" })).toHaveText(
    "Switch AI",
  );
  await openView(page, "Coach");
  await askCoach(page, "How long should Saturday's ride be?");
  await expect(freeCoachNotices(page)).toHaveCount(0);

  fakes.account.setCredits(11);
  await askCoach(page, "And Sunday?");
  await expect(freeCoachNotices(page)).toHaveCount(0);
  fakes.openRouter.turns.push({ kind: "reply", costUsd: usdFor(3) });
  await askCoach(page, "Can I add a short interval set?");
  const low = chatNotice(page, "free-coach-low");
  await expect(low).toHaveText(new RegExp(COPY.low(8).replace(".", "\\.")));
  await expect(low.getByRole("button", { name: "Buy credits", exact: true })).toBeVisible();
  await expect(freeCoachNotices(page)).toHaveCount(1);

  await askCoach(page, "Should I rest on Monday?");
  await askCoach(page, "What about Tuesday?");
  await expect(chatNotice(page, "free-coach-low")).toBeVisible();
  await openView(page, "Settings");
  await expect(freeCoachRow(page)).toContainText(COPY.creditsLeft(8));
  await openView(page, "Coach");

  fakes.openRouter.turns.push({ kind: "reply", costUsd: usdFor(8) });
  await askCoach(page, "One more easy spin?");
  const out = chatNotice(page, "free-coach-out");
  await expect(out).toContainText(COPY.out);
  await expect(freeCoachNotices(page)).toHaveCount(1);
  await openView(page, "Settings");
  await expect(freeCoachRow(page)).toContainText(COPY.creditsLeft(0));

  await expect.poll(() => captured(fakes.worker, "free_credits_exhausted").length).toBe(1);
  expect(captured(fakes.worker, "free_credits_low")).toEqual([{}]);
  expect(fakes.worker.refused).toEqual([]);
});

test("a balance between two whole credits shows the lower one, never in dollars (US2.5, FR-041)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 42);
  // 1.27 USD is 8.89 credits at the test ratio, so rounding would show 9 and flooring shows 8.
  fakes.openRouter.keyReads.push({ usd: 1.27 });
  await askCoach(page, "How long should Saturday's ride be?");
  await expect(chatNotice(page, "free-coach-low")).toContainText(COPY.low(8));
  await openView(page, "Settings");
  const row = freeCoachRow(page);
  await expect(row).toContainText(COPY.creditsLeft(8));
  await expect(row).not.toContainText("$");
});
