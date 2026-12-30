import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";

const QUESTION = "How should I ride tomorrow?";
const ANSWER = "Ride easy for an hour tomorrow.";
const NEXT_QUESTION = "And on Sunday?";
const NEXT_ANSWER = "Rest on Sunday.";

const test = realCoachAppTest({
  timezone: "UTC",
  reply: (body) => (body.includes(NEXT_QUESTION) ? NEXT_ANSWER : ANSWER),
  prepareHome: async (athleteHome) => {
    const path = join(athleteHome, "config", "config.yaml");
    const saved = await readFile(path, "utf8");
    await writeFile(path, saved.replace("  api_key: ''", `  api_key: sk-${"0".repeat(32)}`), {
      mode: 0o600,
    });
  },
});

test("a message sent as soon as the app opens gets a reply that ends, and the next one is sent", async ({
  app,
}) => {
  test.setTimeout(120_000);
  const chat = newChatPage(app.page);
  await chat.box.fill(QUESTION, { timeout: 45_000 });
  await chat.box.press("Enter");
  await expect(chat.coachMessages).toContainText([ANSWER], { timeout: 30_000 });
  await expect(chat.stop, "the reply has ended").toHaveCount(0);
  await chat.say(NEXT_QUESTION);
  await expect(chat.coachMessages, "the next message is sent").toContainText([ANSWER, NEXT_ANSWER]);
  await expect(chat.stop).toHaveCount(0);
  await expect(chat.waitingItems).toHaveCount(0);
  await expect(chat.notice).toHaveCount(0);
});
