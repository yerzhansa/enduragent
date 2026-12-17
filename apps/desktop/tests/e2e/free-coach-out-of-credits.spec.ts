import { openView } from "../helpers/coach-setup.js";
import { usdFor } from "../helpers/fake-credits-service.js";
import { OPENROUTER_REFUSALS } from "../helpers/fake-openrouter.js";
import { expect, test } from "../helpers/free-coach-app.js";
import {
  COPY,
  FREE_COACH_REPLY,
  OWN_AI_REPLY,
  aiPicker,
  askCoach,
  captured,
  chatNotice,
  coachLog,
  connectApiKeyFromPicker,
  continueWithGoogleInCoach,
  expectMessageWaits,
  freeCoachNotices,
  freeCoachRow,
  signInFromCoach,
  noticeSelector,
  saveApiKey,
  watchAiStatus,
  watchShownTogether,
} from "../helpers/free-coach-steps.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import type { Page } from "@playwright/test";

test.describe.configure({ timeout: 150_000 });

const refusal = (kind: keyof typeof OPENROUTER_REFUSALS) =>
  ({ kind: "refuse", ...OPENROUTER_REFUSALS[kind] }) as const;

async function expectNoOpenRouterFixes(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Add credits", exact: true })).toHaveCount(0);
  await expect(page.locator("[data-free-model-offer]")).toHaveCount(0);
}

test("at 0 credits Chat says the free credits are used up, and Choose another AI sends the waiting message to the new AI (US4.1, US4.4, US4.5)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  const chat = newChatPage(page);
  await signInFromCoach(freeCoach, fakes, 30);
  await askCoach(page, "Plan Saturday's endurance ride.");
  fakes.openRouter.turns.push({ kind: "reply", costUsd: usdFor(30) });
  await askCoach(page, "And a recovery spin on Sunday?");

  const out = chatNotice(page, "free-coach-out");
  await expect(out).toContainText(COPY.out);
  await expect(out.getByRole("button", { name: "Buy credits", exact: true })).toBeVisible();
  await expect(out.getByRole("button", { name: "Choose another AI", exact: true })).toBeVisible();
  await expectNoOpenRouterFixes(page);

  const freeCoachTurns = fakes.openRouter.freeCoachTurns().length;
  await chat.say("Can I ride hard on Monday?");
  await expect(chat.athleteMessages.last()).toContainText("Can I ride hard on Monday?");
  await out.getByRole("button", { name: "Choose another AI", exact: true }).click();
  await expect(aiPicker(page)).toBeVisible();
  await expect(aiPicker(page).getByText(COPY.ownAi, { exact: true })).toBeVisible();
  const outBesideReply = await watchShownTogether(page, noticeSelector("free-coach-out"));
  const formBesideReply = await watchShownTogether(page, '[data-setup-panel="api-key"]');
  await connectApiKeyFromPicker(page);

  await expect(chat.coachMessages.getByText(OWN_AI_REPLY, { exact: true })).toHaveCount(1, {
    timeout: 30_000,
  });
  expect(await outBesideReply()).toBe(0);
  expect(await formBesideReply()).toBe(0);
  await expect(out).toHaveCount(0);
  await expect(page.getByText("credits ran out")).toHaveCount(0);
  const ownTurn = fakes.openRouter.chats.find((sent) => !sent.freeCoach && sent.turn);
  expect(JSON.stringify(ownTurn?.body)).toContain("Can I ride hard on Monday?");
  expect(fakes.openRouter.freeCoachTurns()).toHaveLength(freeCoachTurns);
  await expect(chat.athleteMessages).toHaveCount(3);
  await expect(chat.coachMessages.getByText(FREE_COACH_REPLY, { exact: true })).toHaveCount(2);
  await expect(freeCoachNotices(page)).toHaveCount(0);
  await expect.poll(() => captured(fakes.worker, "free_credits_exhausted")).toEqual([{}]);
});

