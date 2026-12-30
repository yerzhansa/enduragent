import { lstat, mkdir, rename, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, type Locator } from "@playwright/test";
import {
  coachSetupCard,
  fillApiKeyPanel,
  openCoachApiKeyPanel,
  openSettingsApiKeyPanel,
  openView,
} from "../helpers/coach-setup.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest, type RealCoachApp } from "../helpers/real-coach-app.js";

const ANSWER = "Ride easy for an hour tomorrow.";
const STEP_REST_MS = process.env.ENDURAGENT_E2E_VIDEO === "1" ? 2_500 : 0;
const KEY = { provider: "DeepSeek", slot: "deepseek", key: `sk-${"0".repeat(32)}` };
const HOW_TO_FIX = "How to fix the key folder";
const FIX =
  "Rename that folder and restart Enduragent. If keys are missing after that, add them again.";
const USER_DATA_IN_HOME =
  process.platform === "darwin"
    ? join("Library", "Application Support", "@enduragent", "desktop")
    : join(".config", "@enduragent", "desktop");
const KEY_FOLDER_IN_HOME = join(USER_DATA_IN_HOME, "credentials-v1");
const SENTENCE = `Enduragent can’t use its key folder ~/${KEY_FOLDER_IN_HOME}.`;

const madeUpHome = (athleteHome: string) => join(dirname(athleteHome), "Users", "alex");
const keyFolder = (athleteHome: string) => join(madeUpHome(athleteHome), KEY_FOLDER_IN_HOME);

async function putLink(athleteHome: string): Promise<void> {
  const elsewhere = join(madeUpHome(athleteHome), "elsewhere");
  await mkdir(elsewhere, { mode: 0o700 });
  await symlink(elsewhere, keyFolder(athleteHome));
}

function appInMadeUpHome(prepareKeyFolder: (athleteHome: string) => Promise<void>) {
  let home = "";
  return realCoachAppTest({
    timezone: "UTC",
    reply: () => ANSWER,
    prepareHome: async (athleteHome) => {
      home = madeUpHome(athleteHome);
      await mkdir(join(home, USER_DATA_IN_HOME), { recursive: true, mode: 0o700 });
      await prepareKeyFolder(athleteHome);
    },
    launch: () => ({
      environment: {
        HOME: home,
        ENDURAGENT_DEVELOPMENT_USER_DATA: join(home, USER_DATA_IN_HOME),
      },
      nodeArguments: [],
    }),
  });
}

const rest = (app: RealCoachApp) => app.page.waitForTimeout(STEP_REST_MS);

async function expectOpenInMadeUpHome(app: RealCoachApp): Promise<void> {
  expect(await app.application.evaluate(({ app: electron }) => electron.getPath("userData"))).toBe(
    dirname(keyFolder(app.athleteHome)),
  );
  await expect(app.page.locator("[data-shell]")).toHaveAttribute("data-shell", "app", {
    timeout: 45_000,
  });
  await rest(app);
}

async function expectNamed(app: RealCoachApp, line: Locator): Promise<void> {
  await expect(line).toBeVisible({ timeout: 30_000 });
  await line.scrollIntoViewIfNeeded();
  await rest(app);
  await expect(line).toContainText(SENTENCE);
  await line.getByRole("button", { name: HOW_TO_FIX, exact: true }).hover();
  const help = app.page.locator('[data-slot="info-tooltip-content"]');
  await expect(help).toContainText(HOW_TO_FIX);
  await expect(help).toContainText(FIX);
  await rest(app);
  await app.page.mouse.move(0, 0);
  await expect(help).toHaveCount(0);
}

const badAtStart = appInMadeUpHome(putLink);
const badLater = appInMadeUpHome(async () => undefined);

badAtStart(
  "a link in place of the key folder is named with how to fix it, and a key is saved after that",
  async ({ app }) => {
    badAtStart.skip(process.platform === "win32", "the made-up home folder is a Mac or Linux one");
    badAtStart.setTimeout(180_000);
    await expectOpenInMadeUpHome(app);
    await fillApiKeyPanel(app.page, await openCoachApiKeyPanel(app.page), "coach", KEY);
    await expectNamed(app, coachSetupCard(app.page).locator("#onboarding-error-coach"));
    await openView(app.page, "Settings");
    await expectNamed(app, app.page.locator("[data-credential-feedback]").getByRole("status"));

    const folder = keyFolder(app.athleteHome);
    await rename(folder, `${folder} old`);
    await app.relaunch();
    await rest(app);
    expect((await lstat(folder)).isDirectory()).toBe(true);
    const chat = newChatPage(app.page);
    await chat.say("How should I ride tomorrow?");
    await expect(chat.coachMessages, "Coach answers with the saved key").toContainText([ANSWER], {
      timeout: 30_000,
    });
    await rest(app);
    await openView(app.page, "Settings");
    await expect(app.page.locator('[data-setup-delete="deepseek"]')).toBeEnabled({
      timeout: 30_000,
    });
    await expect(app.page.locator("[data-credential-feedback]")).toHaveCount(0);
    await rest(app);
  },
);

badLater(
  "a key folder that turns into a link while the app runs is named when Settings saves a key",
  async ({ app }) => {
    badLater.skip(process.platform === "win32", "the made-up home folder is a Mac or Linux one");
    badLater.setTimeout(120_000);
    await expectOpenInMadeUpHome(app);
    await app.onboard();
    await openView(app.page, "Settings");
    const panel = await openSettingsApiKeyPanel(app.page);
    await rest(app);

    const folder = keyFolder(app.athleteHome);
    await rename(folder, `${folder} good`);
    await putLink(app.athleteHome);
    await fillApiKeyPanel(app.page, panel, "settings", KEY);
    await expectNamed(app, app.page.locator("#onboarding-error-settings"));
  },
);
