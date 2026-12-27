import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { coachSetupCard, openView, settingsSetup } from "./coach-setup.js";
import type { FreeCoachDesktop, FreeCoachFakes } from "./free-coach-app.js";
import { FREE_COACH_REPLY, OWN_AI_REPLY } from "./fake-openrouter.js";
import { newChatPage } from "./new-chat-page.js";
import type { CapturedUsageEvent, WorkerRecorder } from "./usage-events-worker.js";

export const COPY = {
  continueWithGoogle: "Continue with Google (Free Coach)",
  ownAi: "Or use your own AI",
  low: (credits: number) => `${credits} free credits left.`,
  creditsLeft: (credits: number) => `${credits} credits left`,
  notEnoughRow: (credits: number) => `${credits} credits left · not enough for a reply`,
  out: "Your free credits are used up.",
  notEnough: "Not enough free credits left for a reply.",
  otherDevice: "Free Coach is signed in on another device.",
  otherDeviceRow: "Signed in on another device",
  unavailable: "Free Coach is unavailable right now.",
  buyMessage: "Credit packs aren’t ready yet, so connect your own AI to keep coaching.",
  paused: "Free credits are paused this month.",
  pausedSubtitle: "Free credits are paused this month",
  notFinished: "Sign-in was not finished.",
  tooManySignIns: "Too many sign-ins, so try again later.",
  cantBeReached: "Free Coach can’t be reached, so try again later.",
  deleteFailed: /^The account wasn’t deleted, and nothing changed on this (Mac|PC)\.$/u,
  deleteGoogleWait: "Finish signing in with Google in your browser to delete the account.",
  privacyAccount: /You used Free Coach on this (Mac|PC) before\./u,
  privacyDeleted: "Your Enduragent account was deleted.",
  heldMessage: "Not sent · waits until your AI works",
} as const;

export const API_KEY_LANE = { slot: "anthropic", key: `sk-ant-api03-${"0".repeat(80)}` } as const;

const WORKER_KEYS = new Set(["surface", "app_version", "os", "os_version", "arch", "country"]);

export function chatNotice(page: Page, kind: string): Locator {
  return page.locator(`[data-chat-notice="${kind}"]`);
}

const REPLYING = '[aria-label="Stop responding"]';

interface Watched {
  total: number;
  since: number;
}

type WatchedPage = typeof globalThis & { watchedOnScreen?: Watched[] };

async function watchOnScreen(
  page: Page,
  check: {
    readonly kind: "all-selectors" | "coach-route-text" | "buttons-overlap";
    readonly args: readonly string[];
  },
): Promise<() => Promise<number>> {
  const index = await page.evaluate(({ kind, args }) => {
    const coachRoute = (): string =>
      [...document.querySelectorAll('section[aria-label="Coach"]')]
        .map((section) => section.textContent ?? "")
        .find((content) => content.includes("Coach route")) ?? "";
    const boxesOf = (name: string): DOMRect[] =>
      [...document.querySelectorAll("button")]
        .filter((button) => button.textContent?.trim() === name)
        .map((button) => button.getBoundingClientRect());
    const overlap = (): boolean => {
      const [over = "", ...under] = args;
      return boxesOf(over).some((top) =>
        under
          .flatMap(boxesOf)
          .some(
            (box) =>
              top.top < box.bottom &&
              box.top < top.bottom &&
              top.left < box.right &&
              box.left < top.right,
          ),
      );
    };
    const holds = (): boolean =>
      kind === "all-selectors"
        ? args.every((selector) => document.querySelector(selector) !== null)
        : kind === "buttons-overlap"
          ? overlap()
          : args.some((wanted) => coachRoute().includes(wanted));
    const all = ((globalThis as WatchedPage).watchedOnScreen ??= []);
    const seen: Watched = { total: 0, since: -1 };
    all.push(seen);
    const look = (): void => {
      const now = performance.now();
      if (seen.since >= 0) seen.total += now - seen.since;
      seen.since = holds() ? now : -1;
      requestAnimationFrame(look);
    };
    look();
    return all.length - 1;
  }, check);
  return () =>
    page.evaluate(
      (index) => (globalThis as WatchedPage).watchedOnScreen?.[index]?.total ?? 0,
      index,
    );
}

