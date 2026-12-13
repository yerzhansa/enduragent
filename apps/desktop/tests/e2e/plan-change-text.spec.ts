import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { launchDesktopFixture, type RunningDesktopFixture } from "../helpers/desktop-fixture.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { planChangeChat, type PlanChangeChat } from "../helpers/plan-change-chat.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const token = "d".repeat(43);
const previews = fileURLToPath(new URL("./previews/plan-change-text/", import.meta.url));

interface Scenario {
  readonly backend: PlanCreationBackend;
  readonly chat: PlanChangeChat;
  readonly fixture: RunningDesktopFixture;
  readonly scratch: string;
  readonly colorScheme: "light" | "dark";
  readonly width: number;
  readonly seed: Awaited<ReturnType<PlanCreationBackend["seedActiveTraining"]>>;
  browser: Browser;
  page: Page;
}

type Playwright = PlaywrightWorkerArgs["playwright"];

async function connect(
  playwright: Playwright,
  fixture: RunningDesktopFixture,
  colorScheme: "light" | "dark",
  initializeAppearance = false,
) {
  const browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
  const page = browser
    .contexts()[0]
    ?.pages()
    .find((candidate) => candidate.url().startsWith("enduragent://app/"));
  if (page === undefined) throw new TypeError("Plan Change renderer is unavailable");
  await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
    timeout: 30_000,
  });
  await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
  if (initializeAppearance) {
    const navigation = page.getByRole("navigation", { name: "Main navigation" });
    await navigation.getByRole("button", { name: "Settings", exact: true }).click();
    const appearance = page
      .getByRole("group", { name: "Appearance", exact: true })
      .getByRole("button", { name: colorScheme === "light" ? "Light" : "Dark", exact: true });
    await appearance.click();
    await expect(appearance).toHaveAttribute("aria-pressed", "true");
    await navigation.getByRole("button", { name: "Coach", exact: true }).click();
  }
  await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
  expect(await page.evaluate(() => localStorage.getItem("enduragent.ui.appearance"))).toBe(
    colorScheme,
  );
  return { browser, page };
}

