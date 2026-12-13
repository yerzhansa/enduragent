import { expect } from "@playwright/test";
import { fakeCoachTest } from "../helpers/fake-coach-test.js";
import { turnItem } from "../helpers/new-chat-feed.js";

const ATHLETE_MESSAGE = "Recheck the recovery ride before Tuesday";
const STOPPED_REPLY = "The recovery ride stayed controlled until";
const RETRIED_REPLY = "The recovery ride stayed controlled throughout.";

const messages = [{ messageId: "m1", text: ATHLETE_MESSAGE, attachments: [] }];

const test = fakeCoachTest({
  items: [turnItem(1, ATHLETE_MESSAGE, STOPPED_REPLY)],
  stopped: { turnId: "turn-1", messages, text: "", reason: "stopped" },
});

test("retrying a saved stopped reply keeps the athlete's message in Chat", async ({
  chat,
}, testInfo) => {
  const { page, feed, athleteMessages, coachMessages } = chat;
  const still = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  await expect(athleteMessages).toContainText([ATHLETE_MESSAGE]);
  await expect(coachMessages).toContainText([STOPPED_REPLY]);
  await still("stopped");

  feed.answer(({ kind }) => {
    if (kind !== "retry") return undefined;
    const reply = { turnId: "turn-1", messages, text: "", activity: "thinking" } as const;
    feed.show({ stopped: null, reply: { ...reply, stopError: false } });
    return { status: "accepted" };
  });
  await chat.retry.click();
  await expect(chat.notice).toHaveCount(0);
  await expect(athleteMessages).toContainText([ATHLETE_MESSAGE]);
  feed.finishReply(RETRIED_REPLY);

  await expect(
    coachMessages,
    "After Retry, the stopped reply still shows above the retried reply",
  ).toContainText([RETRIED_REPLY]);
  await expect(coachMessages).toHaveCount(1);
  await expect(
    athleteMessages,
    "After Retry, the athlete's own message disappeared from Chat",
  ).toHaveCount(1);
  expect(feed.actions).toEqual([{ kind: "retry", turnId: "turn-1" }]);
  await still("retried");
});
