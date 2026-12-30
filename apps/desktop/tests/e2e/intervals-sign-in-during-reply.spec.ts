import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { openView, settingsSetup } from "../helpers/coach-setup.js";
import { approveIntervalsSignIn } from "../helpers/intervals-runtime-fake.js";
import { IntervalsStandIn } from "../helpers/intervals-stand-in.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest, type StubReply } from "../helpers/real-coach-app.js";

const EARLIER = "Was last week too easy?";
const EARLIER_ANSWER = "Last week was about right.";
const QUESTION = "How should I ride tomorrow?";
const FIRST_WORDS = "Ride easy ";
const LAST_WORDS = "for an hour tomorrow.";
const OLD_SIGN_IN = `intervals-oauth:${"s".repeat(43)}`;
const REPLY_RUNS_ON_MS = 38_000;
const CONNECTS_AFTER_REPLY_MS = 20_000;
const DISCONNECTS_WITHIN_MS = 2_000;
const WOULD_BE_SENT_AGAIN_MS = 15_000;
const QUITS_WITHIN_MS = 10_000;
const RECORDS_VIDEO = process.env.ENDURAGENT_E2E_VIDEO === "1";
const TEST_LIMIT_MS = RECORDS_VIDEO ? 420_000 : 180_000;
const STEP_REST_MS = RECORDS_VIDEO ? 2_500 : 0;
const WAITS_FOR_THE_REPLY = "Completing sign-in…";
const FAILURE_TEXTS = [
  "not working yet",
  "couldn’t be activated",
  "couldn’t start using it",
  "stopped accepting the sign-in",
];

const intervals = new IntervalsStandIn();
let endReply = (): void => undefined;
let replyEnds: Promise<string>;

const newestQuestion = (body: string): string => {
  const { messages } = JSON.parse(body) as {
    messages: { readonly role: string; readonly content: unknown }[];
  };
  return JSON.stringify(messages.filter(({ role }) => role === "user").at(-1)?.content ?? "");
};

const test = realCoachAppTest({
  timezone: "UTC",
  reply: (body): StubReply => {
    const question = newestQuestion(body);
    if (question.includes(EARLIER)) return EARLIER_ANSWER;
    return question.includes(QUESTION) ? { stallAfter: FIRST_WORDS, rest: replyEnds } : "OK";
  },
  prepareHome: async (athleteHome) => {
    replyEnds = new Promise((done) => {
      endReply = () => done(LAST_WORDS);
    });
    intervals.refusesOldSignIn = false;
    intervals.newSignInUses = 0;
    await intervals.start();
    const path = join(athleteHome, "config", "config.yaml");
    const saved = await readFile(path, "utf8");
    await writeFile(path, saved.replace("  api_key: ''", `  api_key: sk-${"0".repeat(32)}`), {
      mode: 0o600,
    });
  },
  launch: () => ({
    environment: {
      ...intervals.environment(),
      ENDURAGENT_ACCEPTANCE_INTERVALS_AUTHORIZE_LOG: test.info().outputPath("authorize.log"),
      ENDURAGENT_ACCEPTANCE_INTERVALS_REVOKE_LOG: test.info().outputPath("revoke.log"),
    },
    nodeArguments: [],
  }),
});

test.afterEach(async () => {
  endReply();
  await intervals.stop();
});

const rest = (page: Page) => page.waitForTimeout(STEP_REST_MS);

const trainingRow = (page: Page) => settingsSetup(page).locator('[data-setup-row="training"]');

const openChat = async (page: Page) => {
  const chat = newChatPage(page);
  await expect(chat.box).toBeEditable({ timeout: 45_000 });
  return chat;
};

async function startLongReply(page: Page): Promise<void> {
  const chat = await openChat(page);
  await chat.say(QUESTION);
  await expect(chat.coachMessages.filter({ hasText: FIRST_WORDS })).toHaveCount(1, {
    timeout: 30_000,
  });
  await rest(page);
}

async function endFirstRefresh(page: Page): Promise<void> {
  const chat = await openChat(page);
  await chat.say(EARLIER);
  await expect(chat.coachMessages.filter({ hasText: EARLIER_ANSWER })).toHaveCount(1, {
    timeout: 30_000,
  });
  await expect(chat.stop).toHaveCount(0);
  await expect(page.locator("[data-sync-chip]"), "the first refresh has ended").toHaveAttribute(
    "data-status",
    "no-data",
    { timeout: 30_000 },
  );
}

async function saveOldSignIn(page: Page): Promise<void> {
  const saved = await page.evaluate(
    (value) => window.enduragentAuth.writeCredential({ slot: "intervals-icu", value }),
    OLD_SIGN_IN,
  );
  expect(saved).toMatchObject({ status: "configured", runtimeReady: true });
}

const savedSignInState = (page: Page) =>
  page.evaluate(async () => {
    const statuses = await window.enduragentAuth.credentialStatuses();
    return statuses.find(({ slot }) => slot === "intervals-icu")?.state;
  });

async function signIn(page: Page): Promise<void> {
  await openView(page, "Settings");
  await rest(page);
  await settingsSetup(page).locator('[data-setup-trigger="training"]').click();
  await rest(page);
  await settingsSetup(page)
    .locator('[data-setup-panel="training"]')
    .getByRole("button", { name: "Sign in with Intervals.icu", exact: true })
    .click();
  await rest(page);
  await approveIntervalsSignIn(test.info().outputPath("authorize.log"));
}

