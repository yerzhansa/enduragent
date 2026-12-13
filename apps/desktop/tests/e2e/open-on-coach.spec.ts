import type { Page } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import {
  expect,
  STUB_KEY,
  STUB_REPLY,
  test,
  type ModelRequest,
} from "./fixtures/open-on-coach-desktop.js";

const QUESTION = "How should I train this week?";
const REMOVABLE_QUESTION = "Actually skip this question.";
const WAITING_CAPTION = "Not sent yet · sends when you connect an AI";

function setupCard(page: Page) {
  return page.locator('[data-coach-card="setup"]');
}

async function connectStubKey(page: Page): Promise<void> {
  const card = setupCard(page);
  await card.getByRole("button", { name: "Choose AI", exact: true }).click();
  await expect(card.locator('[data-setup-panel="ai-picker"]')).toBeVisible();
  await card.getByRole("button", { name: "Use an API key instead", exact: true }).click();
  const panel = card.locator('[data-setup-panel="api-key"]');
  await expect(panel).toBeVisible();
  await panel.locator("#onboarding-llm-provider-coach").click();
  await page.getByRole("option", { name: "DeepSeek", exact: true }).click();
  await panel.locator("#credential-deepseek-coach").fill(STUB_KEY);
  await panel.locator("button", { hasText: /^Save$/u }).click();
  await expect(card.locator('[data-setup-row="ai"]')).toHaveCount(0, { timeout: 30_000 });
}

function repliesTo(requests: readonly ModelRequest[], text: string): number {
  return requests.filter((request) => request.stream && request.body.includes(text)).length;
}

test.describe("Coach opens with no setup gate", () => {
  test.use({ newChat: true });

  test("first launch lands in Coach with no gate", async ({ openOnCoach }) => {
    const { page } = openOnCoach;
    const shell = page.locator("[data-shell]");
    await expect(shell, "first launch opens the app, not a setup screen").toHaveAttribute(
      "data-shell",
      "app",
    );
    await expect(shell).toHaveAttribute("data-view", "chat");
    await expect(page.locator('[data-setup-host="gate"]')).toHaveCount(0);
    const card = setupCard(page);
    await expect(card, "the Setup card sits in the Coach timeline").toBeVisible();
    await expect(card.getByText("Connect an AI to get coach replies")).toBeVisible();
    await expect(card.getByRole("button", { name: "Choose AI", exact: true })).toBeEnabled();
    await expect(card.locator('[data-setup-row="training"]')).toBeVisible();
    await expect(page.locator("#message"), "the message box works with no AI").toBeEnabled();
    for (const name of ["Calendar", "Activity review", "Settings"]) {
      await expect(page.getByRole("button", { name, exact: true }).first()).toBeEnabled();
    }
    await openOnCoach.shot("first-launch");
  });

  test("a message typed with no AI waits in Coach and sends once an AI connects", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests } = openOnCoach;
    await expect(page.locator("[data-shell]")).toHaveAttribute("data-shell", "app");
    const composer = page.locator("#message");
    await composer.fill(QUESTION);
    await composer.press("Enter");
    const chat = newChatPage(page);
    const waiting = chat.log.getByText(WAITING_CAPTION);
    await expect(chat.athleteMessages, "the message shows in Coach").toContainText([QUESTION]);
    await expect(waiting, "the message waits in Coach").toBeVisible();
    expect(repliesTo(modelRequests, QUESTION), "no model call without an AI").toBe(0);
    await openOnCoach.shot("waiting-in-coach");

    const reply = page.locator('[data-coach-card="ai-needed"]');
    await reply.getByRole("button", { name: "More options", exact: true }).click();
    await reply.getByRole("button", { name: "Use an API key instead", exact: true }).click();
    const panel = reply.locator('[data-setup-panel="api-key"]');
    await panel.locator("#onboarding-llm-provider-reply").click();
    await page.getByRole("option", { name: "DeepSeek", exact: true }).click();
    await panel.locator("#credential-deepseek-reply").fill(STUB_KEY);
    await panel.locator("button", { hasText: /^Save$/u }).click();
    const conversation = page.getByRole("log", { name: "Coach conversation" });
    await expect(conversation.getByText(STUB_REPLY, { exact: true })).toHaveCount(1, {
      timeout: 30_000,
    });
    await expect(waiting).toHaveCount(0);
    await expect(conversation.getByText(QUESTION, { exact: true })).toHaveCount(1);
    expect(repliesTo(modelRequests, QUESTION), "the waiting message sends once").toBe(1);
    await openOnCoach.shot("sent-once");
  });

  test("a message typed with no AI can be removed before an AI connects", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests } = openOnCoach;
    await expect(page.locator("[data-shell]")).toHaveAttribute("data-shell", "app");
    const composer = page.locator("#message");
    await composer.fill(REMOVABLE_QUESTION);
    await composer.press("Enter");
    const chat = newChatPage(page);
    const waiting = chat.log.getByText(WAITING_CAPTION);
    await expect(chat.athleteMessages, "the message shows in Coach").toContainText([
      REMOVABLE_QUESTION,
    ]);
    await expect(waiting, "the message waits in Coach").toBeVisible();
    await openOnCoach.shot("waiting-before-remove");

    const remove = chat.log.getByRole("button", { name: "Remove", exact: true });
    await expect(
      remove,
      "Remove should be enabled on a waiting message before an AI is connected",
    ).toBeEnabled({ timeout: 2_000 });
    await remove.click();
    await expect(waiting, "removing the only waiting message clears it").toHaveCount(0);
    await expect(chat.athleteMessages).toHaveCount(0);
    await expect(page.locator('[data-coach-card="ai-needed"]')).toHaveCount(0);
    await expect(
      setupCard(page).getByRole("button", { name: "Choose AI", exact: true }),
      "the Setup row offers Choose AI again",
    ).toBeVisible();
    expect(
      repliesTo(modelRequests, REMOVABLE_QUESTION),
      "no model call for a removed message",
    ).toBe(0);
    await openOnCoach.shot("after-remove");
  });
});

