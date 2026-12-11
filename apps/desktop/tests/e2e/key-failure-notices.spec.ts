import type { Locator, Page } from "@playwright/test";
import {
  expect,
  SECOND_STUB_KEY,
  STUB_KEY,
  STUB_REPLY,
  test,
  type ModelRequest,
} from "./fixtures/open-on-coach-desktop.js";

const QUESTION = "Plan my week around a Saturday race.";
const HELD_CAPTION = "Not sent · waits until your AI works";
const NOTICE_TEXT = "DeepSeek didn’t accept this key.";

function conversation(page: Page): Locator {
  return page.getByRole("log", { name: "Coach conversation" });
}

function keyNotice(page: Page): Locator {
  return page.locator("[data-key-notice]");
}

function attempts(requests: readonly ModelRequest[], text: string) {
  const turns = requests.filter((request) => request.stream && request.body.includes(text));
  return {
    rejected: turns.filter((request) => request.rejected).length,
    accepted: turns.filter((request) => !request.rejected).length,
  };
}

async function connectKey(page: Page, key: string): Promise<void> {
  const card = page.locator('[data-coach-card="setup"]');
  await card.getByRole("button", { name: "Choose AI", exact: true }).click();
  await card.getByRole("button", { name: "Use an API key instead", exact: true }).click();
  const panel = card.locator('[data-setup-panel="api-key"]');
  await panel.locator("#onboarding-llm-provider-coach").click();
  await page.getByRole("option", { name: "DeepSeek", exact: true }).click();
  await panel.locator("#credential-deepseek-coach").fill(key);
  await panel.locator("button", { hasText: /^Save$/u }).click();
  await expect(card).toHaveCount(0, { timeout: 30_000 });
}

async function send(page: Page, text: string): Promise<void> {
  const composer = page.locator("#message");
  await composer.fill(text);
  await composer.press("Enter");
}

async function expectKeyProblem(page: Page): Promise<void> {
  const notice = keyNotice(page);
  await expect(notice, "Board 5: the key notice sits above the message box").toBeVisible({
    timeout: 30_000,
  });
  await expect(notice).toHaveAttribute("data-key-notice", "auth");
  await expect(notice).toContainText(NOTICE_TEXT);
  await expect(
    notice.getByRole("button", { name: /^Sign in free with OpenRouter/u }),
  ).toBeVisible();
  await expect(notice.getByRole("button", { name: "Edit key", exact: true })).toBeVisible();
  const log = conversation(page);
  await expect(log.getByText(QUESTION, { exact: true }), "the message shows once").toHaveCount(1);
  await expect(log.getByText(HELD_CAPTION), "the message visibly waits").toBeVisible();
  await expect(log.getByText("Coach AI: DeepSeek key not working")).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry message", exact: true })).toHaveCount(0);
  await expect(page.locator('[data-coach-card="rides-chip"]')).toHaveCount(0);
}

test.describe("Key failure notices (ADR-0095 Slice 4)", () => {
  test("a rejected key keeps the message waiting across a coach restart and sends it once after Edit key", async ({
    openOnCoach,
  }) => {
    const { modelRequests, usageEvents } = openOnCoach;
    await connectKey(openOnCoach.page, STUB_KEY);
    openOnCoach.rejectKey(STUB_KEY);

    await send(openOnCoach.page, QUESTION);
    await expectKeyProblem(openOnCoach.page);
    await openOnCoach.shot("B5-key-rejected");
    expect(attempts(modelRequests, QUESTION)).toEqual({ rejected: 1, accepted: 0 });

    const page = await openOnCoach.restartCoachAndWindow();
    await expectKeyProblem(page);
    await openOnCoach.shot("B5-key-rejected-after-restart");
    expect(attempts(modelRequests, QUESTION), "nothing resent to the rejected key").toEqual({
      rejected: 1,
      accepted: 0,
    });

    await keyNotice(page).getByRole("button", { name: "Edit key", exact: true }).click();
    const setup = page.locator('[data-setup-host="settings"]');
    await expect(page.locator("[data-shell]")).toHaveAttribute("data-view", "settings");
    await setup.locator('[data-setup-trigger="ai"]').click();
    await page.locator('[data-setup-menu="ai"] [data-lane="api-key"]').click();
    const panel = setup.locator('[data-setup-panel="api-key"]');
    await panel.locator("#onboarding-llm-provider-settings").click();
    await page.getByRole("option", { name: "DeepSeek", exact: true }).click();
    await panel.locator("#credential-deepseek-settings").fill(SECOND_STUB_KEY);
    await panel.locator("button", { hasText: /^Save$/u }).click();

    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Coach", exact: true })
      .click();
    const log = conversation(page);
    await expect(log.getByText(STUB_REPLY, { exact: true })).toHaveCount(1, { timeout: 30_000 });
    await expect(log.getByText(QUESTION, { exact: true })).toHaveCount(1);
    await expect(log.getByText(HELD_CAPTION)).toHaveCount(0);
    await expect(keyNotice(page)).toHaveCount(0);
    expect(attempts(modelRequests, QUESTION), "WaitingMessageNeverStuck, sent once").toEqual({
      rejected: 1,
      accepted: 1,
    });
    await expect
      .poll(() => usageEvents.filter((event) => event.event === "message_sent").length, {
        message: "OneMessageSentEvent: the rejected attempt is not counted",
        timeout: 15_000,
      })
      .toBe(1);
    await openOnCoach.shot("B5-sent-after-edit-key");
  });
});
