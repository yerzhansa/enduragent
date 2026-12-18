import type { Page } from "@playwright/test";
import { openView, settingsSetup } from "../helpers/coach-setup.js";
import { usdFor } from "../helpers/fake-credits-service.js";
import { watchFocusNeverLost } from "../helpers/focus-never-lost.js";
import { expect, test } from "../helpers/free-coach-app.js";
import {
  COPY,
  aiPicker,
  askCoach,
  captured,
  chatNotice,
  freeCoachRow,
  signInFromCoach,
} from "../helpers/free-coach-steps.js";

test.describe.configure({ timeout: 150_000 });

function settingsMessage(page: Page) {
  return settingsSetup(page).locator('[data-setup-panel="buy-credits"]');
}

async function pressBuyInSettings(page: Page): Promise<void> {
  await openView(page, "Settings");
  await freeCoachRow(page).getByRole("button", { name: "Buy credits", exact: true }).click();
  await expect(settingsMessage(page)).toContainText(COPY.buyMessage);
  await expect(
    settingsMessage(page).getByRole("button", { name: "Choose another AI", exact: true }),
  ).toBeVisible();
}

test("Buy credits in Settings, the low notice and the out-of-credits notice sends one event with its placement each, shows the message, and opens no page (US6.1, US6.2, US6.4, US6.5, D-012)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 8);
  const opened = await freeCoach.openedExternalUrls();

  await pressBuyInSettings(page);
  const rowBuy = freeCoachRow(page).getByRole("button", { name: "Buy credits", exact: true });
  await expect(rowBuy).toBeFocused();
  await expect
    .poll(() => captured(fakes.worker, "buy_credits_clicked"))
    .toEqual([{ placement: "settings" }]);
  await settingsMessage(page).getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(settingsMessage(page)).toHaveCount(0);
  await expect(rowBuy).toBeFocused();

  await openView(page, "Coach");
  const message = chatNotice(page, "buy-credits");
  const low = chatNotice(page, "free-coach-low");
  await low.getByRole("button", { name: "Buy credits", exact: true }).click();
  await expect(message).toContainText(COPY.buyMessage);
  await expect(
    message.getByRole("button", { name: "Choose another AI", exact: true }),
  ).toBeFocused();
  await expect
    .poll(() => captured(fakes.worker, "buy_credits_clicked"))
    .toEqual([{ placement: "settings" }, { placement: "low_credits_notice" }]);
  await message.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(message).toHaveCount(0);
  await expect(low.getByRole("button", { name: "Buy credits", exact: true })).toBeFocused();

  fakes.openRouter.turns.push({ kind: "reply", costUsd: usdFor(8) });
  await askCoach(page, "Plan Saturday's endurance ride.");
  await chatNotice(page, "free-coach-out")
    .getByRole("button", { name: "Buy credits", exact: true })
    .click();
  await expect(message).toContainText(COPY.buyMessage);
  await expect(
    message.getByRole("button", { name: "Choose another AI", exact: true }),
  ).toBeFocused();
  await expect
    .poll(() => captured(fakes.worker, "buy_credits_clicked"))
    .toEqual([
      { placement: "settings" },
      { placement: "low_credits_notice" },
      { placement: "exhausted_card" },
    ]);
  await message.getByRole("button", { name: "Dismiss", exact: true }).click();
  const out = chatNotice(page, "free-coach-out");
  await expect(out).toContainText(COPY.out);
  await out.getByRole("button", { name: "Buy credits", exact: true }).click();

  await message.getByRole("button", { name: "Choose another AI", exact: true }).click();
  await expect(aiPicker(page).getByText(COPY.ownAi, { exact: true })).toBeVisible();
  await expect(
    aiPicker(page).getByRole("button", { name: "Use an API key instead", exact: true }),
  ).toBeVisible();
  expect(await freeCoach.openedExternalUrls()).toEqual(opened);
  expect(fakes.worker.refused).toEqual([]);
});

test("keyboard focus: Choose another AI in Settings lands on the first own AI in the menu (B2-15)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 8);
  await pressBuyInSettings(page);
  const choose = settingsMessage(page).getByRole("button", {
    name: "Choose another AI",
    exact: true,
  });
  await choose.focus();
  await page.keyboard.press("Enter");
  const own = page.locator('[data-setup-menu="ai"] [data-own-ai]').first();
  await expect(own).toBeVisible();
  const stop = await watchFocusNeverLost(page);
  await expect(own, "the first own AI takes focus, not the menu list").toBeFocused();
  await page.waitForTimeout(300);
  await expect(own, "and keeps it").toBeFocused();
  expect(await stop(), "focus never drops to <body> once the menu is open").toEqual([]);
});

test("with usage data off, Buy credits sends no event and shows the same message (US6.3)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 30);
  const opened = await freeCoach.openedExternalUrls();
  await openView(page, "Settings");
  const sharing = page
    .getByRole("region", { name: "Privacy" })
    .getByRole("switch", { name: "Share usage data" });
  await sharing.click();
  await expect(sharing).not.toBeChecked();

  await pressBuyInSettings(page);
  await settingsMessage(page).getByRole("button", { name: "Dismiss", exact: true }).click();
  await sharing.click();
  await expect(sharing).toBeChecked();
  await pressBuyInSettings(page);
  await expect
    .poll(() => captured(fakes.worker, "buy_credits_clicked"))
    .toEqual([{ placement: "settings" }]);
  expect(await freeCoach.openedExternalUrls()).toEqual(opened);
});