export function watchShownTogether(
  page: Page,
  first: string,
  second: string = REPLYING,
): Promise<() => Promise<number>> {
  return watchOnScreen(page, { kind: "all-selectors", args: [first, second] });
}

export function watchCoachSectionText(
  page: Page,
  texts: readonly string[],
): Promise<() => Promise<number>> {
  return watchOnScreen(page, { kind: "coach-route-text", args: texts });
}

export function watchButtonsCovered(
  page: Page,
  over: string,
  under: readonly string[],
): Promise<() => Promise<number>> {
  return watchOnScreen(page, { kind: "buttons-overlap", args: [over, ...under] });
}

interface AiStatusRow {
  readonly tone: string | null;
  readonly text: string | null;
}

type AiStatusPage = typeof globalThis & { aiStatusChanges?: AiStatusRow[][] };

export async function watchAiStatus(page: Page): Promise<() => Promise<AiStatusRow[][]>> {
  await page.evaluate(() => {
    const rows = (): AiStatusRow[] =>
      [...document.querySelectorAll('[data-coach-card-receipt="setup-ai"]')].map((row) => ({
        tone: row.getAttribute("data-tone"),
        text: row.textContent,
      }));
    const changes: AiStatusRow[][] = [];
    (globalThis as AiStatusPage).aiStatusChanges = changes;
    let last = JSON.stringify(rows());
    new MutationObserver(() => {
      const now = rows();
      const key = JSON.stringify(now);
      if (key === last) return;
      last = key;
      changes.push(now);
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["data-tone"],
    });
  });
  return () => page.evaluate(() => (globalThis as AiStatusPage).aiStatusChanges ?? []);
}

type DeleteWatchPage = typeof globalThis & { deleteWithoutResult?: number };

export async function countCommitsWithDeleteWithoutResult(
  page: Page,
): Promise<() => Promise<number>> {
  await page.evaluate((deleted) => {
    const watched = globalThis as DeleteWatchPage;
    watched.deleteWithoutResult = 0;
    const look = (): void => {
      const row = document.querySelector("[data-free-coach-account]");
      const dialog = document.querySelector("[data-inline-confirmation]");
      if (row !== null && dialog === null && !(row.textContent ?? "").includes(deleted)) {
        watched.deleteWithoutResult = (watched.deleteWithoutResult ?? 0) + 1;
      }
    };
    new MutationObserver(look).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });
    look();
  }, COPY.privacyDeleted);
  return () => page.evaluate(() => (globalThis as DeleteWatchPage).deleteWithoutResult ?? 0);
}

export function coachSection(page: Page): Locator {
  return page.locator('section[aria-label="Coach"]').filter({ hasText: "Coach route" });
}

export const noticeSelector = (kind: string): string => `[data-chat-notice="${kind}"]`;

