import type { Page } from "@playwright/test";
import { openView, settingsSetup } from "../helpers/coach-setup.js";
import { expect, test } from "../helpers/free-coach-app.js";
import {
  COPY,
  FREE_COACH_REPLY,
  OWN_AI_REPLY,
  askCoach,
  captured,
  chatNotice,
  chooseFreeCoachInSettings,
  connectApiKeyInSettings,
  freeCoachRow,
  privacyAccount,
  signInFromCoach,
  countCommitsWithDeleteWithoutResult,
} from "../helpers/free-coach-steps.js";
import { newChatPage } from "../helpers/new-chat-page.js";

test.describe.configure({ timeout: 150_000 });

function eraseBodies(fakes: { credits: { requests: { path: string; body: string }[] } }) {
  return fakes.credits.requests
    .filter(({ path }) => path === "/desktop/erase")
    .map(({ body }) => JSON.parse(body) as Record<string, string>);
}

async function deleteFromSettings(page: Page): Promise<void> {
  await openView(page, "Settings");
  await freeCoachRow(page)
    .getByRole("button", { name: "Delete Enduragent account", exact: true })
    .click();
  await settingsSetup(page).getByRole("button", { name: "Delete account", exact: true }).click();
}

test("Delete Enduragent account erases with the key first, then removes the key and sends the event, and Chat stays (US8.1, US8.5)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  const chat = newChatPage(page);
  await signInFromCoach(freeCoach, fakes, 30);
  const key = fakes.account.key;
  await askCoach(page, "Plan Saturday's endurance ride.");

  let answerErase: () => void = () => undefined;
  fakes.credits.erases.push({
    kind: "hold",
    until: new Promise<void>((resolve) => {
      answerErase = resolve;
    }),
  });
  await deleteFromSettings(page);
  await expect.poll(() => eraseBodies(fakes)).toEqual([{ key }]);
  await expect(settingsSetup(page).getByRole("button", { name: "Deleting…" })).toBeVisible();
  expect(captured(fakes.worker, "enduragent_account_erased")).toEqual([]);

  answerErase();
  await expect(freeCoachRow(page)).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => captured(fakes.worker, "enduragent_account_erased")).toEqual([{}]);
  expect(fakes.credits.paths()).toEqual([
    "GET /desktop/catalog",
    "POST /desktop/google-grant",
    "POST /desktop/erase",
  ]);
  await openView(page, "Coach");
  await expect(chat.athleteMessages).toHaveCount(1);
  await expect(chat.athleteMessages).toContainText(["Plan Saturday's endurance ride."]);
  await expect(chat.coachMessages.getByText(FREE_COACH_REPLY, { exact: true })).toHaveCount(1);
});

test("an offline erase keeps the key, says the account was not deleted and offers Try again (US8.2, SC-004)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 30);
  const key = fakes.account.key;
  fakes.credits.erases.push({ kind: "offline" });
  await deleteFromSettings(page);
  const setup = settingsSetup(page);
  await expect(setup.getByRole("alert").filter({ hasText: COPY.deleteFailed })).toBeVisible();
  await expect(setup.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  await setup.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(freeCoachRow(page)).toContainText(COPY.creditsLeft(30));
  expect(fakes.account.key).toBe(key);
  expect(captured(fakes.worker, "enduragent_account_erased")).toEqual([]);
  await openView(page, "Coach");
  await askCoach(page, "Plan Saturday's endurance ride.");
});

