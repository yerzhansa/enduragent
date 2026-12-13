import { expect } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";

const FIRST_MESSAGE = "Adjust Thursday intervals for heavy legs";
const SECOND_MESSAGE = "Also check my sleep hours this week";
const PARTIAL_REPLY = "Your last three rides pushed fatigue up, so keeping Thursday steady";
const SECOND_REPLY = "Sleep averaged seven hours, which supports a steady Thursday.";
const STOPPED_COPY = "Response stopped, and the part already written is kept.";
const WAITING_COPY = "Sends after you retry or discard the earlier message.";

const test = realCoachAppTest({
  timezone: "UTC",
  newChat: true,
  reply: (body) => (body.includes(SECOND_MESSAGE) ? SECOND_REPLY : { stallAfter: PARTIAL_REPLY }),
});

test("a stopped reply can be dismissed so the next message sends", async ({ app }, testInfo) => {
  await app.onboard();
  const { page, provider } = app;
  const chat = newChatPage(page);
  const turns = () => provider.requests.filter(({ stream }) => stream);
  const still = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  await chat.say(FIRST_MESSAGE);
  await expect(chat.coachMessages).toContainText([PARTIAL_REPLY]);
  await chat.say(SECOND_MESSAGE);
  await expect(chat.waitingItems).toContainText([SECOND_MESSAGE]);

  await chat.stop.click();
  await expect(chat.notice.getByText(STOPPED_COPY)).toBeVisible();
  await expect(chat.retry).toBeVisible();
  await expect(chat.coachMessages).toContainText([PARTIAL_REPLY]);
  await expect(
    chat.waiting.getByText(WAITING_COPY),
    "The waiting message does not say it sends after the stopped one is retried or discarded",
  ).toBeVisible();
  expect(turns()).toHaveLength(1);
  await still("stopped");

  await chat.discard.click();
  await expect(
    chat.coachMessages,
    "After Discard, the waiting message was not sent to Coach",
  ).toContainText([PARTIAL_REPLY, SECOND_REPLY]);
  expect(turns(), "Coach should get the stopped message once, then the waiting one").toHaveLength(
    2,
  );
  expect(turns()[1]?.body).toContain(SECOND_MESSAGE);
  await expect(chat.notice).toHaveCount(0);
  await expect(chat.waiting).toHaveCount(0);
  await expect(chat.athleteMessages).toContainText([FIRST_MESSAGE, SECOND_MESSAGE]);
  await still("dismissed");
});
