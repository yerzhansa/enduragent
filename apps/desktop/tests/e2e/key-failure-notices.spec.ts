import type { Locator, Page } from "@playwright/test";
import { connectApiKeyForNewChat, openView } from "../helpers/coach-setup.js";
import { newChatPage, type NewChatPage } from "../helpers/new-chat-page.js";
import type { CapturedUsageEvent } from "../helpers/usage-events-worker.js";
import {
  expect,
  SECOND_STUB_KEY,
  STUB_FAILURES,
  STUB_KEY,
  STUB_REPLY,
  test,
  type ModelRequest,
} from "./fixtures/open-on-coach-desktop.js";

const QUESTION = "Plan my week around a Saturday race.";
const HELD_CAPTION = "Not sent · waits until your AI works";

const PROVIDERS = {
  deepseek: { name: "DeepSeek", model: "deepseek-v4-flash", key: STUB_KEY },
  openai: { name: "OpenAI", model: "gpt-6.2-sol", key: STUB_KEY },
  anthropic: {
    name: "Anthropic",
    model: "claude-sonnet-5-5",
    key: `sk-ant-api03-${"0".repeat(32)}`,
  },
  openrouter: {
    name: "OpenRouter",
    model: "deepseek/deepseek-v4.1-flash-1017",
    key: `sk-or-v1-${"0".repeat(64)}`,
  },
} as const;
type ProviderId = keyof typeof PROVIDERS;

function attempts(requests: readonly ModelRequest[], text: string) {
  const turns = requests.filter((request) => request.stream && request.body.includes(text));
  return {
    rejected: turns.filter((request) => request.rejected).length,
    accepted: turns.filter((request) => !request.rejected).length,
  };
}

const connectKey = (page: Page, slot: ProviderId, key: string): Promise<void> =>
  connectApiKeyForNewChat(page, { provider: PROVIDERS[slot].name, slot, key });

async function expectHeld(
  chat: NewChatPage,
  text: string,
  fixes: readonly string[],
): Promise<void> {
  const { notice, log } = chat;
  await expect(notice, "Board 5: the key notice sits above the message box").toContainText(text, {
    timeout: 30_000,
  });
  await expect(notice).toHaveAttribute("data-chat-notice", "key");
  const fix = notice.getByRole("button", { name: /^(?!ChatGPT plans|Claude plans)/u });
  await expect(fix.or(notice.getByRole("link")), "Board 5b fixes for this kind").toHaveText([
    ...fixes,
  ]);
  await expect(chat.athleteMessages, "the message shows once").toContainText([QUESTION]);
  await expect(log.getByText(HELD_CAPTION), "the message visibly waits").toBeVisible();
  await expect(chat.retry).toHaveCount(0);
  await expect(log.getByText("Try asking"), "no Slice 6 starters").toHaveCount(0);
}

async function expectSentOnce(
  chat: NewChatPage,
  requests: readonly ModelRequest[],
  usageEvents: readonly CapturedUsageEvent[],
  rejected: number,
): Promise<void> {
  await expect(chat.coachMessages).toContainText([STUB_REPLY], { timeout: 30_000 });
  await expect(chat.athleteMessages).toHaveCount(1);
  await expect(chat.log.getByText(HELD_CAPTION)).toHaveCount(0);
  await expect(chat.notice).toHaveCount(0);
  expect(attempts(requests, QUESTION), "WaitingMessageNeverStuck, sent once").toEqual({
    rejected,
    accepted: 1,
  });
  await expect
    .poll(() => usageEvents.filter((event) => event.event === "message_sent").length, {
      message: "OneMessageSentEvent: the failed attempts are not counted",
      timeout: 15_000,
    })
    .toBe(1);
}

