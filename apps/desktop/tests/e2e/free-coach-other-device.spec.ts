import { openView } from "../helpers/coach-setup.js";
import { expect, test } from "../helpers/free-coach-app.js";
import {
  COPY,
  FREE_COACH_REPLY,
  chatNotice,
  continueWithGoogleInCoach,
  expectMessageWaits,
  finishGrant,
  freeCoachRow,
  signInFromCoach,
  noticeSelector,
  watchShownTogether,
} from "../helpers/free-coach-steps.js";
import { newChatPage } from "../helpers/new-chat-page.js";

test.describe.configure({ timeout: 180_000 });

test("two computers on one Google account: the old key's message waits, signing in again sends it, and then the other computer gets the notice (US3.1–US3.3, D-007, CL-011)", async ({
  freeCoach: computerA,
  fakes,
  openDevice,
}) => {
  await signInFromCoach(computerA, fakes, 32);
  const computerB = await openDevice({ name: "b" });
  await continueWithGoogleInCoach(computerB.page);
  await finishGrant(computerB, fakes);
  await openView(computerB.page, "Settings");
  await expect(freeCoachRow(computerB.page)).toContainText(COPY.creditsLeft(32));

  const chatA = newChatPage(computerA.page);
  await chatA.say("Plan Saturday's endurance ride.");
  const noticeA = chatNotice(computerA.page, "free-coach-other-device");
  await expect(noticeA).toContainText(COPY.otherDevice);
  await expect(chatA.athleteMessages.last()).toContainText("Plan Saturday's endurance ride.");
  await expect(chatA.coachMessages).toHaveCount(0);

  await openView(computerA.page, "Settings");
  const rowA = freeCoachRow(computerA.page);
  await expect(rowA).toContainText(COPY.otherDeviceRow);
  await expect(rowA.getByRole("button", { name: "Sign in again", exact: true })).toBeVisible();
  await expect(rowA.getByRole("button", { name: "Buy credits", exact: true })).toHaveCount(0);
  await openView(computerA.page, "Coach");

  await noticeA.getByRole("button", { name: "Sign in again", exact: true }).click();
  await finishGrant(computerA, fakes);
  await expect(chatA.coachMessages.getByText(FREE_COACH_REPLY, { exact: true })).toHaveCount(1, {
    timeout: 30_000,
  });
  await expect(noticeA).toHaveCount(0);

  await openView(computerB.page, "Coach");
  const chatB = newChatPage(computerB.page);
  await chatB.say("And a recovery spin on Sunday?");
  await expect(chatNotice(computerB.page, "free-coach-other-device")).toContainText(
    COPY.otherDevice,
  );
  await expect(chatB.coachMessages).toHaveCount(0);
});

test("a sign-in that the service turns away for now keeps the current key and state (US3.4, D-020)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  const chat = newChatPage(page);
  await signInFromCoach(freeCoach, fakes, 32);
  const movedKey = fakes.account.mintKey();
  const replyBesideNotice = await watchShownTogether(
    page,
    noticeSelector("free-coach-other-device"),
  );
  await chat.say("Plan Saturday's endurance ride.");
  const notice = chatNotice(page, "free-coach-other-device");
  await expect(notice).toContainText(COPY.otherDevice);
  await expectMessageWaits(page);
  expect(await replyBesideNotice()).toBeLessThan(150);
  await chat.say("And a recovery spin on Sunday?");
  await expect(chat.waiting).toContainText("Sends after the message above.");

  fakes.credits.grants.push({ kind: "error", code: "rate_limited" });
  await notice.getByRole("button", { name: "Sign in again", exact: true }).click();
  await freeCoach.answerGoogle();
  const result = notice.locator("[data-sign-in-result]");
  await expect(result).toContainText(COPY.notFinished);
  await expect(result).toContainText(COPY.tooManySignIns);
  await expect(notice.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  await expect(notice.getByRole("button", { name: "Sign in again", exact: true })).toHaveCount(0);
  expect(fakes.account.key).toBe(movedKey);
  await expect(notice).toContainText(COPY.otherDevice);
  await expect(chat.coachMessages).toHaveCount(0);
  await openView(page, "Settings");
  await expect(freeCoachRow(page)).toContainText(COPY.otherDeviceRow);
});

test("a sign-in whose answer is lost after the service moved the key keeps the old key, so Free Coach still says another device (CL-008)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  const chat = newChatPage(page);
  await signInFromCoach(freeCoach, fakes, 32);
  const heldKey = fakes.account.key;
  fakes.account.mintKey();
  await chat.say("Plan Saturday's endurance ride.");
  const notice = chatNotice(page, "free-coach-other-device");
  await expect(notice).toContainText(COPY.otherDevice);

  fakes.credits.grants.push({ kind: "moved-then-error", code: "unavailable" });
  await notice.getByRole("button", { name: "Sign in again", exact: true }).click();
  await freeCoach.answerGoogle();
  await expect(notice.locator("[data-sign-in-result]")).toContainText(COPY.cantBeReached);

  await chat.say("And a recovery spin on Sunday?");
  await expect(chatNotice(page, "free-coach-other-device")).toContainText(COPY.otherDevice);
  await expect(chat.coachMessages).toHaveCount(0);
  await openView(page, "Settings");
  await expect(freeCoachRow(page)).toContainText(COPY.otherDeviceRow);
  const keysUsed = new Set(
    fakes.openRouter.requests.flatMap(({ path, authorization }) =>
      path.startsWith("/api/v1/") && authorization !== undefined ? [authorization] : [],
    ),
  );
  expect([...keysUsed]).toEqual([`Bearer ${heldKey}`]);
});
