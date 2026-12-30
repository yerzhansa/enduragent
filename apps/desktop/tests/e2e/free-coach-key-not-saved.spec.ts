import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { coachSetupCard } from "../helpers/coach-setup.js";
import { expect, test } from "../helpers/free-coach-app.js";
import { watchFocusNeverLost } from "../helpers/focus-never-lost.js";
import { COPY, captured, coachLog } from "../helpers/free-coach-steps.js";
import { recordScreencast } from "../helpers/screencast.js";

test.describe.configure({ timeout: 150_000 });

const NOT_SAVED = "Google sign-in worked, but this Mac couldn’t save your Free Coach sign-in.";
const KEYCHAIN =
  "macOS encryption is unavailable. Make sure Keychain is available, then try again.";

async function pressWithKeys(page: Page, button: Locator): Promise<void> {
  await expect(button).toBeVisible({ timeout: 30_000 });
  await button.focus();
  await page.keyboard.press("Enter");
}

async function sampleBodyFocus(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const samples: { at: number; body: boolean }[] = [];
    Object.assign(globalThis, { bodyFocusSamples: samples });
    const sample = (): void => {
      const active = document.activeElement;
      samples.push({ at: performance.now(), body: active === null || active === document.body });
      if (samples.length < 5_000) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  return () =>
    page.evaluate(() => {
      const samples =
        (globalThis as { bodyFocusSamples?: { at: number; body: boolean }[] }).bodyFocusSamples ??
        [];
      let longest = 0;
      let since: number | null = null;
      for (const { at, body } of samples) {
        if (body) since ??= at;
        else since = null;
        if (since !== null) longest = Math.max(longest, at - since);
      }
      return longest;
    });
}

async function focusedName(page: Page): Promise<string> {
  return page.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
}

async function captureBothThemes(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await page.screenshot({ path: testInfo.outputPath(`${name}-light.png`) });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: testInfo.outputPath(`${name}-dark.png`) });
  await page.emulateMedia({ colorScheme: "light" });
}

test("a Google sign-in that works while the Mac keychain is locked says the sign-in was not saved, and Try again works once it unlocks @macos-only", async ({
  openDevice,
  fakes,
}, testInfo) => {
  const lockDirectory = await mkdtemp(join(tmpdir(), "enduragent-e2e-free-coach-lock-"));
  const lockMarker = join(lockDirectory, "keychain-locked");
  await writeFile(lockMarker, "locked\n");
  let stopVideo: ((path: string) => Promise<void>) | undefined;
  try {
    const device = await openDevice({
      env: { ENDURAGENT_ACCEPTANCE_KEYCHAIN_LOCK_FILE: lockMarker },
    });
    const { page } = device;
    await page.clock.setFixedTime(new Date("1998-08-26T12:00:00Z"));
    await page.reload();
    await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
      timeout: 45_000,
    });
    stopVideo = await recordScreencast(page.context(), page, { testInfo });
    fakes.account.setCredits(50);

    await pressWithKeys(
      page,
      coachSetupCard(page).getByRole("button", { name: "Choose AI", exact: true }),
    );
    await pressWithKeys(
      page,
      coachLog(page).getByRole("button", { name: COPY.continueWithGoogle }),
    );
    const longestOnBody = await sampleBodyFocus(page);
    await device.answerGoogle();

    const result = page.locator("[data-free-coach-result]");
    await expect(result).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500);
    const tryAgain = result.getByRole("button", { name: "Try again", exact: true });
    await expect(tryAgain).toBeFocused();
    expect(await longestOnBody(), "focus never rests on <body> as the result shows").toBeLessThan(
      250,
    );
    const stopWatch = await watchFocusNeverLost(page);
    await captureBothThemes(page, testInfo, "result");
    await expect(result).toHaveAttribute("data-free-coach-result", "not-saved");
    await expect(result).toContainText(NOT_SAVED);
    await expect(result).toContainText(KEYCHAIN);
    await expect(result).not.toContainText(COPY.notFinished);
    await expect(tryAgain).toBeFocused();
    expect(await focusedName(page)).toBe("Try again");
    expect(await stopWatch(), "Try again keeps focus while the result shows").toEqual([]);
    expect(fakes.credits.paths().filter((path) => path.endsWith("/google-grant"))).toHaveLength(1);
    expect(captured(fakes.worker, "provider_connected")).toEqual([]);

    await rm(lockMarker);
    await page.keyboard.press("Enter");
    await device.answerGoogle();
    await expect(result).toHaveCount(0, { timeout: 30_000 });
    await expect
      .poll(() => captured(fakes.worker, "provider_connected"), { timeout: 30_000 })
      .toEqual([{ provider: "enduragent-free" }]);
    await page.waitForTimeout(500);
    await captureBothThemes(page, testInfo, "signed-in");
  } finally {
    await stopVideo?.(testInfo.outputPath("video.webm"));
    await rm(lockDirectory, { recursive: true, force: true });
  }
});
