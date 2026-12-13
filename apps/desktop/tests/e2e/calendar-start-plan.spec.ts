import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Browser, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { backendChatFeed, type BackendChatFeed } from "../helpers/backend-chat-feed.js";
import { launchDesktopFixture, type RunningDesktopFixture } from "../helpers/desktop-fixture.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const token = "d".repeat(43);

interface Scenario {
  readonly backend: PlanCreationBackend;
  readonly feed: BackendChatFeed;
  readonly fixture: RunningDesktopFixture;
  readonly scratch: string;
  readonly colorScheme: "light" | "dark";
  readonly width: number;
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
  if (page === undefined) throw new TypeError("Plan Creation renderer is unavailable");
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
  presence: Parameters<PlanCreationBackend["seedLibrary"]>[0],
): Promise<Scenario> {
  const scratch = await mkdtemp(join(tmpdir(), "calendar-start-plan-"));
  const backend = new PlanCreationBackend(join(scratch, "store.db"));
  let fixture: RunningDesktopFixture | undefined;
  try {
    await backend.open();
    await backend.seedLibrary(presence);
    const feed = backendChatFeed();
    await feed.follow(backend);
    fixture = await launchDesktopFixture({
      script: backend.script,
      token,
      width: appearance.width,
      height: 820,
      colorScheme: appearance.colorScheme,
      reducedMotion: true,
      hidden: true,
      routeChatAttachmentComposer: true,
      chatFeed: feed,
    });
    await fixture.setViewport(appearance.width, 820);
    const connected = await connect(playwright, fixture, appearance.colorScheme, true);
    expect(await connected.page.evaluate(() => innerWidth)).toBe(appearance.width);
    await expect.poll(() => backend.planListRequests.length).toBe(2);
    return { backend, feed, fixture, scratch, ...appearance, ...connected };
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
  const screenshotPath = test.info().outputPath(`${name}.png`);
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
    await test.info().attach("stored-creation", {
      body: JSON.stringify({
        card: await scenario.backend.card(),
        library: await scenario.backend.library(),
        requests: scenario.backend.creationRequests,
        planListRequests: scenario.backend.planListRequests,
      }),
      contentType: "application/json",
    });
    await capture(scenario, "final");
  } finally {
    await scenario.browser.close().catch(() => undefined);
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

function goalQuestion(scenario: Scenario) {
  return scenario.page
    .locator('[data-parity="step.goal"]')
    .getByRole("heading", { name: /What are you training for\?/u });
}

async function pickGeneralFitness(scenario: Scenario) {
  await scenario.page
    .locator('[data-parity="step.goal"]')
    .getByRole("button", { name: /^General fitness/u })
    .click();
}

function startRequests(scenario: Scenario) {
  return scenario.backend.creationRequests.filter(
    (request) => request.method === "plan_creation.start",
  );
}

const appearances: readonly {
  readonly width: number;
  readonly colorScheme: "light" | "dark";
}[] = [
  { width: 1180, colorScheme: "light" },
  { width: 1180, colorScheme: "dark" },
  { width: 720, colorScheme: "light" },
  { width: 720, colorScheme: "dark" },
];

for (const appearance of appearances) {
  test(`starts a Plan in Chat from the empty Calendar at ${appearance.width} in ${appearance.colorScheme}`, async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, appearance, {
      creation: false,
      active: false,
      closed: false,
    });
    try {
      const navigation = () => scenario.page.getByRole("navigation", { name: "Main navigation" });
      const noPlan = () => scenario.page.getByRole("heading", { name: "No Plan yet", exact: true });
      await navigation().getByRole("button", { name: "Calendar", exact: true }).click();
      await expect(scenario.page.locator('[data-calendar-state="ready"]')).toBeVisible();
      await expect(noPlan()).toBeVisible();
      await capture(scenario, "empty-calendar");
      await relaunch(scenario, playwright);
      await navigation().getByRole("button", { name: "Calendar", exact: true }).click();
      await expect(noPlan()).toBeVisible();
      await scenario.page
        .getByRole("button", { name: "Start a Plan in Chat", exact: true })
        .click();
      await expect(
        navigation().getByRole("button", { name: "Coach", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(goalQuestion(scenario)).toBeVisible();
      await expect(scenario.page.locator("#message")).toHaveValue("");
      expect(startRequests(scenario)).toHaveLength(1);
      await capture(scenario, "intake-from-calendar");
      await pickGeneralFitness(scenario);
      await expect.poll(async () => (await scenario.backend.card())?.version).toBe(2);
      await navigation().getByRole("button", { name: "Calendar", exact: true }).click();
      await expect(noPlan()).toBeVisible();
      expect((await scenario.backend.library()).active).toBeNull();
      await capture(scenario, "creation-without-active-plan");
    } finally {
      await close(scenario);
    }
  });
}

for (const appearance of [appearances[0], appearances[3]]) {
  test(`starts the same Plan creation from a Plan asked for in plain words at ${appearance.width} in ${appearance.colorScheme}`, async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, appearance, {
      creation: false,
      active: false,
      closed: false,
    });
    try {
      const reply = "Plan creation is open. Its first question is below.";
      scenario.feed.answer((action) => {
        if (action.kind !== "send") return undefined;
        return (async () => {
          const turnId = scenario.feed.startReply([
            { messageId: action.submissionId, text: action.text, attachments: [] },
          ]);
          expect(await scenario.backend.coachOpensPlanCreation(turnId)).toBe(true);
          await scenario.feed.refresh();
          scenario.feed.finishReply(reply);
          return { status: "accepted" } as const;
        })();
      });
      await expect(goalQuestion(scenario)).toHaveCount(0);
      const composer = scenario.page.locator("#message");
      await composer.fill("Could you build me a training plan for the spring?");
      await scenario.page.getByRole("button", { name: "Send message", exact: true }).click();
      await expect(scenario.page.getByText(reply, { exact: true })).toBeVisible();
      await expect(goalQuestion(scenario)).toBeVisible();
      await expect(composer).toHaveValue("");
      expect(startRequests(scenario)).toHaveLength(0);
      expect(await scenario.backend.card()).toMatchObject({ version: 1 });
      await capture(scenario, "intake-from-plain-words");
      await pickGeneralFitness(scenario);
      await expect.poll(async () => (await scenario.backend.card())?.version).toBe(2);
      expect((await scenario.backend.library()).active).toBeNull();
    } finally {
      await close(scenario);
    }
  });
}
