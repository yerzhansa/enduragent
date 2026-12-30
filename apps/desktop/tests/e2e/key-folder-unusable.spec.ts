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
import { realCoachAppTest } from "../helpers/real-coach-app.js";

const ANSWER = "Ride easy for an hour tomorrow.";
const STEP_REST_MS = process.env.ENDURAGENT_E2E_VIDEO === "1" ? 2_500 : 0;
const KEY = { provider: "DeepSeek", slot: "deepseek", key: `sk-${"0".repeat(32)}` };
const SENTENCE =
  "Enduragent can’t use its key folder ~/Library/Application Support/@enduragent/desktop/credentials-v1.";
const FIX =
  "Rename that folder and restart Enduragent. It makes a new one, so add your keys again.";

const madeUpHome = (athleteHome: string) => join(dirname(athleteHome), "Users", "alex");
const userData = (home: string) =>
  join(home, "Library", "Application Support", "@enduragent", "desktop");
const keyFolder = (athleteHome: string) =>
  join(userData(madeUpHome(athleteHome)), "credentials-v1");

let home = "";
const test = realCoachAppTest({
  timezone: "UTC",
  reply: () => ANSWER,
  prepareHome: async (athleteHome) => {
    home = madeUpHome(athleteHome);
    await mkdir(userData(home), { recursive: true, mode: 0o700 });
    await mkdir(join(home, "elsewhere"), { mode: 0o700 });
    await symlink(join(home, "elsewhere"), keyFolder(athleteHome));
  },
  launch: () => ({
    environment: { HOME: home, ENDURAGENT_DEVELOPMENT_USER_DATA: userData(home) },
    nodeArguments: [],
  }),
});

test("a link in place of the key folder is named with how to fix it, and a key is saved after that", async ({
  app,
}) => {
  test.skip(process.platform === "win32", "the made-up home folder is a Mac one");
  test.setTimeout(180_000);
  const rest = () => app.page.waitForTimeout(STEP_REST_MS);
  const expectNamed = async (line: Locator): Promise<void> => {
    await expect(line).toContainText(SENTENCE);
    await rest();
    const info = line.getByRole("button", { name: "How to fix the key folder", exact: true });
    await info.hover();
    await expect(app.page.locator('[data-slot="info-tooltip-content"]')).toContainText(FIX);
    await rest();
    await app.page.mouse.move(0, 0);
    await expect(app.page.locator('[data-slot="info-tooltip-content"]')).toHaveCount(0);
  };

  expect(await app.application.evaluate(({ app: electron }) => electron.getPath("userData"))).toBe(
    userData(home),
  );
  await expect(app.page.locator("[data-shell]")).toHaveAttribute("data-shell", "app", {
    timeout: 45_000,
  });
  await rest();
  await fillApiKeyPanel(app.page, await openCoachApiKeyPanel(app.page), "coach", KEY);
  await expectNamed(coachSetupCard(app.page).locator("#onboarding-error-coach"));

  await openView(app.page, "Settings");
  await expectNamed(app.page.locator("[data-credential-feedback]").getByRole("status"));
  await fillApiKeyPanel(app.page, await openSettingsApiKeyPanel(app.page), "settings", KEY);
  await expectNamed(app.page.locator("#onboarding-error-settings"));

  const folder = keyFolder(app.athleteHome);
  await rename(folder, `${folder} old`);
  await app.relaunch();
  await rest();
  expect((await lstat(folder)).isDirectory()).toBe(true);
  const chat = newChatPage(app.page);
  await chat.say("How should I ride tomorrow?");
  await expect(chat.coachMessages, "Coach answers with the saved key").toContainText([ANSWER], {
    timeout: 30_000,
  });
  await rest();
  await openView(app.page, "Settings");
  await expect(app.page.locator('[data-setup-delete="deepseek"]')).toBeEnabled({ timeout: 30_000 });
  await expect(app.page.locator("[data-credential-feedback]")).toHaveCount(0);
  await rest();
});