test("after the free credits run out, saving an API key names that AI in the Chat status from the first change, with no warning", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  const chat = newChatPage(page);
  await signInFromCoach(freeCoach, fakes, 30);
  await askCoach(page, "Plan Saturday's endurance ride.");
  fakes.openRouter.turns.push({ kind: "reply", costUsd: usdFor(30) });
  await askCoach(page, "And a recovery spin on Sunday?");
  await expect(chatNotice(page, "free-coach-out")).toContainText(COPY.out);
  await chat.say("Can I ride hard on Monday?");
  const status = coachLog(page).locator('[data-coach-card-receipt="setup-ai"]');
  await expect(status).toHaveText("Coach AI: Free Coach, credits ran out");

  await chatNotice(page, "free-coach-out")
    .getByRole("button", { name: "Choose another AI", exact: true })
    .click();
  await aiPicker(page).getByRole("button", { name: "Use an API key instead", exact: true }).click();
  const panel = coachLog(page).locator('[data-setup-panel="api-key"]').last();
  await expect(panel).toBeVisible();
  const statusChanges = await watchAiStatus(page);
  await saveApiKey(panel);
  await expect(panel).toHaveCount(0, { timeout: 30_000 });

  const named = { tone: "success", text: "Coach AI connected: Anthropic" };
  await expect(status).toHaveText(named.text);
  await expect(status).toHaveAttribute("data-tone", named.tone);
  await expect(chat.coachMessages.getByText(OWN_AI_REPLY, { exact: true })).toHaveCount(1, {
    timeout: 30_000,
  });
  await expect(status).toHaveText(named.text);
  await expect(status).toHaveAttribute("data-tone", named.tone);
  const shown = (await statusChanges()).flat();
  expect(shown).toContainEqual(named);
  expect(shown.filter((row) => row.text !== named.text || row.tone !== named.tone)).toEqual([]);
  const statusTop = (await status.boundingBox())?.y ?? -Infinity;
  const freeCoachReplies = chat.coachMessages.getByText(FREE_COACH_REPLY, { exact: true });
  const lastFreeCoachTop = (await freeCoachReplies.last().boundingBox())?.y ?? Infinity;
  expect(statusTop).toBeGreaterThan(lastFreeCoachTop);
});

test("after a 402 and a read of 2, Chat says not enough free credits and Settings shows 2 credits left · not enough for a reply (US4.2, CL-011, CL-017)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  const chat = newChatPage(page);
  await signInFromCoach(freeCoach, fakes, 30);
  fakes.account.setCredits(2);
  fakes.openRouter.turns.push(refusal("noCredits"), refusal("noCredits"), refusal("noCredits"));
  const replyBesideNotice = await watchShownTogether(page, noticeSelector("free-coach-out"));
  await chat.say("Plan Saturday's endurance ride.");

  const out = chatNotice(page, "free-coach-out");
  await expect(out).toContainText(COPY.notEnough);
  await expect(out).not.toContainText(COPY.out);
  await expectMessageWaits(page);
  expect(await replyBesideNotice()).toBeLessThan(150);
  await chat.say("And a recovery spin on Sunday?");
  await expect(chat.waiting).toContainText("Sends after the message above.");
  await expect(chat.athleteMessages.last()).toContainText("Plan Saturday's endurance ride.");
  await expect(chat.coachMessages).toHaveCount(0);
  await expectNoOpenRouterFixes(page);
  await openView(page, "Settings");
  await expect(freeCoachRow(page)).toContainText(COPY.notEnoughRow(2));
  await expect.poll(() => captured(fakes.worker, "free_credits_exhausted")).toEqual([{}]);
});