async function comeBackToWindow(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

async function openApiKeySettings(page: Page): Promise<Locator> {
  const setup = page.locator('[data-setup-host="settings"]');
  await expect(page.locator("[data-shell]")).toHaveAttribute("data-view", "settings");
  await setup.locator('[data-setup-trigger="ai"]').click();
  await page.locator('[data-setup-menu="ai"] [data-lane="api-key"]').click();
  return setup.locator('[data-setup-panel="api-key"]');
}

test.describe("Key failure notices (ADR-0095 Slice 4)", () => {
  test("a rejected key keeps the message waiting across a coach restart and sends it once after Edit key", async ({
    openOnCoach,
  }) => {
    const { modelRequests, usageEvents } = openOnCoach;
    const before = newChatPage(openOnCoach.page);
    await connectKey(openOnCoach.page, "deepseek", STUB_KEY);
    await expect(
      before.log.getByText("Try asking"),
      "Slice 6 starters before the first message",
    ).toBeVisible();
    openOnCoach.failRequests(({ key }) => (key === STUB_KEY ? STUB_FAILURES.rejectedKey : null));
    const text = "DeepSeek didn’t accept this key.";
    const fixes = ["Sign in free with OpenRouter", "Edit key"];

    await before.say(QUESTION);
    await expectHeld(before, text, fixes);
    await openOnCoach.shot("B5-key-rejected");
    expect(attempts(modelRequests, QUESTION)).toEqual({ rejected: 1, accepted: 0 });

    const page = await openOnCoach.restartCoachAndWindow();
    const chat = newChatPage(page);
    await expectHeld(chat, text, fixes);
    await openOnCoach.shot("B5-key-rejected-after-restart");
    const { rejected } = attempts(modelRequests, QUESTION);

    await chat.notice.getByRole("button", { name: "Edit key", exact: true }).click();
    const panel = await openApiKeySettings(page);
    await panel.locator("#onboarding-llm-provider-settings").click();
    await page.getByRole("option", { name: "DeepSeek", exact: true }).click();
    await panel.locator("#credential-deepseek-settings").fill(SECOND_STUB_KEY);
    await panel.locator("button", { hasText: /^Save$/u }).click();

    await openView(page, "Coach");
    await expectSentOnce(chat, modelRequests, usageEvents, rejected);
    await openOnCoach.shot("B5-sent-after-edit-key");
  });

  test("a model the key can't use: Pick another model opens Settings, and a new model sends once", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests, usageEvents } = openOnCoach;
    const chat = newChatPage(page);
    await connectKey(page, "deepseek", STUB_KEY);
    let unavailable: string | undefined;
    openOnCoach.failRequests(({ model }) => {
      unavailable ??= model;
      return model === unavailable ? STUB_FAILURES.modelNotFound : null;
    });
    await chat.say(QUESTION);
    await expectHeld(chat, "The chosen model isn’t available.", ["Pick another model"]);
    await openOnCoach.shot("B5b-model-unavailable");

    await chat.notice.getByRole("button", { name: "Pick another model", exact: true }).click();
    const panel = await openApiKeySettings(page);
    await panel.getByText("Advanced", { exact: true }).click();
    await panel.locator("#onboarding-llm-model-settings").click();
    await page
      .getByRole("option")
      .filter({ hasNotText: /^Other model/u })
      .last()
      .click();
    await panel.locator("button", { hasText: /^Save$/u }).click();

    await openView(page, "Coach");
    await expectSentOnce(chat, modelRequests, usageEvents, 1);
    expect(modelRequests.filter((request) => !request.rejected).at(-1)?.model).not.toBe(
      unavailable,
    );
    await openOnCoach.shot("B5b-model-sent-after-pick");
  });
});

test.describe("Key failure notices: OpenAI billing", () => {
  test.use({ coachLlm: { provider: "openai", model: PROVIDERS.openai.model } });

  test("Add API credit opens OpenAI billing, and coming back checks the message again", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests } = openOnCoach;
    const chat = newChatPage(page);
    await connectKey(page, "openai", PROVIDERS.openai.key);
    openOnCoach.failRequests(() => STUB_FAILURES.openAiNoQuota);
    const text = "This OpenAI key has no API credit.";
    const fixes = ["Sign in with ChatGPT", "Sign in free with OpenRouter", "Add API credit"];
    await chat.say(QUESTION);
    await expectHeld(chat, text, fixes);
    await openOnCoach.shot("B5b-openai-billing");
    const sent = attempts(modelRequests, QUESTION);
    const refused = modelRequests.filter((request) => request.rejected).length;

    await chat.notice.getByRole("link", { name: "Add API credit" }).click();
    await expect
      .poll(() => openOnCoach.openedExternalUrls())
      .toEqual(["https://platform.openai.com/settings/organization/billing/overview"]);
    await comeBackToWindow(page);
    await expect
      .poll(() => modelRequests.filter((request) => request.rejected).length, {
        message: "one small test request on return",
      })
      .toBe(refused + 1);
    expect(modelRequests.at(-1)?.stream, "the test request is not a reply").toBe(false);
    await expectHeld(chat, text, fixes);
    expect(attempts(modelRequests, QUESTION), "the message is not sent again").toEqual(sent);
  });
});

