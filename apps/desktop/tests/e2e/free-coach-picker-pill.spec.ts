import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coachSetupCard } from "../helpers/coach-setup.js";
import { expect, test } from "../helpers/free-coach-app.js";
import { COPY, aiPicker, coachLog, watchButtonsCovered } from "../helpers/free-coach-steps.js";
import { newChatPage } from "../helpers/new-chat-page.js";

test.describe.configure({ timeout: 150_000 });

const PICKER_FOOT = ["Use an API key instead", "Cancel"];

async function standInClaude(): Promise<{ readonly path: string; remove(): Promise<void> }> {
  const folder = await mkdtemp(join(tmpdir(), "enduragent-stand-in-claude-"));
  const path = join(folder, "claude");
  const script = [
    "#!/bin/sh",
    'if [ "$1" = "--version" ]; then',
    '  echo "2.1.999 (Claude Code)"',
    "  exit 0",
    "fi",
    "exit 1",
    "",
  ];
  await writeFile(path, script.join("\n"));
  await chmod(path, 0o755);
  return { path, remove: () => rm(folder, { recursive: true, force: true }) };
}

test("with Claude Code on this computer, Jump to latest never covers the AI choice in Chat, also after scrolling up (SC-006 flow)", async ({
  openDevice,
  fakes,
}) => {
  const claude = await standInClaude();
  try {
    const device = await openDevice({ name: "a", env: { CLAUDE_CLI_PATH: claude.path } });
    const { page } = device;
    const chat = newChatPage(page);
    fakes.credits.grants.push({ kind: "error", code: "grants_paused" });
    const covered = await watchButtonsCovered(page, "Jump to latest", PICKER_FOOT);
    await coachSetupCard(page).getByRole("button", { name: "Choose AI", exact: true }).click();
    await expect(aiPicker(page).getByText("Claude Code").first()).toBeVisible();
    await aiPicker(page).getByRole("button", { name: COPY.continueWithGoogle }).click();
    await device.answerGoogle();
    await expect(page.locator('[data-free-coach-result="paused"]')).toContainText(COPY.paused);
    const foot = aiPicker(page).getByRole("button", { name: "Use an API key instead" });
    await expect(foot).toBeVisible();

    await coachLog(page).hover();
    await page.mouse.wheel(0, -2_000);
    await expect.poll(() => coachLog(page).evaluate((log) => log.scrollTop)).toBe(0);
    await page.waitForTimeout(300);
    await expect(chat.jumpToLatest).toHaveCount(0);
    expect(await covered()).toBe(0);
  } finally {
    await claude.remove();
  }
});