async function launch(
  playwright: Playwright,
  appearance: { readonly width: number; readonly colorScheme: "light" | "dark" },
): Promise<Scenario> {
  const scratch = await mkdtemp(join(tmpdir(), "plan-change-text-"));
  const backend = new PlanCreationBackend(join(scratch, "store.db"), false, {
    lightPlanList: true,
  });
  const chat = planChangeChat(backend);
  let fixture: RunningDesktopFixture | undefined;
  try {
    await backend.open();
    const seed = await backend.seedActiveTraining();
    await chat.showPlan();
    fixture = await launchDesktopFixture({
      script: chat.wrap(backend.script),
      chatFeed: chat.feed,
      token,
      width: appearance.width,
      height: 820,
      colorScheme: appearance.colorScheme,
      reducedMotion: true,
      hidden: true,
      routeChatAttachmentComposer: true,
    });
    await fixture.setViewport(appearance.width, 820);
    const connected = await connect(playwright, fixture, appearance.colorScheme, true);
    expect(await connected.page.evaluate(() => innerWidth)).toBe(appearance.width);
    return { backend, chat, fixture, scratch, seed, ...appearance, ...connected };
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

async function relaunch(scenario: Scenario, playwright: Playwright): Promise<void> {
  await scenario.browser.close();
  await scenario.fixture.relaunch(() => scenario.backend.reopen());
  await scenario.fixture.setViewport(scenario.width, 820);
  Object.assign(scenario, await connect(playwright, scenario.fixture, scenario.colorScheme));
  expect(await scenario.page.evaluate(() => innerWidth)).toBe(scenario.width);
}

async function capture(scenario: Scenario, name: string): Promise<void> {
  await mkdir(previews, { recursive: true });
  const screenshotPath = join(previews, `${name}-${scenario.width}-${scenario.colorScheme}.png`);
  await scenario.page.screenshot({ path: screenshotPath });
  await test.info().attach(`${name}-screenshot`, {
    path: screenshotPath,
    contentType: "image/png",
  });
  await test.info().attach(`${name}-dom`, {
    body: await scenario.page.content(),
    contentType: "text/html",
  });
  expect(
    await scenario.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
  await expect(scenario.page.locator("html")).toHaveAttribute("data-theme", scenario.colorScheme);
}

async function close(scenario: Scenario): Promise<void> {
  try {
    await test.info().attach("stored-plan-change", {
      body: JSON.stringify({
        card: await scenario.backend.card(),
        activation: await scenario.backend.inspectActivation(),
        requests: scenario.backend.creationRequests,
        seed: scenario.seed,
        library: await scenario.backend.library(),
        responses: scenario.backend.changeApplyResponses,
      }),
      contentType: "application/json",
    });
    await capture(scenario, "final");
  } finally {
    await scenario.browser.close().catch(() => {});
    try {
      const cleanup = await scenario.fixture.close();
      await test.info().attach("cleanup", {
        body: JSON.stringify(cleanup),
        contentType: "application/json",
      });
      expect(cleanup).toEqual({ livePids: [], listenerCount: 0 });
    } finally {
      try {
        await scenario.backend.close();
      } finally {
        await rm(scenario.scratch, { recursive: true, force: true });
      }
    }
  }
}

const appearances = [
  { width: 1180, colorScheme: "light" },
  { width: 1180, colorScheme: "dark" },
  { width: 720, colorScheme: "light" },
  { width: 720, colorScheme: "dark" },
] as const;
const durationTitle = "Limit weekday duration";
const durationText = "wednesdays at most 30 minutes";
const answers = [
  {
    text: "paint my bicycle blue",
    says: "Tell me again in a different way, with weekdays, time limits, or exact dates.",
    screenshot: "unsupported-reply",
  },
  {
    text: "wednesdays at most 30 minutes and my ftp is 220",
    says: "Ask for one change at a time.",
    screenshot: "combined-reply",
  },
  {
    text: "my ftp is 220",
    says: "Your FTP lives in intervals.icu; the app reads it at the next sync.",
    screenshot: "ftp-reply",
  },
] as const;

function planCards(scenario: Scenario) {
  return scenario.page.locator('[data-coach-card="plan-change"]');
}

function pendingCard(scenario: Scenario, title: string) {
  return scenario.page.getByRole("region", { name: title, exact: true }).and(planCards(scenario));
}

function sent(scenario: Scenario): string[] {
  return scenario.chat.feed.actions.flatMap((action) =>
    action.kind === "send" ? [action.text] : [],
  );
}

async function send(scenario: Scenario, text: string) {
  const before = sent(scenario).length;
  const { box, send, athleteMessages } = newChatPage(scenario.page);
  await box.fill(text);
  await send.click();
  await expect(box).toHaveValue("");
  await expect(athleteMessages.getByText(text, { exact: true }).last()).toBeVisible();
  await expect.poll(() => sent(scenario).slice(before)).toEqual([text]);
  expect(
    scenario.backend.creationRequests.filter(({ method }) => method === "plan_change.preview"),
    "the window previews no typed text; the Coach checks it in its reply",
  ).toEqual([]);
}

for (const appearance of appearances) {
  test(`sends typed changes to the Coach, shows its card, and answers the rest in words at ${appearance.width} in ${appearance.colorScheme}`, async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, appearance);
    try {
      const initial = await scenario.backend.inspectActivation();
      scenario.chat.reads(durationText, {
        intent: { kind: "weekday-duration", day: 3, minutes: 30 },
      });
      await send(scenario, durationText);
      const typed = pendingCard(scenario, durationTitle);
      await expect(typed).toBeVisible();
      await expect(planCards(scenario)).toHaveCount(1);
      const typedPreview = (await scenario.backend.library()).changes.find(
        (change) => change.status === "pending",
      );
      expect(typedPreview?.intent).toEqual({ kind: "weekday-duration", day: 3, minutes: 30 });
      expect(typedPreview?.diff).toHaveLength(4);
      const total = scenario.page.getByRole("rowheader", { name: /^(?:Plan totals|Week \d+)$/u });
      await expect(
        typed
          .getByRole("table", { name: "Before and after totals", exact: true })
          .getByRole("row")
          .filter({ hasNot: total }),
      ).toHaveCount(4);
      await typed.getByRole("heading").scrollIntoViewIfNeeded();
      await capture(scenario, "text-duration-preview");
      await relaunch(scenario, playwright);
      const restored = pendingCard(scenario, durationTitle);
      await expect(restored).toBeVisible();
      await restored.getByRole("button", { name: "View evidence", exact: true }).click();
      await expect(
        restored.getByRole("table", { name: "Source details", exact: true }),
      ).toBeVisible();
      await capture(scenario, "text-request-relaunched");
      await restored.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(pendingCard(scenario, durationTitle)).toHaveCount(0);
      await expect(
        scenario.page
          .locator('[data-coach-card-line="plan-change"]')
          .filter({ hasText: `Not applied · ${durationTitle}` }),
      ).toBeVisible();

      const planChanges = async () => {
        const { changes, decided } = await scenario.backend.library();
        return { changes, decided };
      };
      const changesBeforeAnswers = await planChanges();
      const coach = newChatPage(scenario.page);
      for (const answer of answers) {
        scenario.chat.reads(answer.text, { says: answer.says });
        await send(scenario, answer.text);
        await expect(coach.coachMessages.last()).toContainText(answer.says);
        await expect(planCards(scenario)).toHaveCount(0);
        await expect(coach.box).toBeEditable();
        expect(await planChanges()).toEqual(changesBeforeAnswers);
        await coach.coachMessages.last().scrollIntoViewIfNeeded();
        await capture(scenario, answer.screenshot);
      }
      const final = await scenario.backend.inspectActivation();
      expect(final.workouts).toEqual(initial.workouts);
      expect(final.revisions).toEqual(initial.revisions);
      const planValues = (rows: typeof final.planningPlans) =>
        rows.map(
          ({
            updated_at_ms: _updated,
            hlc_physical_ms: _physical,
            hlc_counter: _counter,
            device_id: _device,
            ...plan
          }) => plan,
        );
      expect(planValues(final.planningPlans)).toEqual(planValues(initial.planningPlans));
    } finally {
      await close(scenario);
    }
  });
}
