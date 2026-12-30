import { expect } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest, type StubReply } from "../helpers/real-coach-app.js";

const QUESTION = "My legs are heavy. Should I still do the intervals on Thursday?";
const NEXT_QUESTION = "And how long should I ride on Sunday?";
const HALF =
  "Your last three rides pushed your fatigue up, so I would ease Thursday. Swap the intervals for an easy hour, keep your heart rate low, and do not";
const WHOLE = "Ease Thursday: one easy hour, and no intervals before the weekend.";
const NEXT_ANSWER = "Two easy hours on Sunday are enough.";
const CUT = "The reply was cut off before its end.";
const NOTE_SAVED = "The coach saved a note, but your message got no answer.";
const NOTE = "- Heavy legs, no intervals on Thursday";

let answer: (body: string) => StubReply = () => WHOLE;
const test = realCoachAppTest({ timezone: "UTC", reply: (body) => answer(body) });
test.setTimeout(150_000);

test("a reply that was cut in a sentence says so, and the next message goes after Discard", async ({
  app,
}, testInfo) => {
  answer = (body) =>
    body.includes(NEXT_QUESTION) ? NEXT_ANSWER : { text: HALF, ending: "closed-without-a-reason" };
  await app.onboard();
  const { page, provider } = app;
  const chat = newChatPage(page);
  const turns = () => provider.requests.filter(({ stream }) => stream);

  await chat.say(QUESTION);
  await expect(chat.notice).toContainText(CUT, { timeout: 30_000 });
  await expect(chat.coachMessages).toContainText([HALF]);
  await expect(chat.retry).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath("cut.png") });

  await chat.say(NEXT_QUESTION);
  await expect(chat.waitingItems).toContainText([NEXT_QUESTION]);
  expect(turns()).toHaveLength(1);

  await chat.discard.click();
  await expect(chat.coachMessages).toContainText([HALF, NEXT_ANSWER]);
  await expect(chat.notice).toHaveCount(0);
  expect(turns()).toHaveLength(2);
  await page.screenshot({ path: testInfo.outputPath("after-discard.png") });
});

test("Retry gives one new reply in the place of the cut one", async ({ app }) => {
  let asked = 0;
  answer = () => {
    asked += 1;
    return asked === 1 ? { text: HALF, ending: "reply-limit" } : WHOLE;
  };
  await app.onboard();
  const chat = newChatPage(app.page);
  await chat.say(QUESTION);
  await expect(chat.notice).toContainText(CUT, { timeout: 30_000 });
  await chat.retry.click();
  await expect(chat.coachMessages).toContainText([WHOLE]);
  await expect(chat.coachMessages).toHaveCount(1);
  await expect(chat.athleteMessages).toHaveCount(1);
  await expect(chat.notice).toHaveCount(0);
});

test("a failure after a saved note names the note and not the calendar", async ({
  app,
}, testInfo) => {
  let isDown = true;
  answer = (body) => {
    if (!body.includes('"role":"tool"')) {
      const note = { type: "daily", content: NOTE };
      return { toolCalls: [{ name: "memory_write", arguments: note }] };
    }
    return isDown ? { status: 503, message: "Service unavailable" } : WHOLE;
  };
  await app.onboard();
  const { page, provider } = app;
  const chat = newChatPage(page);
  await chat.say(QUESTION);
  await expect(chat.notice).toContainText(NOTE_SAVED, { timeout: 30_000 });
  await expect(chat.notice).not.toContainText(/calendar/iu);
  await expect(chat.log).not.toContainText(/calendar/iu);
  await expect(chat.coachMessages).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("note-saved.png") });

  isDown = false;
  await chat.retry.click();
  await expect(chat.coachMessages).toContainText([WHOLE]);
  await expect(chat.notice).toHaveCount(0);
  expect(provider.requests.at(-1)?.body).toContain("already saved");
});
