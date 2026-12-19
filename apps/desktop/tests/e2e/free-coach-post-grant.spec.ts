import { readFile, writeFile } from "node:fs/promises";
import type {
  ChatAction,
  ChatState,
  FreeCoachFailure,
  FreeCoachSignInOutcome,
  FreeCoachView,
} from "@enduragent/coach-contract";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { ACCEPTANCE_GOOGLE_CLIENT_ID, startFreeCoachFakes } from "../helpers/free-coach-app.js";
import { watchFocusNeverLost } from "../helpers/focus-never-lost.js";
import { COPY, captured, coachLog } from "../helpers/free-coach-steps.js";
import { chatRpcDefault, openFakeCoachChat, rpcReply } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed, type NewChatFeed } from "../helpers/new-chat-feed.js";
import { usageEventsEnv } from "../helpers/usage-events-worker.js";

test.describe.configure({ timeout: 150_000 });

const NOT_SWITCHED = "Google sign-in worked, but Free Coach couldn’t start.";
const NO_CREDITS = "This Google account doesn’t have enough free credits for a reply.";
const WAITING: ChatState["waiting"] = [
  {
    kind: "message",
    submissionId: "m1",
    text: "Plan Saturday's endurance ride.",
    attachments: [],
    answersQuestionId: null,
  },
];
const SIGNED_OUT: FreeCoachView = {
  state: "signed-out",
  selected: false,
  credits: null,
  stale: false,
  keyStored: false,
  usedBefore: false,
  catalog: null,
  signIn: null,
  erase: null,
  modelUpdate: null,
  lastFailure: null,
};

function failureOf(outcome: FreeCoachSignInOutcome): FreeCoachFailure | null {
  switch (outcome.status) {
    case "noCreditsKept":
    case "noCreditsUnchanged":
      return { kind: "no-credits" };
    case "not-saved":
      return { kind: "sign-in", reason: "not-saved", refusal: outcome.refusal };
    case "not-finished":
    case "not-switched":
    case "failed":
    case "rate-limited":
    case "unavailable":
      return { kind: "sign-in", reason: outcome.status };
    default:
      return null;
  }
}

function followFreeCoach(feed: NewChatFeed): void {
  feed.answer((action: ChatAction) => {
    if (action.kind !== "free-coach") return undefined;
    const { event } = action;
    if (event.kind === "sign-in-started") {
      feed.show({ freeCoach: { ...SIGNED_OUT, state: "signing-in" } });
    } else if (event.kind === "sign-in-phase") {
      feed.show({
        freeCoach: { ...SIGNED_OUT, state: "signing-in", signIn: { phase: event.phase } },
      });
    } else if (event.kind === "sign-in-ended") {
      const usedBefore = event.outcome.status.startsWith("noCredits");
      feed.show({
        freeCoach: { ...SIGNED_OUT, usedBefore, lastFailure: failureOf(event.outcome) },
      });
    }
    return { status: "accepted" };
  });
}

async function answerGoogle(authorizeLog: string): Promise<void> {
  await expect
    .poll(async () => (await readFile(authorizeLog, "utf8")).trim().length, { timeout: 20_000 })
    .toBeGreaterThan(0);
  const url = new URL((await readFile(authorizeLog, "utf8")).trim().split("\n").at(-1) ?? "");
  const callback = new URL(url.searchParams.get("redirect_uri") ?? "");
  callback.searchParams.set("code", "synthetic-google-code-1");
  callback.searchParams.set("state", url.searchParams.get("state") ?? "");
  await (await fetch(callback)).arrayBuffer();
}

async function pressWithKeys(page: Page, button: Locator): Promise<void> {
  await expect(button).toBeVisible({ timeout: 30_000 });
  await button.focus();
  await page.keyboard.press("Enter");
}

