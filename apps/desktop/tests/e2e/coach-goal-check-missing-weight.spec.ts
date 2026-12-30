import { expect } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import type { RealCoachApp } from "../helpers/real-coach-app.js";
import { scriptedCoachTest, toolAnswer } from "../helpers/scripted-coach.js";

const GOAL = { experienceLevel: "beginner", currentFtp: 200, targetWkg: 6.5 };

const { test, say } = scriptedCoachTest();

async function askGoalCheck(app: RealCoachApp, text: string, input: object): Promise<string> {
  let answer = "";
  await say(app, text, [
    () => ({ toolCalls: [{ name: "assess_feasibility", arguments: input }] }),
    (body) => {
      answer = toolAnswer(body, "assess_feasibility");
      const { data } = JSON.parse(answer) as {
        readonly data: { readonly message?: string; readonly coachMessage?: string };
      };
      return `The goal check says: ${data.message ?? data.coachMessage ?? "nothing"}`;
    },
  ]);
  await expect(newChatPage(app.page).coachMessages.last()).toContainText("The goal check says:");
  return answer;
}

test("the goal check asks for the weight that a W/kg goal needs, and does not call the goal achievable", async ({
  app,
}, testInfo) => {
  await app.onboard();

  const without = await askGoalCheck(
    app,
    "I am a beginner with an FTP of 200 W. Is 6.5 W/kg realistic?",
    GOAL,
  );
  await app.page.screenshot({ path: testInfo.outputPath("chat-without-weight.png") });

  expect(without, "the coach is told that the goal was not checked").toContain("not checked");
  expect(without, "the coach is told what is missing").toContain("currentWeightKg");
  expect(without).not.toContain("achievable");

  const withWeight = await askGoalCheck(app, "I weigh 75 kg. Is it realistic now?", {
    ...GOAL,
    currentWeightKg: 75,
  });
  await app.page.screenshot({ path: testInfo.outputPath("chat-with-weight.png") });

  expect(withWeight, "with the weight, the check warns about the gap").toContain('"ambitious"');
  expect(withWeight).toContain('"gapPercentage":144');
});