async function watchFailureTexts(page: Page): Promise<() => Promise<readonly string[]>> {
  await page.evaluate((texts) => {
    const seen = ((globalThis as { failuresSeen?: string[] }).failuresSeen = [] as string[]);
    const look = (): void => {
      const shown = document.querySelector('[data-setup-host="settings"]')?.textContent ?? "";
      for (const text of texts) if (shown.includes(text) && !seen.includes(text)) seen.push(text);
    };
    new MutationObserver(look).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, FAILURE_TEXTS);
  return () => page.evaluate(() => (globalThis as { failuresSeen?: string[] }).failuresSeen ?? []);
}

async function expectConnectedWithoutAClick(
  page: Page,
  failures: () => Promise<readonly string[]>,
): Promise<void> {
  await expect.soft(trainingRow(page)).toContainText(WAITS_FOR_THE_REPLY);
  await page.screenshot({ path: test.info().outputPath("while-the-reply-runs.png") });
  await rest(page);
  endReply();
  await expect(trainingRow(page), "the sign-in works after the reply").toContainText(
    "Connected · where your rides come from",
    { timeout: CONNECTS_AFTER_REPLY_MS },
  );
  await expect(settingsSetup(page).locator('[data-setup-panel="training-recovery"]')).toHaveCount(
    0,
  );
  await rest(page);
  await page.screenshot({ path: test.info().outputPath("after-the-reply.png") });
  expect(await failures(), "Settings never said that the sign-in failed").toEqual([]);
  await expect(page.locator("[data-sync-chip]"), "the sync goes on by itself").toHaveAttribute(
    "data-status",
    "synced",
    { timeout: 40_000 },
  );
}

test("a sign-in during a long first reply connects by itself when the reply ends", async ({
  app,
}) => {
  test.setTimeout(TEST_LIMIT_MS);
  await startLongReply(app.page);
  const failures = await watchFailureTexts(app.page);
  await signIn(app.page);
  await app.page.waitForTimeout(REPLY_RUNS_ON_MS);
  await expectConnectedWithoutAClick(app.page, failures);
});

test("Sign in again during a reply connects and shows no failure", async ({ app }) => {
  test.setTimeout(TEST_LIMIT_MS);
  await endFirstRefresh(app.page);
  await saveOldSignIn(app.page);
  intervals.refusesOldSignIn = true;
  await app.page.reload();
  await openView(app.page, "Settings");
  await expect(trainingRow(app.page)).toContainText("Sign in again", { timeout: 30_000 });
  await openView(app.page, "Coach");
  await startLongReply(app.page);
  await signIn(app.page);
  await app.page.waitForTimeout(8_000);
  const failures = await watchFailureTexts(app.page);
  await expectConnectedWithoutAClick(app.page, failures);
});

test("a sign-in during a later reply is kept and connects when the reply ends", async ({ app }) => {
  test.setTimeout(TEST_LIMIT_MS);
  await endFirstRefresh(app.page);
  await startLongReply(app.page);
  const failures = await watchFailureTexts(app.page);
  await signIn(app.page);
  await app.page.waitForTimeout(8_000);
  await expectConnectedWithoutAClick(app.page, failures);
});

test("Disconnect while the sign-in waits for the first reply removes it for good", async ({
  app,
}) => {
  test.setTimeout(TEST_LIMIT_MS);
  await startLongReply(app.page);
  await signIn(app.page);
  const row = trainingRow(app.page);
  await expect(row.getByRole("button", { name: "Disconnect Intervals.icu" })).toBeEnabled({
    timeout: 30_000,
  });
  await app.page.waitForTimeout(8_000);
  await row.getByRole("button", { name: "Disconnect Intervals.icu" }).click();
  await rest(app.page);
  const usesBeforeDisconnect = intervals.newSignInUses;
  const confirm = settingsSetup(app.page).getByRole("button", { name: "Disconnect", exact: true });
  await confirm.click();
  await expect(row, "Disconnect answers while the reply still runs").toHaveAttribute(
    "data-state",
    "pending",
    { timeout: DISCONNECTS_WITHIN_MS },
  );
  await expect
    .poll(() => savedSignInState(app.page), { timeout: DISCONNECTS_WITHIN_MS })
    .toBe("missing");
  await app.page.screenshot({ path: test.info().outputPath("disconnected.png") });

  await app.page.waitForTimeout(WOULD_BE_SENT_AGAIN_MS);
  endReply();
  await app.page.waitForTimeout(WOULD_BE_SENT_AGAIN_MS);
  expect(await savedSignInState(app.page)).toBe("missing");
  await expect(row).toHaveAttribute("data-state", "pending");
  expect(intervals.newSignInUses, "the removed sign-in is not used again").toBe(
    usesBeforeDisconnect,
  );
});

test("Quit ends the app while the sign-in waits for a reply that still runs", async ({ app }) => {
  test.setTimeout(TEST_LIMIT_MS);
  await startLongReply(app.page);
  await signIn(app.page);
  await expect(trainingRow(app.page)).toContainText(WAITS_FOR_THE_REPLY, { timeout: 30_000 });
  await app.page.waitForTimeout(8_000);
  const running = app.application.process();
  await app.application.evaluate(({ app: desktop }) => desktop.quit());
  await expect
    .poll(() => running.exitCode, {
      message: "Quit waits for neither the reply nor the sign-in",
      timeout: QUITS_WITHIN_MS,
    })
    .toBe(0);
});