test("a 401 erase asks for Google and erases with that sign-in, and the deleted account gets no new credits (US8.3, US8.4)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 30);
  const oldKey = fakes.account.key;
  fakes.account.mintKey();
  await deleteFromSettings(page);
  await expect(settingsSetup(page)).toContainText(COPY.deleteGoogleWait);
  const google = await freeCoach.answerGoogle();
  await expect(freeCoachRow(page)).toHaveCount(0, { timeout: 30_000 });
  expect(eraseBodies(fakes)).toEqual([
    { key: oldKey },
    expect.objectContaining({ code: google.code }) as Record<string, string>,
  ]);
  await expect.poll(() => captured(fakes.worker, "enduragent_account_erased")).toEqual([{}]);

  await chooseFreeCoachInSettings(page);
  await freeCoach.answerGoogle();
  await expect(freeCoachRow(page)).toContainText(COPY.creditsLeft(0));
  await openView(page, "Coach");
  await expect(chatNotice(page, "free-coach-out")).toContainText(COPY.out);
  expect(fakes.account.key).toBeNull();
});

test("from Privacy with an API key lane, an erase keeps that lane, the row says the account was deleted, and a relaunch no longer offers the delete (CL-014, CL-015)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 30);
  await connectApiKeyInSettings(page);
  const account = privacyAccount(page);
  await expect(account).toContainText(COPY.privacyAccount);
  await account.getByRole("button", { name: "Delete Enduragent account", exact: true }).click();
  await page.getByRole("button", { name: "Continue with Google", exact: true }).click();
  await freeCoach.answerGoogle();
  await expect(account).toContainText(COPY.privacyDeleted);
  await expect(account.getByRole("button", { name: "Delete Enduragent account" })).toHaveCount(0);
  await expect.poll(() => captured(fakes.worker, "enduragent_account_erased")).toEqual([{}]);
  await openView(page, "Coach");
  await askCoach(page, "Plan Saturday's endurance ride.", OWN_AI_REPLY);

  const relaunched = await freeCoach.relaunch();
  await expect(newChatPage(relaunched).athleteMessages).toContainText([
    "Plan Saturday's endurance ride.",
  ]);
  await openView(relaunched, "Settings");
  await expect(relaunched.getByRole("region", { name: "Privacy" })).toBeVisible();
  await expect(privacyAccount(relaunched)).toHaveCount(0);
});

test("an erase that fails after the Google step asks Google again on Try again and never sends a code twice (CL-013)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 30);
  await openView(page, "Settings");
  await freeCoachRow(page).getByRole("button", { name: "Sign out", exact: true }).click();
  const account = privacyAccount(page);
  await account.getByRole("button", { name: "Delete Enduragent account", exact: true }).click();
  fakes.credits.erases.push({ kind: "error", code: "unavailable" });
  await page.getByRole("button", { name: "Continue with Google", exact: true }).click();
  const first = await freeCoach.answerGoogle();
  await expect(page.getByRole("alert").filter({ hasText: COPY.deleteFailed })).toBeVisible();

  const withoutResult = await countCommitsWithDeleteWithoutResult(page);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  const second = await freeCoach.answerGoogle();
  await expect(account).toContainText(COPY.privacyDeleted);
  expect(await withoutResult()).toBe(0);
  expect(second.authorizeUrl.searchParams.get("state")).not.toBe(
    first.authorizeUrl.searchParams.get("state"),
  );
  const codes = eraseBodies(fakes).map(({ code }) => code);
  expect(codes).toEqual([first.code, second.code]);
  expect(new Set(codes).size).toBe(2);
});

test("while the delete's Google step waits, Chat's Sign in again is turned off (CL-016)", async ({
  freeCoach,
  fakes,
}) => {
  const { page } = freeCoach;
  await signInFromCoach(freeCoach, fakes, 30);
  fakes.account.mintKey();
  await newChatPage(page).say("Plan Saturday's endurance ride.");
  const notice = chatNotice(page, "free-coach-other-device");
  const signInAgain = notice.getByRole("button", { name: "Sign in again", exact: true });
  await expect(signInAgain).toBeEnabled();

  await deleteFromSettings(page);
  await expect(settingsSetup(page)).toContainText(COPY.deleteGoogleWait);
  await openView(page, "Coach");
  await expect(notice).toContainText(COPY.otherDevice);
  await expect(signInAgain).toBeDisabled();
});
