import { expect, test } from "../helpers/free-coach-app.js";
import { newChatPage } from "../helpers/new-chat-page.js";

test("smoke: a bridge sign-in connects Free Coach and the coach replies", async ({
  freeCoach,
  fakes,
}) => {
  test.setTimeout(120_000);
  fakes.account.setCredits(42);
  const page = freeCoach.page;
  await freeCoach.startSignInFromBridge();
  await freeCoach.answerGoogle();
  await expect.poll(() => fakes.openRouter.keyReadCount(), { timeout: 30_000 }).toBeGreaterThan(0);
  const chat = newChatPage(page);
  await chat.say("How long should Saturday's ride be?");
  await expect(chat.coachMessages.first()).toContainText("Keep Saturday", { timeout: 30_000 });
  console.log(JSON.stringify(fakes.credits.paths()));
  console.log(JSON.stringify(fakes.openRouter.requests.map((r) => `${r.method} ${r.path}`)));
});
