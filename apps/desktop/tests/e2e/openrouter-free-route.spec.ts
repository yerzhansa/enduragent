import type { Locator, Page } from "@playwright/test";
import {
  expect,
  STUB_FAILURES,
  STUB_REPLY,
  test,
  type ModelRequest,
  type StubFailure,
} from "./fixtures/open-on-coach-desktop.js";
import type { CapturedUsageEvent } from "../helpers/usage-events-worker.js";

const QUESTION = "How should I train this week?";
const FOLLOW_UP = "And what about the weekend?";
const RECONNECTED = "Should I rest tomorrow?";
const PAID_MODEL = "deepseek/deepseek-v4.1-flash-1017";
const OPENROUTER_KEY = `sk-or-v1-${"0".repeat(64)}`;
const CHOICE_CAPTION = "Not sent yet · waits for your choice below";
const IN_USE = "Using OpenRouter’s free model, which has a limited number of free requests a day.";
const BLOCKED = "OpenRouter’s privacy settings block its free models.";
const DATA_POLICY: StubFailure = {
  status: 404,
  body: {
    error: {
      message:
        "No endpoints found matching your data policy (Free model publication). Configure: https://openrouter.ai/settings/privacy",
      code: 404,
    },
  },
};

function isFreeModel(model: string): boolean {
  return model === "openrouter/free" || model.endsWith(":free");
}

function conversation(page: Page): Locator {
  return page.getByRole("log", { name: "Coach conversation" });
}

function offerCard(page: Page): Locator {
  return page.locator('[data-coach-card="free-model-offer"]');
}

function freeNotice(page: Page, kind: "in-use" | "blocked"): Locator {
  return kind === "in-use"
    ? page.locator('[data-chat-notice="free-model"]')
    : page.locator('[data-chat-notice="stopped"]').filter({ hasText: BLOCKED });
}

async function connectOpenRouterKey(page: Page): Promise<void> {
  const card = page.locator('[data-coach-card="setup"]');
  await card.getByRole("button", { name: "Choose AI", exact: true }).click();
  await card.getByRole("button", { name: "Use an API key instead", exact: true }).click();
  const panel = card.locator('[data-setup-panel="api-key"]');
  await panel.locator("#onboarding-llm-provider-coach").click();
  await page.getByRole("option", { name: "OpenRouter", exact: true }).click();
  await panel.locator("#credential-openrouter-coach").fill(OPENROUTER_KEY);
  await panel.locator("button", { hasText: /^Save$/u }).click();
  await expect(card).toHaveCount(0, { timeout: 30_000 });
}

async function send(page: Page, text: string): Promise<void> {
  const composer = page.locator("#message");
  await composer.fill(text);
  await composer.press("Enter");
}

