import { expect, test } from "../helpers/free-coach-app.js";
import { coachSetupCard, openView } from "../helpers/coach-setup.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { continueWithGoogleInCoach, finishGrant } from "../helpers/free-coach-steps.js";

test("explore: the Setup card after a Free Coach sign-in", async ({ freeCoach, fakes }) => {
  test.setTimeout(120_000);
  fakes.account.setCredits(42);
  const page = freeCoach.page;
  const chat = newChatPage(page);
  await chat.say("Waiting before any AI");
  await continueWithGoogleInCoach(page);
  await finishGrant(freeCoach, fakes);
  await expect(chat.coachMessages.first()).toContainText("Keep Saturday", { timeout: 30_000 });
  console.log("card after reply:", await coachSetupCard(page).count());
  console.log(await page.locator("main").ariaSnapshot());
  await openView(page, "Settings");
  await openView(page, "Coach");
  await expect(chat.coachMessages.first()).toBeVisible();
  console.log("card after Settings:", await coachSetupCard(page).count());
  await page.reload();
  await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", { timeout: 45_000 });
  await expect(chat.coachMessages.first()).toBeVisible();
  console.log("card after reload:", await coachSetupCard(page).count());
  console.log(await page.locator("main").ariaSnapshot());
});
