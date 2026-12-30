import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import type { RealCoachApp, StubToolCall } from "../helpers/real-coach-app.js";
import {
  scriptedCoachTest,
  systemText,
  toolAnswer,
  type CoachStep,
} from "../helpers/scripted-coach.js";

const KNEE = "- Left knee hurts above 90 rpm (athlete, 1998-03-03)";
const BACK = "- Lower back hurts on long climbs (athlete, 1998-03-09)";
const TELL_KNEE = "My left knee hurts above 90 rpm.";
const TELL_BACK = "My lower back hurts on long climbs.";
const ASK_ALL = "Which injuries do you have on file?";
const KNEE_HEALED = "My left knee is fine now, please take it off the list.";

const read: StubToolCall = { name: "memory_read", arguments: {} };
const save = (...facts: readonly string[]): StubToolCall => ({
  name: "memory_write",
  arguments: { type: "memory", section: "cycling-history", content: facts.join("\n") },
});

const saveKnee: readonly CoachStep[] = [
  () => ({ toolCalls: [save(KNEE)] }),
  () => "Saved: your left knee hurts above 90 rpm.",
];

const saveBackAfter = (...first: readonly StubToolCall[]): readonly CoachStep[] => [
  () => ({ toolCalls: [...first, save(BACK)] }),
  (body) => {
    const answer = toolAnswer(body, "memory_write");
    return answer.includes("Left knee")
      ? { toolCalls: [save(KNEE, BACK)] }
      : "Saved: your lower back hurts on long climbs.";
  },
  () => "Saved: your lower back hurts on long climbs.",
];

const listInjuries: readonly CoachStep[] = [
  () => ({ toolCalls: [read] }),
  (body) => {
    const answer = toolAnswer(body, "memory_read");
    const found = [
      ...(answer.includes("Left knee") ? ["your left knee above 90 rpm"] : []),
      ...(answer.includes("Lower back") ? ["your lower back on long climbs"] : []),
    ];
    return `On file: ${found.join(", and ")}.`;
  },
];

const removeKnee: readonly CoachStep[] = [
  () => ({ toolCalls: [read] }),
  () => ({ toolCalls: [save(BACK)] }),
  () => "Done: only your lower back is on the list.",
];

const { test, say } = scriptedCoachTest();

const memoryOf = (app: RealCoachApp): Promise<string> =>
  readFile(join(app.athleteHome, "memory", "MEMORY.md"), "utf8");

test("a new injury that the coach saves in a later message does not erase the older one", async ({
  app,
}, testInfo) => {
  await app.onboard();

  await say(app, TELL_KNEE, saveKnee);
  expect(await memoryOf(app)).toContain(KNEE);
  const before = systemText(app.provider.turnRequest(TELL_KNEE));
  expect(before, "a section that holds nothing is not named").not.toContain("memory_read");

  await say(app, TELL_BACK, saveBackAfter());
  await say(app, ASK_ALL, listInjuries);
  await app.page.screenshot({ path: testInfo.outputPath("chat.png") });

  const memory = await memoryOf(app);
  expect(memory, "the new injury is saved").toContain(BACK);
  expect(memory, "the older injury is still there").toContain(KNEE);
  await expect(newChatPage(app.page).coachMessages.last()).toContainText(
    "On file: your left knee above 90 rpm, and your lower back on long climbs.",
  );

  const told = systemText(app.provider.turnRequest(TELL_BACK));
  expect(told, "the coach is told how to read what it does not see").toMatch(
    /cycling-history.*memory_read/u,
  );
  expect(told, "the text of the section stays hidden").not.toContain("Left knee");

  await say(app, KNEE_HEALED, removeKnee);
  const corrected = await memoryOf(app);
  expect(corrected, "after a read, the athlete can take an injury off the list").not.toContain(
    KNEE,
  );
  expect(corrected).toContain(BACK);
});

test("a save that the coach writes together with the read does not erase the older injury", async ({
  app,
}) => {
  await app.onboard();
  await say(app, TELL_KNEE, saveKnee);

  await say(app, TELL_BACK, saveBackAfter(read));

  const memory = await memoryOf(app);
  expect(memory, "the new injury is saved").toContain(BACK);
  expect(memory, "the older injury is still there").toContain(KNEE);
});