async function comeBackToWindow(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

function accepted(requests: readonly ModelRequest[], text: string): string[] {
  return requests
    .filter((request) => request.stream && !request.rejected && request.body.includes(text))
    .map((request) => request.model);
}

function eventCount(events: readonly CapturedUsageEvent[], name: string): number {
  return events.filter((event) => event.event === name).length;
}

async function expectOffer(
  page: Page,
  title: string,
  receipt: string,
  usageEvents: readonly CapturedUsageEvent[],
): Promise<void> {
  const card = offerCard(page);
  await expect(card, "Board 4A: the Coach card offers the free model").toBeVisible({
    timeout: 30_000,
  });
  await expect(card).toContainText("Coach AI · OpenRouter");
  await expect(card.getByRole("heading", { name: title })).toBeVisible();
  await expect(card).toContainText(
    "Start with OpenRouter’s free model now, or add credits for stronger replies.",
  );
  await expect(card.getByRole("button", { name: "Use the free model", exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: /^Add credits/u })).toBeVisible();
  const log = conversation(page);
  await expect(log.getByText(QUESTION, { exact: true })).toHaveCount(1);
  await expect(log.getByText(CHOICE_CAPTION)).toBeVisible();
  await expect(log.getByText(receipt)).toBeVisible();
  await expect(
    page.locator('[data-chat-notice="key"]'),
    "no key notice next to the offer",
  ).toHaveCount(0);
  await expect(page.locator('[data-coach-card="rides-chip"]')).toHaveCount(0);
  await expect
    .poll(() => eventCount(usageEvents, "free_model_offered"), { timeout: 15_000 })
    .toBeGreaterThanOrEqual(1);
}

async function useFreeModel(page: Page, requests: readonly ModelRequest[]): Promise<void> {
  await offerCard(page).getByRole("button", { name: "Use the free model", exact: true }).click();
  const log = conversation(page);
  await expect(log.getByText(STUB_REPLY, { exact: true })).toHaveCount(1, { timeout: 30_000 });
  await expect(offerCard(page)).toHaveCount(0);
  await expect(log.getByText(CHOICE_CAPTION)).toHaveCount(0);
  expect(
    accepted(requests, QUESTION),
    "FreeModelOnlyByChoice: sent once, on the free route",
  ).toEqual(["openrouter/free"]);
  const notice = freeNotice(page, "in-use");
  await expect(notice, "Board 4B: one quiet notice above the message box").toBeVisible();
  await expect(notice).toContainText(IN_USE);
  await expect(notice.getByRole("button", { name: /^Add credits/u })).toBeVisible();
}

test.describe("OpenRouter free route: never-paid account (ADR-0095 Slice 5)", () => {
  test.use({
    newChat: true,
    coachLlm: { provider: "openrouter", model: PAID_MODEL },
    openRouterCredit: "never-paid",
  });

  test("offers the free model, sends on it only after the choice, and keeps it after a restart", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests, usageEvents } = openOnCoach;
    await connectOpenRouterKey(page);
    openOnCoach.failRequests(({ model }) =>
      isFreeModel(model) ? null : STUB_FAILURES.openRouterNoCredits,
    );
    await send(page, QUESTION);
    await expectOffer(
      page,
      "Your OpenRouter account has no credits yet",
      "Coach AI: OpenRouter, no credits yet",
      usageEvents,
    );
    expect(accepted(modelRequests, QUESTION), "no free reply before the choice").toEqual([]);
    await openOnCoach.shot("B4a-free-offer");

    await useFreeModel(page, modelRequests);
    await expect
      .poll(() => eventCount(usageEvents, "free_model_used"), { timeout: 15_000 })
      .toBe(1);
    await openOnCoach.shot("B4b-free-in-use");

    const restarted = await openOnCoach.restartCoachAndWindow();
    await expect(freeNotice(restarted, "in-use"), "the choice survives a restart").toBeVisible({
      timeout: 30_000,
    });
    await send(restarted, FOLLOW_UP);
    await expect(conversation(restarted).getByText(STUB_REPLY, { exact: true })).toHaveCount(2, {
      timeout: 30_000,
    });
    expect(accepted(modelRequests, FOLLOW_UP)).toEqual(["openrouter/free"]);
    await expect(offerCard(restarted)).toHaveCount(0);

    await restarted.getByRole("button", { name: "Settings", exact: true }).first().click();
    await restarted.getByRole("button", { name: "Delete the OpenRouter credential" }).click();
    await restarted
      .getByRole("button", { name: "Confirm deletion of the OpenRouter credential" })
      .click();
    await restarted.getByRole("button", { name: "Coach", exact: true }).first().click();
    await expect(freeNotice(restarted, "in-use"), "a disconnect ends the free model").toHaveCount(
      0,
    );
    await connectOpenRouterKey(restarted);
    await send(restarted, RECONNECTED);
    await expect(offerCard(restarted), "the same key signed in again is asked again").toBeVisible({
      timeout: 30_000,
    });
    expect(accepted(modelRequests, RECONNECTED)).toEqual([]);
  });

  test("names OpenRouter's privacy setting when it blocks the free model, then Retry sends", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests } = openOnCoach;
    await connectOpenRouterKey(page);
    openOnCoach.failRequests(({ model }) =>
      isFreeModel(model) ? DATA_POLICY : STUB_FAILURES.openRouterNoCredits,
    );
    await send(page, QUESTION);
    await expect(offerCard(page)).toBeVisible({ timeout: 30_000 });
    await offerCard(page).getByRole("button", { name: "Use the free model", exact: true }).click();

    const notice = freeNotice(page, "blocked");
    await expect(notice, "Board 4B: the danger notice under the message").toBeVisible({
      timeout: 30_000,
    });
    await expect(notice).toContainText(BLOCKED);
    await expect(notice.getByRole("button", { name: /^(?!How to allow)/u })).toHaveText([
      /^Open privacy settings/u,
      /^Add credits/u,
      /^Retry$/u,
      /^Discard$/u,
    ]);
    const log = conversation(page);
    await expect(log.getByText("Coach AI: OpenRouter free model blocked")).toBeVisible();
    await expect(freeNotice(page, "in-use")).toHaveCount(0);
    await openOnCoach.shot("B4c-data-policy");

    await notice.getByRole("button", { name: /^Open privacy settings/u }).click();
    await expect
      .poll(() => openOnCoach.openedExternalUrls())
      .toContain("https://openrouter.ai/settings/privacy");
    openOnCoach.failRequests(({ model }) =>
      isFreeModel(model) ? null : STUB_FAILURES.openRouterNoCredits,
    );
    await notice.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(log.getByText(STUB_REPLY, { exact: true })).toHaveCount(1, { timeout: 30_000 });
    await expect(notice).toHaveCount(0);
    await expect(freeNotice(page, "in-use")).toBeVisible();
    expect(accepted(modelRequests, QUESTION)).toEqual(["openrouter/free"]);
  });
});

test.describe("OpenRouter free route: paid account that ran out (ADR-0095 Slice 5)", () => {
  test.use({
    newChat: true,
    coachLlm: { provider: "openrouter", model: PAID_MODEL },
    openRouterCredit: "paid",
  });

  test("offers the free model when credits run out, keeps it on focus, and goes back to paid after Add credits", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests, usageEvents } = openOnCoach;
    await connectOpenRouterKey(page);
    openOnCoach.failRequests(({ model }) =>
      isFreeModel(model) ? null : STUB_FAILURES.openRouterNoCredits,
    );
    await send(page, QUESTION);
    await expectOffer(
      page,
      "Your OpenRouter credits ran out",
      "Coach AI: OpenRouter, credits ran out",
      usageEvents,
    );
    await comeBackToWindow(page);
    await expect(offerCard(page), "a focus re-read keeps the offer").toBeVisible();
    await openOnCoach.shot("B4a-credits-ran-out");

    await useFreeModel(page, modelRequests);
    await comeBackToWindow(page);
    await expect(freeNotice(page, "in-use"), "a plain focus keeps the free model").toBeVisible();

    await freeNotice(page, "in-use")
      .getByRole("button", { name: /^Add credits/u })
      .click();
    await expect
      .poll(() => openOnCoach.openedExternalUrls())
      .toContain("https://openrouter.ai/settings/credits");
    openOnCoach.failRequests(null);
    await comeBackToWindow(page);
    await expect(freeNotice(page, "in-use"), "back from Add credits: paid again").toHaveCount(0, {
      timeout: 15_000,
    });
    await send(page, FOLLOW_UP);
    await expect(conversation(page).getByText(STUB_REPLY, { exact: true })).toHaveCount(2, {
      timeout: 30_000,
    });
    expect(accepted(modelRequests, FOLLOW_UP)).toEqual([PAID_MODEL]);
  });
});
