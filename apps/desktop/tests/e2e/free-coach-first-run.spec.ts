import { FREE_COACH_MAX_OUTPUT_TOKENS } from "@enduragent/engine";
import { coachSetupCard, openView } from "../helpers/coach-setup.js";
import { FREE_MODEL_A, TEST_STARTER_CREDITS } from "../helpers/fake-credits-service.js";
import { expect, test } from "../helpers/free-coach-app.js";
import {
  COPY,
  FREE_COACH_REPLY,
  aiPicker,
  coachLog,
  continueWithGoogleInCoach,
  finishGrant,
  freeCoachRow,
  watchShownTogether,
} from "../helpers/free-coach-steps.js";
import { newChatPage } from "../helpers/new-chat-page.js";

test.describe.configure({ timeout: 150_000 });

const NOT_FINISHED = "Sign-in was not finished in the browser. Try again when you are ready.";

test("a first run shows Free Coach first, connects it with 3 clicks or fewer, and the reply comes from the Free Coach model with its provider preferences and max_tokens (US1.1, US1.2, US1.3, SC-001, FR-021)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  const chat = newChatPage(page);
  await coachSetupCard(page).getByRole("button", { name: "Choose AI", exact: true }).click();
  let clicks = 1;
  const picker = aiPicker(page);
  const freeCoachButton = picker.getByRole("button", { name: COPY.continueWithGoogle });
  await expect(picker.getByRole("button").first()).toHaveText(COPY.continueWithGoogle);
  const choice = picker.locator("[data-free-coach-choice]");
  await expect(choice).toContainText(`${TEST_STARTER_CREDITS} free credits included`);
  await expect(choice).not.toContainText(/OpenRouter|DeepSeek|model|API|key/iu);
  const order = await picker.evaluate((element, ownAi) => {
    const text = element.textContent ?? "";
    return [
      text.indexOf("Continue with Google"),
      text.indexOf(ownAi),
      text.indexOf("OpenRouter"),
      text.indexOf("ChatGPT"),
      text.indexOf("Use an API key instead"),
    ];
  }, COPY.ownAi);
  expect(order.every((at) => at >= 0)).toBe(true);
  expect([...order].sort((left, right) => left - right)).toEqual(order);

  await freeCoachButton.click();
  clicks += 1;
  await finishGrant(freeCoach, fakes);
  await expect(coachSetupCard(page)).toHaveCount(0, { timeout: 30_000 });
  await chat.say("How long should Saturday's endurance ride be?");
  await expect(chat.coachMessages.getByText(FREE_COACH_REPLY, { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  expect(clicks).toBeLessThanOrEqual(3);

  const [turn] = fakes.openRouter.freeCoachTurns();
  expect(turn?.key).toBe(fakes.account.key);
  expect(turn?.body).toMatchObject({
    model: FREE_MODEL_A,
    max_tokens: FREE_COACH_MAX_OUTPUT_TOKENS,
    provider: { zdr: true, data_collection: "deny", sort: "price" },
    usage: { include: true },
  });
  expect(turn?.body).not.toHaveProperty("models");
  await openView(page, "Settings");
  await expect(freeCoachRow(page)).toContainText(COPY.creditsLeft(TEST_STARTER_CREDITS));
});

test("a message that waits for an AI goes to Free Coach by itself once the Google sign-in finishes (US1.4)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  const chat = newChatPage(page);
  await chat.say("Plan Saturday's endurance ride.");
  await expect(coachLog(page)).toContainText("sends when you connect an AI");
  expect(await continueWithGoogleInCoach(page)).toBe(1);
  const setupBesideReply = await watchShownTogether(page, '[data-coach-card="setup"]');
  await finishGrant(freeCoach, fakes);
  await expect(chat.coachMessages.getByText(FREE_COACH_REPLY, { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  expect(await setupBesideReply()).toBe(0);
  const connected = coachLog(page).getByText("Coach AI connected: Free Coach");
  await expect(connected).toBeVisible();
  const receiptTop = (await connected.boundingBox())?.y ?? Infinity;
  const replyTop = (await chat.coachMessages.last().boundingBox())?.y ?? -Infinity;
  expect(receiptTop).toBeLessThan(replyTop);
  expect(JSON.stringify(fakes.openRouter.freeCoachTurns()[0]?.body)).toContain(
    "Plan Saturday's endurance ride.",
  );
});

test("Cancel in Desktop goes back to the AI choice with no error, and a Google refusal shows the not finished line (US1.6, FR-015)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await continueWithGoogleInCoach(page);
  await expect.poll(async () => (await freeCoach.authorizeUrls()).length).toBe(1);
  await coachLog(page).getByRole("button", { name: "Cancel sign-in", exact: true }).click();
  const freeCoachButton = aiPicker(page).getByRole("button", { name: COPY.continueWithGoogle });
  await expect(freeCoachButton).toBeEnabled();
  await expect(page.locator("[data-free-coach-result]")).toHaveCount(0);
  await expect(coachLog(page).getByRole("alert")).toHaveCount(0);

  await freeCoachButton.click();
  await expect.poll(async () => (await freeCoach.authorizeUrls()).length).toBe(2);
  await freeCoach.answerGoogle("access_denied");
  await expect(page.locator('[data-free-coach-result="not-finished"]')).toContainText(NOT_FINISHED);
  expect(fakes.credits.paths().filter((path) => path.endsWith("/google-grant"))).toEqual([]);
  expect(fakes.account.key).toBeNull();
});
