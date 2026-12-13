import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  expect,
  type Browser,
  type Locator,
  type Page,
  type PlaywrightWorkerArgs,
} from "@playwright/test";
import type { PlanChangeIntent } from "@enduragent/coach-contract";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "./desktop-fixture.js";
import { backendChatFeed } from "./backend-chat-feed.js";
import type { NewChatFeed } from "./new-chat-feed.js";
import { createMemoryPlanCalendar } from "./plan-calendar-fake.js";
import { PlanCreationBackend } from "./plan-creation-backend.js";

const token = "c".repeat(43);
const seedDay = "1998-01-05";
const shots = process.env.CALENDAR_SHOTS_DIR;

export type Playwright = PlaywrightWorkerArgs["playwright"];

export interface Scenario {
  readonly calendar: ReturnType<typeof createMemoryPlanCalendar>;
  readonly backend: PlanCreationBackend;
  readonly fixture: RunningDesktopFixture;
  readonly scratch: string;
  browser: Browser;
  page: Page;
}

export function isoDay(dateKey: number): string {
  const text = String(dateKey);
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
}

export function minutesOf(structureJson: string): number {
  const structure: unknown = JSON.parse(structureJson);
  if (structure === null || typeof structure !== "object" || !("minutes" in structure))
    throw new TypeError("Stored Workout has no length");
  return Number(structure.minutes);
}

export function rideKey(index: number): string {
  return String(index).padStart(2, "0").repeat(32);
}

export async function showPlan(backend: PlanCreationBackend, feed: NewChatFeed): Promise<void> {
  const { active, calendarConnected, changesPaused, creation, changes } = await backend.library();
  if (active === null) throw new TypeError("No Plan is active");
  const { supportingEventCandidates: _candidates, ...plan } = active;
  const pending = changes.filter(({ status }) => status === "pending");
  feed.show({
    plan: { calendarConnected, changesPaused, creation, active: plan, pending, decided: [] },
    planPlaces: pending.map(({ changeId }) => ({ changeId, afterSeq: null })),
  });
}

export async function launch(
  playwright: Playwright,
  prepare: (
    backend: PlanCreationBackend,
    calendar: ReturnType<typeof createMemoryPlanCalendar>,
    databasePath: string,
  ) => Promise<string>,
  colorScheme: "light" | "dark" = "light",
  options: {
    readonly waitForApprove?: boolean;
    readonly keepsDraftText?: boolean;
    readonly extraEnv?: Readonly<Record<string, string>>;
    readonly syncKicksCalendar?: boolean;
    readonly wrapScript?: (script: DesktopFixtureScript) => DesktopFixtureScript;
    readonly turnStartDelayMs?: number;
    readonly proactiveCards?: boolean;
    readonly calendarConnected?: boolean;
    readonly chatFeed?: NewChatFeed;
  } = {},
): Promise<Scenario> {
  const scratch = await mkdtemp(join(tmpdir(), "calendar-page-"));
  const calendar = createMemoryPlanCalendar();
  const databasePath = join(scratch, "store.db");
  const backend = new PlanCreationBackend(databasePath, false, {
    calendar,
    calendarConnected: options.calendarConnected ?? true,
    waitForApprove: options.waitForApprove ?? false,
    keepsDraftText: options.keepsDraftText ?? false,
    syncKicksCalendar: options.syncKicksCalendar ?? false,
    turnStartDelayMs: options.turnStartDelayMs ?? 0,
    proactiveCards: options.proactiveCards ?? false,
  });
  let fixture: RunningDesktopFixture | undefined;
  try {
    backend.setCivilDate(seedDay);
    await backend.open();
    const today = await prepare(backend, calendar, databasePath);
    const followed = options.chatFeed === undefined ? backendChatFeed() : undefined;
    await followed?.follow(backend);
    fixture = await launchDesktopFixture({
      script: options.wrapScript?.(backend.script) ?? backend.script,
      token,
      width: 1280,
      height: 860,
      colorScheme,
      reducedMotion: true,
      hidden: true,
      routeChatAttachmentComposer: true,
      ...(options.extraEnv === undefined ? {} : { extraEnv: options.extraEnv }),
      chatFeed: options.chatFeed ?? followed,
    });
    return {
      calendar,
      backend,
      fixture,
      scratch,
      ...(await connect(playwright, fixture, today, colorScheme)),
    };
  } catch (error) {
    try {
      await fixture?.close();
    } finally {
      try {
        await backend.close();
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    }
    throw error;
  }
}

async function connect(
  playwright: Playwright,
  fixture: RunningDesktopFixture,
  today: string,
  colorScheme: "light" | "dark" = "light",
): Promise<{ browser: Browser; page: Page }> {
  await fixture.setViewport(1280, 860);
  const browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
  const page = browser
    .contexts()[0]
    ?.pages()
    .find((candidate) => candidate.url().startsWith("enduragent://app/"));
  if (page === undefined) throw new TypeError("Calendar renderer is unavailable");
  await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
    timeout: 30_000,
  });
  await page.clock.setFixedTime(new Date(`${today}T12:00:00Z`));
  await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
  return { browser, page };
}

