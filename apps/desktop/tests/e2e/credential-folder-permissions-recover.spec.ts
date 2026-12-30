import { chmod, lstat, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect } from "@playwright/test";
import { fillApiKeyPanel, openSettingsApiKeyPanel, openView } from "../helpers/coach-setup.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";

const QUESTION = "How should I ride tomorrow?";
const ANSWER = "Ride easy for an hour tomorrow.";
const STEP_REST_MS = process.env.ENDURAGENT_E2E_VIDEO === "1" ? 2_500 : 0;
const WRONG_MODE = 0o755;
const RIGHT_MODE = 0o700;

const credentialFolder = (athleteHome: string) => join(dirname(athleteHome), "u", "credentials-v1");

const modeOf = async (path: string) => (await lstat(path)).mode & 0o777;

for (const { name, mode } of [
  { name: "a key folder that other users can read", mode: WRONG_MODE },
  { name: "a key folder with the right mode", mode: RIGHT_MODE },
]) {
  const test = realCoachAppTest({
    timezone: "UTC",
    reply: () => ANSWER,
    prepareHome: async (athleteHome) => {
      const folder = credentialFolder(athleteHome);
      await mkdir(folder);
      await chmod(folder, mode);
    },
  });

  test(`${name} does not stop the athlete from saving a key`, async ({ app }) => {
    test.skip(process.platform === "win32", "Windows folders have no such mode");
    test.setTimeout(120_000);
    const rest = () => app.page.waitForTimeout(STEP_REST_MS);

    await expect(app.page.locator("[data-shell]")).toHaveAttribute("data-shell", "app", {
      timeout: 45_000,
    });
    await rest();
    await openView(app.page, "Settings");
    await rest();
    const panel = await openSettingsApiKeyPanel(app.page);
    await rest();
    await fillApiKeyPanel(app.page, panel, "settings", {
      provider: "DeepSeek",
      slot: "deepseek",
      key: `sk-${"0".repeat(32)}`,
    });
    await rest();
    await expect(panel, "the key is saved and its form closes").toHaveCount(0);
    expect(await modeOf(credentialFolder(app.athleteHome))).toBe(RIGHT_MODE);
    await rest();

    await openView(app.page, "Coach");
    const chat = newChatPage(app.page);
    await chat.say(QUESTION);
    await expect(chat.coachMessages, "Coach answers with the saved key").toContainText([ANSWER], {
      timeout: 30_000,
    });
    await rest();
  });
}
