import { expect } from "@playwright/test";
import { fakeCoachTest } from "../helpers/fake-coach-test.js";

const MESSAGE = "Move my long ride to Sunday";
const PROVIDER_DOWN = "The model provider is having trouble — try again in a few minutes.";
const SAVED_REPLY =
  "I made a change to your calendar, but then ran into a problem finishing my reply. Your change is saved — please open your calendar to confirm it looks right, and tell me if you'd like me to adjust it.";

const test = fakeCoachTest();

test("a reply that arrives after an error shows no red alert beside it", async ({
  chat,
}, testInfo) => {
  const { page, feed } = chat;
  await chat.ask(MESSAGE);
  const { reply } = feed.state();
  if (reply === null) throw new Error("the Coach does not reply");
  const { turnId, messages } = reply;
  feed.show({ reply: null, stopped: { turnId, messages, text: "", reason: "provider-down" } });
  await expect(page.getByText(PROVIDER_DOWN)).toBeVisible();

  await chat.retry.click();
  feed.startReply(messages);
  feed.finishReply(SAVED_REPLY);
  await expect(chat.coachMessages.getByText(SAVED_REPLY, { exact: true })).toBeVisible();
  await expect(chat.stop).toHaveCount(0);
  await expect(chat.send).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("reply.png") });

  await expect(
    page.getByRole("alert"),
    "A red error alert stays beside a coach reply that arrived fine",
  ).toHaveCount(0);
  await expect(page.getByText(PROVIDER_DOWN)).toHaveCount(0);
  await expect(chat.athleteMessages.getByText(MESSAGE, { exact: true })).toBeVisible();
});
