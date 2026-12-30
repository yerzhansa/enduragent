import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest, type StubReply } from "../helpers/real-coach-app.js";

const TOLD = "Thursdays are off from now on. And my knee hurts since the ride on Sunday.";
const NOTE_SAVED = "The coach saved a note, but your message got no answer.";
const OLD_NOTE = "- Thursdays are off";
const NEW_FACT = "- My knee hurts since the ride on Sunday";
const ANSWER = "Noted, your knee hurts. No hard rides until it is calm again.";

const savesNote = (content: string) => ({
  name: "memory_write",
  arguments: { type: "daily", content },
});
const savesNewFact = (): StubReply => ({ toolCalls: [savesNote(NEW_FACT)] });

let script: (() => StubReply)[] = [];
const test = realCoachAppTest({
  timezone: "UTC",
  reply: () => (script.shift() ?? (() => ANSWER))(),
});
test.setTimeout(150_000);

async function savedNotes(athleteHome: string): Promise<string[]> {
  const folder = join(athleteHome, "memory");
  const days = (await readdir(folder)).filter((name) => /^\d{4}-\d{2}-\d{2}\.md$/u.test(name));
  const texts = await Promise.all(days.map((name) => readFile(join(folder, name), "utf8")));
  return texts.flatMap((text) => text.split("\n")).filter((line) => line.startsWith("- "));
}

for (const [what, goesOn] of [
  ["says at once that it is noted", [() => ANSWER]],
  [
    "saves the old note again beside its answer",
    [() => ({ text: ANSWER, toolCalls: [savesNote(OLD_NOTE)] }), () => ""],
  ],
] satisfies [string, (() => StubReply)[]][]) {
  test(`after Retry a new fact is in the notes when the coach ${what}`, async ({
    app,
  }, testInfo) => {
    script = [
      () => ({ toolCalls: [savesNote(OLD_NOTE)] }),
      () => ({ status: 503, message: "Service unavailable" }),
      savesNewFact,
      ...goesOn,
      savesNewFact,
    ];
    await app.onboard();
    const chat = newChatPage(app.page);
    await chat.say(TOLD);
    await expect(chat.notice).toContainText(NOTE_SAVED, { timeout: 30_000 });
    expect(await savedNotes(app.athleteHome)).toEqual([OLD_NOTE]);

    await chat.retry.click();
    await expect(chat.coachMessages).toContainText([ANSWER], { timeout: 30_000 });
    await expect(chat.stop).toHaveCount(0);
    await expect(chat.notice).toHaveCount(0);
    await app.page.screenshot({ path: testInfo.outputPath("after-retry.png") });
    expect(await savedNotes(app.athleteHome)).toEqual([OLD_NOTE, NEW_FACT]);
  });
}

test("after Retry an answer beside a new note is whole, and no notice calls it cut off", async ({
  app,
}, testInfo) => {
  script = [
    () => ({ toolCalls: [savesNote(OLD_NOTE)] }),
    () => ({ status: 503, message: "Service unavailable" }),
    () => ({ text: ANSWER, toolCalls: [savesNote(NEW_FACT)] }),
    () => "",
  ];
  await app.onboard();
  const chat = newChatPage(app.page);
  await chat.say(TOLD);
  await expect(chat.notice).toContainText(NOTE_SAVED, { timeout: 30_000 });

  await chat.retry.click();
  await expect(chat.coachMessages).toContainText([ANSWER], { timeout: 30_000 });
  await expect(chat.stop).toHaveCount(0);
  await app.page.screenshot({ path: testInfo.outputPath("after-retry.png") });
  await expect(chat.notice).toHaveCount(0);
  await app.page.screenshot({ path: testInfo.outputPath("whole-reply.png") });
  expect(await savedNotes(app.athleteHome)).toEqual([OLD_NOTE, NEW_FACT]);
});