test.describe("Key failure notices: Anthropic billing", () => {
  test.use({
    coachLlm: { provider: "anthropic", model: PROVIDERS.anthropic.model },
  });

  test("Add API credit opens Anthropic billing, and coming back after a top-up sends once", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests, usageEvents } = openOnCoach;
    const chat = newChatPage(page);
    await connectKey(page, "anthropic", PROVIDERS.anthropic.key);
    openOnCoach.failRequests(() => STUB_FAILURES.anthropicNoCredit);
    await chat.say(QUESTION);
    await expectHeld(chat, "This Anthropic key has no API credit.", [
      "Sign in free with OpenRouter",
      "Add API credit",
    ]);
    await openOnCoach.shot("B5b-anthropic-billing");

    await chat.notice.getByRole("link", { name: "Add API credit" }).click();
    await expect
      .poll(() => openOnCoach.openedExternalUrls())
      .toEqual(["https://console.anthropic.com/settings/billing"]);
    openOnCoach.failRequests(null);
    await comeBackToWindow(page);
    await expectSentOnce(chat, modelRequests, usageEvents, 1);
    await openOnCoach.shot("B5b-anthropic-sent-after-top-up");
  });
});

test.describe("Key failure notices: OpenRouter billing with an unreadable credit status", () => {
  test.use({
    coachLlm: { provider: "openrouter", model: PROVIDERS.openrouter.model },
    openRouterCredit: "unknown",
  });

  test("Add credits opens OpenRouter credits, and coming back after a top-up sends once", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests, usageEvents } = openOnCoach;
    const chat = newChatPage(page);
    await connectKey(page, "openrouter", PROVIDERS.openrouter.key);
    openOnCoach.failRequests(() => STUB_FAILURES.openRouterNoCredits);
    await chat.say(QUESTION);
    await expectHeld(chat, "This OpenRouter key has no credits.", ["Add credits"]);
    await openOnCoach.shot("B5b-openrouter-billing");

    await chat.notice.getByRole("button", { name: "Add credits", exact: true }).click();
    await expect
      .poll(() => openOnCoach.openedExternalUrls())
      .toEqual(["https://openrouter.ai/settings/credits"]);
    openOnCoach.failRequests(null);
    await comeBackToWindow(page);
    await expectSentOnce(chat, modelRequests, usageEvents, 1);
    await openOnCoach.shot("B5b-openrouter-sent-after-top-up");
  });
});

test.describe("The sign-in from the key notice", () => {
  test("a sign-in started from the key notice shows its progress in the reply", async ({
    openOnCoach,
  }) => {
    const { page, authorizeLog } = openOnCoach;
    const chat = newChatPage(page);
    await connectKey(page, "deepseek", STUB_KEY);
    openOnCoach.failRequests(() => STUB_FAILURES.rejectedKey);
    await chat.say(QUESTION);
    await expectHeld(chat, "DeepSeek didn’t accept this key.", [
      "Sign in free with OpenRouter",
      "Edit key",
    ]);
    const line = chat.log.locator('[data-coach-card-receipt="setup-ai"]');
    await expect(line).toHaveText("Coach AI: DeepSeek key not working");
    await expect(line).toHaveAttribute("data-receipt-state", "key-failed");
    await expect(page.locator('[data-coach-card="rides-chip"]')).toHaveCount(0);
    await expect(page.locator("[data-starter-prompts]"), "no Slice 6 starters").toHaveCount(0);

    await chat.notice.getByRole("button", { name: /^Sign in free with OpenRouter/u }).click();
    const reply = page.locator('[data-coach-card="ai-needed"]');
    await expect(reply.getByText("Waiting for browser…"), "Board 3c in the reply").toBeVisible({
      timeout: 15_000,
    });
    await expect(
      reply.getByText("Finish signing in with OpenRouter in your browser to get my reply."),
    ).toBeVisible();
    await expect(reply.getByRole("button", { name: "Cancel sign-in", exact: true })).toBeVisible();
    await expect(chat.athleteMessages).toHaveCount(1);
    await expect
      .poll(async () => (await openOnCoach.openedExternalUrls()).length, {
        message: `one sign-in page opened (${authorizeLog})`,
      })
      .toBe(1);
    await openOnCoach.shot("B3c-signing-in-from-key-notice");

    await reply.getByRole("button", { name: "Cancel sign-in", exact: true }).click();
    await expect(reply).toHaveCount(0);
    await expect(chat.notice).toHaveAttribute("data-chat-notice", "key");
    await expect(chat.notice).toContainText("DeepSeek didn’t accept this key.");
    await expect(chat.log.getByText(HELD_CAPTION)).toBeVisible();
  });
});
