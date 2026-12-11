import type { Locator, Page } from "@playwright/test";
import {
  expect,
  SECOND_STUB_KEY,
  STUB_FAILURES,
  STUB_KEY,
  STUB_REPLY,
  test,
  type ModelRequest,
} from "./fixtures/open-on-coach-desktop.js";
import type { CapturedUsageEvent } from "../helpers/usage-events-worker.js";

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

async function connectKey(page: Page, provider: ProviderId, key: string): Promise<void> {
  const card = page.locator('[data-coach-card="setup"]');
  await card.getByRole("button", { name: "Choose AI", exact: true }).click();
  await card.getByRole("button", { name: "Use an API key instead", exact: true }).click();
  const panel = card.locator('[data-setup-panel="api-key"]');
  await panel.locator("#onboarding-llm-provider-coach").click();
  await page.getByRole("option", { name: PROVIDERS[provider].name, exact: true }).click();
  await panel.locator(`#credential-${provider}-coach`).fill(key);
  await panel.locator("button", { hasText: /^Save$/u }).click();
  await expect(card).toHaveCount(0, { timeout: 30_000 });
}

async function send(page: Page, text: string): Promise<void> {
  const composer = page.locator("#message");
  await composer.fill(text);
  await composer.press("Enter");
}

async function expectHeld(
  page: Page,
  provider: ProviderId,
  kind: "auth" | "billing" | "model",
  text: string,
  fixes: readonly string[],
): Promise<void> {
  const notice = keyNotice(page);
  await expect(notice, "Board 5: the key notice sits above the message box").toBeVisible({
    timeout: 30_000,
  });
  await expect(notice).toHaveAttribute("data-key-notice", kind);
  await expect(notice).toContainText(text);
  await expect(
    notice.locator(":scope > span:last-child > *"),
    "Board 5b fixes for this kind",
  ).toHaveText(fixes.map((fix) => new RegExp(`^${fix}`, "u")));
  const log = conversation(page);
  await expect(log.getByText(QUESTION, { exact: true }), "the message shows once").toHaveCount(1);
  await expect(log.getByText(HELD_CAPTION), "the message visibly waits").toBeVisible();
  await expect(
    log.getByText(`Coach AI: ${PROVIDERS[provider].name} key not working`),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry message", exact: true })).toHaveCount(0);
  await expect(page.locator('[data-coach-card="rides-chip"]')).toHaveCount(0);
  await expect(page.locator("[data-starter-prompts]"), "no Slice 6 starters").toHaveCount(0);
}

async function expectSentOnce(
  page: Page,
  requests: readonly ModelRequest[],
  usageEvents: readonly CapturedUsageEvent[],
  rejected: number,
): Promise<void> {
  const log = conversation(page);
  await expect(log.getByText(STUB_REPLY, { exact: true })).toHaveCount(1, { timeout: 30_000 });
  await expect(log.getByText(QUESTION, { exact: true })).toHaveCount(1);
  await expect(log.getByText(HELD_CAPTION)).toHaveCount(0);
  await expect(keyNotice(page)).toHaveCount(0);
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

async function openCoach(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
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
    await connectKey(openOnCoach.page, "deepseek", STUB_KEY);
    await expect(
      openOnCoach.page.locator("[data-starter-prompts]"),
      "Slice 6 starters before the first message",
    ).toBeVisible();
    openOnCoach.failRequests(({ key }) => (key === STUB_KEY ? STUB_FAILURES.rejectedKey : null));
    const fixes = ["Sign in free with OpenRouter", "Edit key"];

    await send(openOnCoach.page, QUESTION);
    await expectHeld(
      openOnCoach.page,
      "deepseek",
      "auth",
      "DeepSeek didn’t accept this key.",
      fixes,
    );
    await openOnCoach.shot("B5-key-rejected");
    expect(attempts(modelRequests, QUESTION)).toEqual({ rejected: 1, accepted: 0 });

    const page = await openOnCoach.restartCoachAndWindow();
    await expectHeld(page, "deepseek", "auth", "DeepSeek didn’t accept this key.", fixes);
    await openOnCoach.shot("B5-key-rejected-after-restart");
    expect(attempts(modelRequests, QUESTION), "nothing resent to the rejected key").toEqual({
      rejected: 1,
      accepted: 0,
    });

    await keyNotice(page).getByRole("button", { name: "Edit key", exact: true }).click();
    const panel = await openApiKeySettings(page);
    await panel.locator("#onboarding-llm-provider-settings").click();
    await page.getByRole("option", { name: "DeepSeek", exact: true }).click();
    await panel.locator("#credential-deepseek-settings").fill(SECOND_STUB_KEY);
    await panel.locator("button", { hasText: /^Save$/u }).click();

    await openCoach(page);
    await expectSentOnce(page, modelRequests, usageEvents, 1);
    await openOnCoach.shot("B5-sent-after-edit-key");
  });

  test("a sign-in started from the key notice shows its progress in the reply", async ({
    openOnCoach,
  }) => {
    const { page, authorizeLog } = openOnCoach;
    await connectKey(page, "deepseek", STUB_KEY);
    openOnCoach.failRequests(() => STUB_FAILURES.rejectedKey);
    await send(page, QUESTION);
    await expectHeld(page, "deepseek", "auth", "DeepSeek didn’t accept this key.", [
      "Sign in free with OpenRouter",
      "Edit key",
    ]);

    await keyNotice(page)
      .getByRole("button", { name: /^Sign in free with OpenRouter/u })
      .click();
    const reply = page.locator('[data-coach-card="ai-needed"]');
    await expect(reply.getByText("Waiting for browser…"), "Board 3c in the reply").toBeVisible({
      timeout: 15_000,
    });
    await expect(
      reply.getByText("Finish signing in with OpenRouter in your browser to get my reply."),
    ).toBeVisible();
    await expect(reply.getByRole("button", { name: "Cancel sign-in", exact: true })).toBeVisible();
    await expect(conversation(page).getByText(QUESTION, { exact: true })).toHaveCount(1);
    await expect
      .poll(async () => (await openOnCoach.openedExternalUrls()).length, {
        message: `one sign-in page opened (${authorizeLog})`,
      })
      .toBe(1);
    await openOnCoach.shot("B3c-signing-in-from-key-notice");

    await reply.getByRole("button", { name: "Cancel sign-in", exact: true }).click();
    await expect(reply).toHaveCount(0);
    await expect(keyNotice(page)).toHaveAttribute("data-key-notice", "auth");
    await expect(conversation(page).getByText(HELD_CAPTION)).toBeVisible();
  });

  test("a model the key can't use: Pick another model opens Settings, and a new model sends once", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests, usageEvents } = openOnCoach;
    await connectKey(page, "deepseek", STUB_KEY);
    let unavailable: string | undefined;
    openOnCoach.failRequests(({ model }) => {
      unavailable ??= model;
      return model === unavailable ? STUB_FAILURES.modelNotFound : null;
    });
    await send(page, QUESTION);
    await expectHeld(page, "deepseek", "model", "This key can’t use the chosen model.", [
      "Pick another model",
      "Edit key",
    ]);
    await openOnCoach.shot("B5b-model-unavailable");

    await keyNotice(page).getByRole("button", { name: "Pick another model", exact: true }).click();
    const panel = await openApiKeySettings(page);
    await panel.getByText("Advanced", { exact: true }).click();
    await panel.locator("#onboarding-llm-model-settings").click();
    await page
      .getByRole("option")
      .filter({ hasNotText: /^Other model/u })
      .last()
      .click();
    await panel.locator("button", { hasText: /^Save$/u }).click();

    await openCoach(page);
    await expectSentOnce(page, modelRequests, usageEvents, 1);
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
    await connectKey(page, "openai", PROVIDERS.openai.key);
    openOnCoach.failRequests(() => STUB_FAILURES.openAiNoQuota);
    const fixes = ["Sign in with ChatGPT", "Sign in free with OpenRouter", "Add API credit"];
    await send(page, QUESTION);
    await expectHeld(page, "openai", "billing", "This OpenAI key has no API credit.", fixes);
    await openOnCoach.shot("B5b-openai-billing");
    expect(attempts(modelRequests, QUESTION)).toEqual({ rejected: 1, accepted: 0 });

    await keyNotice(page).getByRole("link", { name: "Add API credit" }).click();
    await expect
      .poll(() => openOnCoach.openedExternalUrls())
      .toEqual(["https://platform.openai.com/settings/organization/billing/overview"]);
    await comeBackToWindow(page);
    await expect
      .poll(() => attempts(modelRequests, QUESTION), { message: "one recheck on return" })
      .toEqual({ rejected: 2, accepted: 0 });
    await expectHeld(page, "openai", "billing", "This OpenAI key has no API credit.", fixes);
    await comeBackToWindow(page);
    await page.waitForTimeout(1_000);
    expect(attempts(modelRequests, QUESTION), "the recheck runs once per click").toEqual({
      rejected: 2,
      accepted: 0,
    });
  });
});

