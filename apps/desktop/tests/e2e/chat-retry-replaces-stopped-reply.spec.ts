import { expect, type Locator, type Page } from "@playwright/test";
import { realCoachAppTest, sendToCoach, type ModelRequest } from "../helpers/real-coach-app.js";

const QUESTION = "Can I swap the tempo ride for hill repeats this week?";
const STOPPED_PARTIAL = "Hill repeats would load your legs harder than the tempo ride, so";
const RETRIED_REPLY = "Keep the tempo ride as planned and move the hill repeats to the weekend.";
const FOLLOW_UP = "How long should the warm-up be before the tempo block?";
const FOLLOW_UP_REPLY = "Warm up for fifteen minutes at an easy pace, then start the tempo block.";

let stopPressed = false;

const test = realCoachAppTest({
  timezone: "UTC",
  reply: (body) => {
    if (body.includes(FOLLOW_UP)) return FOLLOW_UP_REPLY;
    if (body.includes(QUESTION)) {
      return stopPressed ? RETRIED_REPLY : { stallAfter: STOPPED_PARTIAL };
    }
    return "null";
  },
});

function countSent(request: ModelRequest, role: string, text: string): number {
  const { messages = [] } = JSON.parse(request.body) as {
    readonly messages?: readonly { readonly role: string; readonly content: unknown }[];
  };
  return messages.filter(
    (message) => message.role === role && JSON.stringify(message.content).includes(text),
  ).length;
}

function streamedAfter(
  requests: readonly ModelRequest[],
  from: number,
  text: string,
): ModelRequest {
  const found = requests
    .slice(from)
    .find((request) => request.stream && request.body.includes(text));
  if (found === undefined)
    throw new Error(`no streamed model request after #${from} carried "${text}"`);
  return found;
}

async function expectOneRetriedExchange(conversation: Locator, when: string): Promise<void> {
  await expect
    .soft(
      conversation.getByText(STOPPED_PARTIAL),
      `${when}: the stopped partial reply still shows after Retry, which should have replaced it`,
    )
    .toHaveCount(0);
  await expect
    .soft(
      conversation.getByText(QUESTION, { exact: true }),
      `${when}: the athlete's question should show once, not once per attempt`,
    )
    .toHaveCount(1);
  await expect
    .soft(
      conversation.getByText(RETRIED_REPLY),
      `${when}: the retried coach reply should show exactly once`,
    )
    .toHaveCount(1);
}

async function waitUntilIdle(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Stop responding" })).toHaveCount(0, {
    timeout: 30_000,
  });
}

test("Retry after Stop replaces the stopped partial reply, live, after a restart and in the coach's context", async ({
  app,
}, testInfo) => {
  test.setTimeout(240_000);
  stopPressed = false;
  const { provider } = app;
  let page = app.page;
  const conversation = () => page.getByRole("log", { name: "Coach conversation" });
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  await app.onboard();
  await sendToCoach(page, QUESTION);
  await expect(
    conversation().getByText(STOPPED_PARTIAL),
    "the coach's partial reply streams in before Stop",
  ).toBeVisible({ timeout: 30_000 });
  await shot("01-streaming-partial");

  const beforeRetry = provider.requests.length;
  stopPressed = true;
  await page.getByRole("button", { name: "Stop responding" }).click();
  const notice = page.locator(".chat-notice");
  await expect(
    notice.getByText("Response stopped. Your partial response is preserved."),
  ).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    conversation().getByText(STOPPED_PARTIAL),
    "Stop keeps the partial reply",
  ).toBeVisible();
  await shot("02-stopped");

  await notice.getByRole("button", { name: "Retry message" }).click();
  await expect(
    conversation().getByText(RETRIED_REPLY),
    "Retry sends the question again and the full reply arrives",
  ).toBeVisible({ timeout: 30_000 });
  await waitUntilIdle(page);
  await shot("03-retried");

  await expectOneRetriedExchange(conversation(), "Live, right after Retry");

  const retryRequest = streamedAfter(provider.requests, beforeRetry, QUESTION);
  expect
    .soft(
      countSent(retryRequest, "user", QUESTION),
      "The retried model request should carry the athlete's question once, not once per attempt",
    )
    .toBe(1);
  expect
    .soft(
      retryRequest.body.includes(STOPPED_PARTIAL),
      "The retried model request still carries the stopped partial reply",
    )
    .toBe(false);

  page = await app.relaunch();
  await expect(
    conversation().getByText(RETRIED_REPLY).first(),
    "the retried reply is in the conversation after a restart",
  ).toBeVisible({ timeout: 30_000 });
  await shot("04-after-restart");
  await expectOneRetriedExchange(conversation(), "After a restart");

  const beforeFollowUp = provider.requests.length;
  await sendToCoach(page, FOLLOW_UP);
  await expect(conversation().getByText(FOLLOW_UP_REPLY)).toBeVisible({ timeout: 30_000 });
  await waitUntilIdle(page);
  await shot("05-follow-up");
  const followUpRequest = streamedAfter(provider.requests, beforeFollowUp, FOLLOW_UP);
  expect
    .soft(
      countSent(followUpRequest, "user", QUESTION),
      "The next model request should carry the earlier question once, not once per attempt",
    )
    .toBe(1);
  expect
    .soft(
      countSent(followUpRequest, "assistant", RETRIED_REPLY),
      "The next model request should carry the retried reply once",
    )
    .toBe(1);
  expect
    .soft(
      followUpRequest.body.includes(STOPPED_PARTIAL),
      "The next model request still carries the stopped partial reply",
    )
    .toBe(false);
});