export async function relaunch(playwright: Playwright, scenario: Scenario, today: string) {
  await scenario.browser.close();
  await scenario.fixture.relaunch(() => scenario.backend.reopen());
  Object.assign(scenario, await connect(playwright, scenario.fixture, today));
}

export async function close(scenario: Scenario) {
  await scenario.browser.close().catch(() => {});
  try {
    expect(await scenario.fixture.close()).toEqual({ livePids: [], listenerCount: 0 });
  } finally {
    try {
      await scenario.backend.close();
    } finally {
      await rm(scenario.scratch, { recursive: true, force: true });
    }
  }
}

export async function openCalendar(scenario: Scenario) {
  const entry = scenario.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Calendar", exact: true });
  await expect(entry, "the sidebar has no Calendar page").toBeVisible();
  await entry.click();
  await expect(scenario.page.locator('[data-calendar-state="ready"]')).toBeVisible();
}

export async function openWorkoutCard(page: Page, card: Locator) {
  await card.click();
  const details = page
    .locator('[data-parity="life-happened-popover"]')
    .getByRole("button", { name: "Workout details", exact: true });
  const sheet = page.locator("[data-workout-sheet], [data-change-sheet]");
  await expect(details.or(sheet).first()).toBeVisible();
  if (await details.isVisible()) await details.click();
  await expect(sheet.first()).toBeVisible();
}

export async function askCoachToChange(page: Page) {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Calendar", exact: true })
    .click();
  await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
  await page
    .locator("[data-approve-sheet]")
    .getByRole("button", { name: "Not now", exact: true })
    .click();
  await page.getByRole("button", { name: /^Week 1, /u }).click();
  await openWorkoutCard(page, page.locator("[data-workout-id]").first());
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
    .click();
  await expect(page.locator("#message")).toHaveValue(
    /^Please change my ride on (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]+:$/u,
  );
}

export async function askForChange(
  scenario: { readonly page: Page; readonly backend: PlanCreationBackend },
  text: string,
  intent: PlanChangeIntent,
) {
  scenario.backend.checker.understand(text, intent);
  await askCoachToChange(scenario.page);
  await scenario.page.locator("#message").fill(text);
  await scenario.page.getByRole("button", { name: "Send message", exact: true }).click();
  await scenario.page
    .getByRole("region", { name: "Did I read this right?", exact: true })
    .getByRole("button", { name: "See changes", exact: true })
    .click();
}

export async function snap(scenario: Scenario, name: string, part?: Locator) {
  if (shots === undefined) return;
  await mkdir(shots, { recursive: true });
  const path = join(shots, `${name}.png`);
  if (part === undefined) await scenario.page.screenshot({ path, fullPage: true });
  else await part.screenshot({ path });
}

export function cell(scenario: Scenario, dateKey: number) {
  return scenario.page.locator(`[role="cell"][data-date-key="${dateKey}"]`);
}