test.describe("Key failure notices: Anthropic billing", () => {
  test.use({ coachLlm: { provider: "anthropic", model: PROVIDERS.anthropic.model } });

  test("Add API credit opens Anthropic billing, and coming back after a top-up sends once", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests, usageEvents } = openOnCoach;
    await connectKey(page, "anthropic", PROVIDERS.anthropic.key);
    openOnCoach.failRequests(() => STUB_FAILURES.anthropicNoCredit);
    await send(page, QUESTION);
    await expectHeld(page, "anthropic", "billing", "This Anthropic key has no API credit.", [
      "Sign in free with OpenRouter",
      "Add API credit",
    ]);
    await openOnCoach.shot("B5b-anthropic-billing");

    await keyNotice(page).getByRole("link", { name: "Add API credit" }).click();
    await expect
      .poll(() => openOnCoach.openedExternalUrls())
      .toEqual(["https://console.anthropic.com/settings/billing"]);
    openOnCoach.failRequests(null);
    await comeBackToWindow(page);
    await expectSentOnce(page, modelRequests, usageEvents, 1);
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
    await connectKey(page, "openrouter", PROVIDERS.openrouter.key);
    openOnCoach.failRequests(() => STUB_FAILURES.openRouterNoCredits);
    await send(page, QUESTION);
    await expectHeld(page, "openrouter", "billing", "This OpenRouter key has no credits.", [
      "Add credits",
    ]);
    await openOnCoach.shot("B5b-openrouter-billing");

    await keyNotice(page).getByRole("button", { name: "Add credits", exact: true }).click();
    await expect
      .poll(() => openOnCoach.openedExternalUrls())
      .toEqual(["https://openrouter.ai/settings/credits"]);
    openOnCoach.failRequests(null);
    await comeBackToWindow(page);
    await expectSentOnce(page, modelRequests, usageEvents, 1);
    await openOnCoach.shot("B5b-openrouter-sent-after-top-up");
  });
});