export async function expectMessageWaits(page: Page): Promise<void> {
  await expect(page.getByText(COPY.heldMessage, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop responding" })).toHaveCount(0);
  await expect(page.getByRole("log", { name: "Coach conversation" })).not.toContainText(
    "Coach is replying",
  );
}

export function freeCoachNotices(page: Page): Locator {
  return page.locator('[data-chat-notice^="free-coach"]');
}

export function freeCoachRow(page: Page): Locator {
  return settingsSetup(page).locator('[data-provider="enduragent-free"]');
}

export function privacyAccount(page: Page): Locator {
  return page.locator("[data-free-coach-account]");
}

export function aiPicker(page: Page): Locator {
  return coachLog(page).locator('[data-setup-panel="ai-picker"]').last();
}

export function coachLog(page: Page): Locator {
  return page.getByRole("log", { name: "Coach conversation" });
}

export async function continueWithGoogleInCoach(page: Page): Promise<number> {
  const freeCoach = coachLog(page).getByRole("button", { name: COPY.continueWithGoogle });
  const chooseAi = coachSetupCard(page).getByRole("button", { name: "Choose AI", exact: true });
  await expect(freeCoach.or(chooseAi).first()).toBeVisible({ timeout: 30_000 });
  let clicks = 0;
  if (!(await freeCoach.isVisible())) {
    await chooseAi.click();
    clicks += 1;
  }
  await freeCoach.click();
  return clicks + 1;
}

export async function chooseFreeCoachInSettings(page: Page): Promise<void> {
  await openView(page, "Settings");
  await settingsSetup(page).locator('[data-setup-trigger="ai"]').click();
  await page.locator('[data-setup-menu="ai"] [data-lane="free-coach"]').click();
}

export async function finishGrant(device: FreeCoachDesktop, fakes: FreeCoachFakes): Promise<void> {
  const reads = fakes.openRouter.keyReadCount();
  await device.answerGoogle();
  await expect
    .poll(() => fakes.openRouter.keyReadCount(), { timeout: 30_000 })
    .toBeGreaterThan(reads);
}

export async function signInFromCoach(
  device: FreeCoachDesktop,
  fakes: FreeCoachFakes,
  credits: number,
): Promise<void> {
  fakes.account.setCredits(credits);
  await continueWithGoogleInCoach(device.page);
  await finishGrant(device, fakes);
}

export async function askCoach(page: Page, text: string, reply = FREE_COACH_REPLY): Promise<void> {
  const chat = newChatPage(page);
  const replies = await chat.coachMessages.getByText(reply, { exact: true }).count();
  await chat.say(text);
  await expect(chat.coachMessages.getByText(reply, { exact: true })).toHaveCount(replies + 1, {
    timeout: 30_000,
  });
}

export async function saveApiKey(panel: Locator): Promise<void> {
  await panel.locator(`input[data-slot="${API_KEY_LANE.slot}"]`).fill(API_KEY_LANE.key);
  await panel.getByRole("button", { name: "Save API key", exact: true }).click();
}

export async function connectApiKeyFromPicker(page: Page): Promise<void> {
  await aiPicker(page).getByRole("button", { name: "Use an API key instead", exact: true }).click();
  const panel = coachLog(page).locator('[data-setup-panel="api-key"]').last();
  await expect(panel).toBeVisible();
  await saveApiKey(panel);
  await expect(panel).toHaveCount(0, { timeout: 30_000 });
}

export async function connectApiKeyInSettings(page: Page): Promise<void> {
  await openView(page, "Settings");
  const setup = settingsSetup(page);
  await setup.locator('[data-setup-trigger="ai"]').click();
  await page.locator('[data-setup-menu="ai"] [data-lane="api-key"]').click();
  const panel = setup.locator('[data-setup-panel="api-key"]');
  await expect(panel).toBeVisible();
  await saveApiKey(panel);
  await expect(panel).toHaveCount(0, { timeout: 30_000 });
}

export function ownAiReplied(fakes: FreeCoachFakes): number {
  return fakes.openRouter.chats.filter((chat) => !chat.freeCoach && chat.turn).length;
}

export { FREE_COACH_REPLY, OWN_AI_REPLY };

export function eventFields(event: CapturedUsageEvent): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(event.properties).filter(
      ([key]) => !WORKER_KEYS.has(key) && !key.startsWith("$"),
    ),
  );
}

export function captured(worker: WorkerRecorder, name: string): Record<string, unknown>[] {
  return worker.captured.filter((event) => event.event === name).map(eventFields);
}

export async function filesHolding(roots: readonly string[], text: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (folder: string): Promise<void> => {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && (await readFile(path).catch(() => Buffer.alloc(0))).includes(text))
        found.push(path);
    }
  };
  for (const root of roots) await walk(root);
  return found;
}
