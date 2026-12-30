import { DEFAULT_MODELS } from "@enduragent/core";
import type { Page } from "@playwright/test";
import { coachSetupCard } from "../helpers/coach-setup.js";
import { OPENROUTER_REFUSALS } from "../helpers/fake-openrouter.js";
import { expect, test } from "../helpers/free-coach-app.js";
import {
  COPY,
  OWN_AI_REPLY,
  aiPicker,
  askCoach,
  coachLog,
  connectApiKeyFromPicker,
  freeCoachNotices,
} from "../helpers/free-coach-steps.js";
import { newChatPage } from "../helpers/new-chat-page.js";

test.describe.configure({ timeout: 150_000 });

async function openOwnAi(page: Page, lane: string): Promise<void> {
  await coachSetupCard(page).getByRole("button", { name: "Choose AI", exact: true }).click();
  const picker = aiPicker(page);
  await expect(picker.getByRole("button").first()).toHaveText(COPY.continueWithGoogle);
  await expect(picker).toContainText(lane, { timeout: 20_000 });
  const order = await picker.evaluate(
    (element, names) => names.map((name) => (element.textContent ?? "").indexOf(name)),
    [COPY.continueWithGoogle, COPY.ownAi, lane],
  );
  expect(order.every((at) => at >= 0)).toBe(true);
  expect([...order].sort((left, right) => left - right)).toEqual(order);
}

test("the API key lane connects from Or use your own AI and replies, with no Free Coach request (US9.3, SC-007)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await openOwnAi(page, "Use an API key instead");
  await connectApiKeyFromPicker(page);
  await askCoach(page, "Plan Saturday's endurance ride.", OWN_AI_REPLY);
  expect(fakes.openRouter.freeCoachTurns()).toEqual([]);
  expect(fakes.credits.paths()).toEqual(["GET /desktop/catalog"]);
  await expect(freeCoachNotices(page)).toHaveCount(0);
});

test("the OpenRouter lane signs in from Or use your own AI as today (US9.2, SC-007)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await openOwnAi(page, "OpenRouter");
  await aiPicker(page)
    .getByRole("radio", { name: /^OpenRouter/u })
    .check();
  await aiPicker(page).getByRole("button", { name: "Sign in free with OpenRouter" }).click();
  const openRouterUrls = async () =>
    (await freeCoach.openedExternalUrls()).filter((url) => new URL(url).host === "openrouter.ai");
  await expect.poll(async () => (await openRouterUrls()).length).toBe(1);
  const authorize = new URL((await openRouterUrls())[0] ?? "");
  const callback = new URL(authorize.searchParams.get("callback_url") ?? "");
  callback.hostname = "127.0.0.1";
  callback.searchParams.set("code", "acceptance-code");
  callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
  expect((await fetch(callback)).status).toBe(200);
  await expect(coachSetupCard(page).locator('[data-setup-row="ai"]')).toHaveCount(0, {
    timeout: 30_000,
  });
  await expect
    .poll(() => fakes.openRouter.chats.filter((chat) => !chat.freeCoach && !chat.turn).length)
    .toBe(1);
  expect(fakes.openRouter.freeCoachTurns()).toEqual([]);
  expect(fakes.credits.paths()).toEqual(["GET /desktop/catalog"]);
  await expect(freeCoachNotices(page)).toHaveCount(0);
});

test("an OpenRouter key from Or use your own AI replies with no Free Coach preferences, and its credit check and free-model offer work as today (US9.2, US9.4)", async ({
  openDevice,
  fakes,
}) => {
  const device = await openDevice({
    llm: { provider: "openrouter", model: DEFAULT_MODELS.openrouter },
    env: { ENDURAGENT_ACCEPTANCE_OPENROUTER_CREDIT: "never-paid" },
  });
  const { page } = device;
  await openOwnAi(page, "OpenRouter");
  await aiPicker(page).getByRole("button", { name: "Use an API key instead", exact: true }).click();
  const panel = coachLog(page).locator('[data-setup-panel="api-key"]').last();
  await panel.locator("#onboarding-llm-provider-coach").click();
  await page.getByRole("option", { name: "OpenRouter", exact: true }).click();
  await panel.locator("#credential-openrouter-coach").fill(`sk-or-v1-${"2".repeat(64)}`);
  await panel.locator("button", { hasText: /^Save$/u }).click();
  await expect(panel).toHaveCount(0, { timeout: 30_000 });

  await askCoach(page, "Plan Saturday's endurance ride.", OWN_AI_REPLY);
  const [turn] = fakes.openRouter.chats.filter((chat) => !chat.freeCoach && chat.turn);
  expect(turn?.body).not.toHaveProperty("provider");
  expect(turn?.body).not.toHaveProperty("max_tokens");

  fakes.openRouter.ownTurns.push({ kind: "refuse", ...OPENROUTER_REFUSALS.noCredits });
  await newChatPage(page).say("And a recovery spin on Sunday?");
  const offer = page.locator('[data-coach-card="free-model-offer"]');
  await expect(offer).toContainText("Your OpenRouter account has no credits yet");
  await offer.getByRole("button", { name: "Use the free model", exact: true }).click();
  await expect(
    newChatPage(page).coachMessages.getByText(OWN_AI_REPLY, { exact: true }),
  ).toHaveCount(2, { timeout: 30_000 });
  const ownTurns = fakes.openRouter.chats.filter((chat) => !chat.freeCoach && chat.turn);
  expect(ownTurns.at(-1)?.body.model).toBe("openrouter/free");
  expect(fakes.openRouter.freeCoachTurns()).toEqual([]);
  await expect(freeCoachNotices(page)).toHaveCount(0);
});

test("the ChatGPT lane starts its own sign-in from Or use your own AI, as today (US9.3, SC-007)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await openOwnAi(page, "ChatGPT");
  await aiPicker(page)
    .getByRole("radio", { name: /^ChatGPT/u })
    .check();
  await aiPicker(page)
    .getByRole("button", { name: /ChatGPT/u })
    .click();
  await expect
    .poll(async () => (await freeCoach.openedExternalUrls()).map((url) => new URL(url).host))
    .toContain("auth.openai.com");
  const cancel = coachLog(page).getByRole("button", { name: "Cancel sign-in", exact: true });
  await cancel.click();
  await expect(cancel).toHaveCount(0);
  expect(fakes.credits.paths()).toEqual(["GET /desktop/catalog"]);
});
