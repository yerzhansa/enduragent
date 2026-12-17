import type { Locator, Page } from "@playwright/test";
import { coachSetupCard, openView, settingsSetup } from "../helpers/coach-setup.js";
import { expect, test } from "../helpers/free-coach-app.js";
import { COPY, freeCoachRow, signInFromCoach } from "../helpers/free-coach-steps.js";

test.describe.configure({ timeout: 150_000 });

interface FocusSample {
  readonly at: number;
  readonly body: boolean;
}

async function recordFocus(page: Page): Promise<void> {
  await page.evaluate(() => {
    const samples: FocusSample[] = [];
    Object.assign(globalThis, { focusSamples: samples });
    const sample = (): void => {
      const active = document.activeElement;
      samples.push({ at: performance.now(), body: active === null || active === document.body });
      if (samples.length < 5_000) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

async function longestOnBody(page: Page): Promise<number> {
  return page.evaluate(() => {
    const samples = (globalThis as { focusSamples?: FocusSample[] }).focusSamples ?? [];
    let longest = 0;
    let since: number | null = null;
    for (const { at, body } of samples) {
      if (body) since ??= at;
      else since = null;
      if (since !== null) longest = Math.max(longest, at - since);
    }
    return longest;
  });
}

async function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) return "body";
    const trigger = active.matches('[data-setup-trigger="ai"]') ? "ai-trigger " : "";
    const disabled = (active as HTMLButtonElement).disabled ? " (disabled)" : "";
    return `${trigger}${active.tagName.toLowerCase()}:${active.textContent?.trim() ?? ""}${disabled}`;
  });
}

async function pressWithKeyboard(page: Page, button: Locator): Promise<void> {
  await button.focus();
  await recordFocus(page);
  await page.keyboard.press("Enter");
}

async function expectFocusBackOnSetupTrigger(page: Page): Promise<void> {
  await expect(freeCoachRow(page)).toHaveCount(0, { timeout: 30_000 });
  await expect
    .poll(() => focused(page), { timeout: 10_000 })
    .toMatch(/^ai-trigger button:[^()]*$/u);
  expect(await longestOnBody(page)).toBeLessThan(250);
}

test("focus moves to Cancel sign-in when Continue with Google starts the wait in the Setup card picker (B2-02)", async ({
  freeCoach,
}) => {
  const { page } = freeCoach;
  const card = coachSetupCard(page);
  await card.getByRole("button", { name: "Choose AI", exact: true }).click();
  const picker = card.locator('[data-setup-panel="ai-picker"]');
  await expect(picker).toBeVisible();

  await pressWithKeyboard(page, picker.getByRole("button", { name: COPY.continueWithGoogle }));

  await expect.poll(() => focused(page), { timeout: 10_000 }).toBe("button:Cancel sign-in");
  expect(await longestOnBody(page)).toBeLessThan(250);
});

test("after Sign out in Settings, focus returns to the AI trigger and never rests on the page body", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 30);
  await openView(page, "Settings");

  await pressWithKeyboard(
    page,
    freeCoachRow(page).getByRole("button", { name: "Sign out", exact: true }),
  );

  await expectFocusBackOnSetupTrigger(page);
});

test("after an erase from the Settings row, focus returns to the AI trigger and never rests on the page body", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 30);
  fakes.account.mintKey();
  await openView(page, "Settings");
  await freeCoachRow(page)
    .getByRole("button", { name: "Delete Enduragent account", exact: true })
    .click();

  await pressWithKeyboard(
    page,
    settingsSetup(page).getByRole("button", { name: "Delete account", exact: true }),
  );
  await expect(settingsSetup(page)).toContainText(COPY.deleteGoogleWait);
  await freeCoach.answerGoogle();

  await expectFocusBackOnSetupTrigger(page);
});
