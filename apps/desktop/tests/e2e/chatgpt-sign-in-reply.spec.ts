import { expect } from "@playwright/test";
import {
  ChatGptStandIn,
  hasObjectForm,
  refusesFormWithoutObject,
  writeChatGptSignIn,
} from "../helpers/chatgpt-stand-in.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";

const QUESTION = "How should I ride tomorrow?";
const ANSWER = "Ride easy for an hour tomorrow.";
const NEXT_QUESTION = "And on Sunday?";

const chatGpt = new ChatGptStandIn(ANSWER);

const test = realCoachAppTest({
  timezone: "UTC",
  reply: () => ANSWER,
  prepareHome: async (athleteHome) => {
    await chatGpt.start();
    await writeChatGptSignIn(athleteHome);
  },
  launch: () => ({ environment: chatGpt.environment(), nodeArguments: [] }),
});

test.afterEach(() => chatGpt.stop());

test("a message through ChatGPT sign-in gets a reply from a server that takes only object tool forms", async ({
  app,
}) => {
  chatGpt.refuseWith(refusesFormWithoutObject);
  const chat = newChatPage(app.page);
  await expect(chat.box).toBeEditable({ timeout: 45_000 });
  await chat.say(QUESTION);
  await expect(chat.athleteMessages).toContainText([QUESTION]);
  await expect(
    chat.coachMessages.or(chat.notice),
    "the message ends in a reply or in a notice",
  ).toBeVisible({ timeout: 30_000 });

  const sent = chatGpt.requestsWith(QUESTION);
  const names = sent.flatMap(({ tools }) => tools.map(({ name }) => name));
  expect(names, "the message carries the real tools").toContain("read_plan_reference");
  await expect(chat.coachMessages, "the reply completes").toContainText([ANSWER]);
  await expect(chat.stop, "the reply has ended").toHaveCount(0);
  await chat.box.fill(NEXT_QUESTION);
  await expect(chat.send, "the athlete can send again").toBeEnabled();
  await expect(chat.notice).toHaveCount(0);
  expect(sent.map(({ refused }) => refused)).toEqual([false]);
  expect(sent.flatMap(({ tools }) => tools).filter((tool) => !hasObjectForm(tool))).toEqual([]);
});