async function captureBothThemes(page: Page, testInfo: TestInfo): Promise<void> {
  await page.screenshot({ path: testInfo.outputPath("result-light.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: testInfo.outputPath("result-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });
}

const REFUSED = rpcReply({ schemaVersion: 3, status: "refused", reason: "credential-required" });
const NO_AI_CONFIG = (() => {
  const config = JSON.parse(chatRpcDefault({ method: "getRuntimeConfig", params: {} })[0] ?? "{}");
  return rpcReply({
    ...config,
    llm: { provider: "deepseek", model: "fixture", credential_configured: false },
  });
})();

async function signInWhileTheCoachRefuses(
  playwright: Parameters<typeof openFakeCoachChat>[0]["playwright"],
  testInfo: TestInfo,
  grant: "granted" | "no-credits",
) {
  const fakes = await startFreeCoachFakes();
  const authorizeLog = testInfo.outputPath("google-authorize.log");
  await writeFile(authorizeLog, "");
  if (grant === "no-credits") fakes.credits.grants.push({ kind: "no-credits" });
  else fakes.account.setCredits(50);
  const feed = createNewChatFeed({
    waiting: WAITING,
    sending: { kind: "no-ai" },
    freeCoach: SIGNED_OUT,
  });
  followFreeCoach(feed);
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    onRequest: (request) => {
      if (request.method === "getRuntimeConfig") return NO_AI_CONFIG;
      if (request.method === "configureRuntime") return REFUSED;
      return undefined;
    },
    launch: {
      extraEnv: {
        ...usageEventsEnv(fakes.worker),
        ENDURAGENT_ACCEPTANCE_CREDITS_ENDPOINT: fakes.credits.origin,
        ENDURAGENT_ACCEPTANCE_GOOGLE_CLIENT_ID: ACCEPTANCE_GOOGLE_CLIENT_ID,
        ENDURAGENT_ACCEPTANCE_GOOGLE_AUTHORIZE_LOG: authorizeLog,
        ENDURAGENT_ACCEPTANCE_FREE_COACH_OPENROUTER: fakes.openRouter.baseUrl,
        LANG: "en_US.UTF-8",
        TZ: "UTC",
      },
    },
  });
  const { page } = app;
  await page.clock.setFixedTime(new Date("1998-08-26T12:00:00Z"));
  await pressWithKeys(page, coachLog(page).getByRole("button", { name: COPY.continueWithGoogle }));
  await answerGoogle(authorizeLog);
  const result = page.locator("[data-free-coach-result]");
  await expect(result).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(500);
  return { app, fakes, page, result };
}

test("a granted sign-in the coach does not take says Free Coach couldn’t start, with Try again focused", async ({
  playwright,
}, testInfo) => {
  const { app, fakes, page, result } = await signInWhileTheCoachRefuses(
    playwright,
    testInfo,
    "granted",
  );
  try {
    const stopWatch = await watchFocusNeverLost(page);
    await captureBothThemes(page, testInfo);
    await expect(result).toHaveAttribute("data-free-coach-result", "not-switched");
    await expect(result.getByRole("status")).toHaveText(NOT_SWITCHED);
    await expect(result).not.toContainText(COPY.notFinished);
    await expect(result.getByRole("button", { name: "Try again", exact: true })).toBeFocused();
    expect(await stopWatch(), "Try again keeps focus while the result shows").toEqual([]);
    expect(captured(fakes.worker, "provider_connected")).toEqual([]);
  } finally {
    await app.close();
    await fakes.credits.close();
    await fakes.openRouter.close();
    await fakes.worker.close();
  }
});

test("a no-credits sign-in that cannot select Free Coach says the account has no free credits for a reply", async ({
  playwright,
}, testInfo) => {
  const { app, fakes, page, result } = await signInWhileTheCoachRefuses(
    playwright,
    testInfo,
    "no-credits",
  );
  try {
    const stopWatch = await watchFocusNeverLost(page);
    await captureBothThemes(page, testInfo);
    await expect(result).toHaveAttribute("data-free-coach-result", "no-credits");
    await expect(result.getByRole("status")).toHaveText(NO_CREDITS);
    await expect(result).not.toContainText(COPY.notFinished);
    await expect(result.getByRole("button", { name: "Buy credits", exact: true })).toBeFocused();
    await expect(
      result.getByRole("button", { name: "Choose another AI", exact: true }),
    ).toBeVisible();
    expect(await stopWatch(), "Buy credits keeps focus while the result shows").toEqual([]);
    expect(captured(fakes.worker, "provider_connected")).toEqual([]);
  } finally {
    await app.close();
    await fakes.credits.close();
    await fakes.openRouter.close();
    await fakes.worker.close();
  }
});