test.describe("Coach opens with no setup gate: rides chip", () => {
  test.use({ newChat: true });

  test("disconnecting in Settings brings back only the missing row", async ({ openOnCoach }) => {
    const { page } = openOnCoach;
    const shell = page.locator("[data-shell]");
    await expect(shell).toHaveAttribute("data-shell", "app");
    await connectStubKey(page);
    await expect(page.locator('[data-coach-card="rides-chip"]')).toBeVisible();
    await openOnCoach.dropRide();
    await expect(setupCard(page)).toHaveCount(0, { timeout: 30_000 });
    await expect(page.locator('[data-coach-card="rides-chip"]')).toHaveCount(0);
    await openOnCoach.shot("both-connected");

    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await expect(shell).toHaveAttribute("data-view", "settings");
    await page.getByRole("button", { name: "Delete the DeepSeek credential" }).click();
    await page.getByRole("button", { name: "Confirm deletion of the DeepSeek credential" }).click();
    await expect(
      page.locator('[data-setup-host="settings"] [data-setup-row="ai"]'),
    ).not.toHaveAttribute("data-state", "ready", { timeout: 30_000 });
    await expect(shell, "disconnecting never brings back a gate").toHaveAttribute(
      "data-shell",
      "app",
    );

    await page.getByRole("button", { name: "Coach", exact: true }).first().click();
    await expect(shell).toHaveAttribute("data-view", "chat");
    const card = setupCard(page);
    await expect(card, "the Setup card comes back").toBeVisible();
    await expect(card.locator('[data-setup-row="ai"]')).toBeVisible();
    await expect(
      card.locator('[data-setup-row="training"]'),
      "only the missing row comes back",
    ).toHaveCount(0);
    await expect(page.locator("#message")).toBeEnabled();
    await openOnCoach.shot("ai-disconnected");
  });
});