test("a sign-in that gets noCredits stores no key, and connecting an API key clears every Free Coach notice and sends the waiting message (US4.3, P1-3)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  const chat = newChatPage(page);
  fakes.credits.grants.push({ kind: "no-credits" });
  await chat.say("Plan Saturday's endurance ride.");
  await continueWithGoogleInCoach(page);
  await freeCoach.answerGoogle();

  const out = chatNotice(page, "free-coach-out");
  await expect(out).toContainText(COPY.out);
  await expect(out.getByRole("button", { name: "Buy credits", exact: true })).toBeVisible();
  expect(fakes.account.key).toBeNull();
  expect(fakes.openRouter.keyReadCount()).toBe(0);
  await expect.poll(() => captured(fakes.worker, "free_credits_exhausted")).toEqual([{}]);
  expect(captured(fakes.worker, "provider_connected")).toEqual([]);

  await out.getByRole("button", { name: "Choose another AI", exact: true }).click();
  await connectApiKeyFromPicker(page);
  await expect(chat.coachMessages.getByText(OWN_AI_REPLY, { exact: true })).toHaveCount(1, {
    timeout: 30_000,
  });
  await expect(freeCoachNotices(page)).toHaveCount(0);
  expect(fakes.openRouter.freeCoachTurns()).toHaveLength(0);
});

test("three 402s with reads of 30, a failed read and 1 show Free Coach unavailable twice and out of credits only the third time (SC-010, US4.6)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  const chat = newChatPage(page);
  await signInFromCoach(freeCoach, fakes, 40);
  fakes.openRouter.turns.push(refusal("noCredits"), refusal("noCredits"), refusal("noCredits"));
  fakes.openRouter.keyReads.push({ credits: 30 }, 503, { credits: 1 });
  await chat.say("Plan Saturday's endurance ride.");

  const stopped = chatNotice(page, "stopped");
  for (const attempt of [1, 2]) {
    await expect.poll(() => fakes.openRouter.freeCoachTurns().length).toBe(attempt);
    await expect(stopped).toContainText(COPY.unavailable);
    for (const name of ["Retry", "Discard", "Choose another AI"]) {
      await expect(stopped.getByRole("button", { name, exact: true })).toBeVisible();
    }
    await expect(chatNotice(page, "free-coach-out")).toHaveCount(0);
    expect(captured(fakes.worker, "free_credits_exhausted")).toEqual([]);
    await stopped.getByRole("button", { name: "Retry", exact: true }).click();
  }

  await expect.poll(() => fakes.openRouter.freeCoachTurns().length).toBe(3);
  await expect(chatNotice(page, "free-coach-out")).toContainText(COPY.notEnough);
  await expect(stopped).toHaveCount(0);
  await expectNoOpenRouterFixes(page);
  await expect.poll(() => captured(fakes.worker, "free_credits_exhausted")).toEqual([{}]);
});

test("a blocked-request 403 and a key-limit 403 never show Signed in on another device, and the key-limit 403 at 2 credits shows out of credits (SC-009)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  const chat = newChatPage(page);
  await signInFromCoach(freeCoach, fakes, 40);
  const catalogReads = fakes.credits.paths().filter((path) => path.endsWith("/catalog")).length;
  fakes.openRouter.turns.push(refusal("blocked"));
  await chat.say("Plan Saturday's endurance ride.");
  const stopped = chatNotice(page, "stopped");
  await expect(stopped).toContainText(COPY.unavailable);
  await expect(page.getByText(COPY.otherDevice)).toHaveCount(0);
  expect(fakes.credits.paths().filter((path) => path.endsWith("/catalog"))).toHaveLength(
    catalogReads + 1,
  );
  await stopped.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(stopped).toHaveCount(0);

  fakes.account.setCredits(2);
  fakes.openRouter.turns.push(refusal("keyLimit"));
  await chat.say("And a recovery spin on Sunday?");
  await expect(chatNotice(page, "free-coach-out")).toContainText(COPY.notEnough);
  await expect(page.getByText(COPY.otherDevice)).toHaveCount(0);
  await openView(page, "Settings");
  await expect(freeCoachRow(page)).not.toContainText(COPY.otherDeviceRow);
});
