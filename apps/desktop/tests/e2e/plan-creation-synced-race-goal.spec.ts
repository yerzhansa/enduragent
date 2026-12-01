import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Browser, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import type { PlanCreationCardModel } from "@enduragent/coach-contract";
import { launchDesktopFixture, type RunningDesktopFixture } from "../helpers/desktop-fixture.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { recordScreencast } from "../helpers/screencast.js";

const token = "g".repeat(43);

interface Scenario {
  readonly backend: PlanCreationBackend;
  readonly fixture: RunningDesktopFixture;
  readonly scratch: string;
  readonly browser: Browser;
  readonly page: Page;
  readonly stopScreencast: (path: string) => Promise<void>;
}

type Playwright = PlaywrightWorkerArgs["playwright"];

async function launch(playwright: Playwright): Promise<Scenario> {
  const scratch = await mkdtemp(join(tmpdir(), "plan-synced-race-goal-"));
  const backend = new PlanCreationBackend(join(scratch, "store.db"), false, {
    calendarConnected: true,
  });
  // The fixture day is Thu 1 Jan 1998 and this race is 44 days later. The row
  // goes straight into the synced-race source; the sync's year-long race window
  // is covered by packages/core's fetch-live-bundle test.
  backend.setSyncedEventCandidate({
    id: 41,
    name: "Synthetic Gran Fondo",
    start_date_local: "1998-02-14T07:00:00",
    category: "RACE_A",
  });
  let fixture: RunningDesktopFixture | undefined;
  try {
    await backend.open();
    fixture = await launchDesktopFixture({
      script: backend.script,
      token,
      width: 1180,
      height: 820,
      colorScheme: "light",
      reducedMotion: true,
      hidden: true,
      routeChatAttachmentComposer: true,
    });
    const browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
    const context = browser.contexts()[0];
    const page = context
      ?.pages()
      .find((candidate) => candidate.url().startsWith("enduragent://app/"));
    if (context === undefined || page === undefined)
      throw new TypeError("Plan Creation renderer is unavailable");
    await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
      timeout: 30_000,
    });
    const stopScreencast = await recordScreencast(context, page, { testInfo: test.info() });
    return { backend, fixture, scratch, browser, page, stopScreencast };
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

async function close(scenario: Scenario): Promise<void> {
  await scenario.stopScreencast(test.info().outputPath("video.webm")).catch(() => undefined);
  await scenario.browser.close().catch(() => {});
  try {
    await expect(scenario.fixture.close()).resolves.toEqual({ livePids: [], listenerCount: 0 });
  } finally {
    try {
      await scenario.backend.close();
    } finally {
      await rm(scenario.scratch, { recursive: true, force: true });
    }
  }
}

async function capture(scenario: Scenario, name: string): Promise<void> {
  const path = test.info().outputPath(`${name}.png`);
  await scenario.page.screenshot({ path });
  await test.info().attach(name, { path, contentType: "image/png" });
}

async function card(backend: PlanCreationBackend): Promise<PlanCreationCardModel> {
  const value = await backend.card();
  if (value === null) throw new TypeError("Plan Creation is unavailable");
  return value;
}

async function choose(scenario: Scenario, answer: string): Promise<void> {
  const before = await card(scenario.backend);
  await scenario.page.locator(`[data-parity="choice.row"][data-answer="${answer}"]`).click();
  await expect.poll(async () => (await scenario.backend.card())?.version).toBe(before.version + 1);
}

async function continueAnswer(scenario: Scenario): Promise<void> {
  const before = await card(scenario.backend);
  await scenario.page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect.poll(async () => (await scenario.backend.card())?.version).toBe(before.version + 1);
}

test("offers a synced intervals.icu race as the Plan goal and builds the Draft around it", async ({
  playwright,
}) => {
  const scenario = await launch(playwright);
  try {
    await scenario.page.locator("#message").fill("/plan");
    await scenario.page.locator("#message").press("Enter");
    const goalQuestion = scenario.page.locator(
      '[data-parity="question.card"][data-question="goal"]',
    );
    await expect(goalQuestion).toBeVisible();
    await expect.poll(async () => (await scenario.backend.card())?.version).toBe(1);
    await capture(scenario, "goal-question");

    const race = goalQuestion.locator('[data-parity="choice.row"]', {
      hasText: "Synthetic Gran Fondo · 14 Feb 1998",
    });
    await expect(race).toBeVisible();
    await expect(race).toContainText("Intervals.icu event");
    const rows = goalQuestion.locator('[data-parity="choice.row"]');
    await expect(rows.first()).toContainText("Synthetic Gran Fondo");
    await expect(rows.nth(1)).toHaveAttribute("data-answer", "event-not-listed");

    const candidateId = await race.getAttribute("data-answer");
    if (candidateId === null) throw new TypeError("The race row has no answer id");
    await choose(scenario, candidateId);
    expect((await card(scenario.backend)).answeredSummaries[0]).toMatchObject({
      answerKey: "goal",
      detail: "Synthetic Gran Fondo · 14 Feb 1998 · Intervals.icu event",
    });

    await choose(scenario, "flexible");
    await scenario.page.locator('[data-answer="hours-6"]').click();
    await scenario.page.locator('[data-parity="availability.longest"]').fill("2");
    await continueAnswer(scenario);
    await scenario.page.locator('[data-answer="earliest"]').click();
    await scenario.page.getByLabel("Plan starts", { exact: true }).fill("1998-01-01");
    await continueAnswer(scenario);
    await choose(scenario, "none");
    await choose(scenario, "regular");
    await choose(scenario, "finish-comfortably");
    await choose(scenario, "none");
    await choose(scenario, "by-feel");
    await expect(
      scenario.page.getByText("The essentials are complete.", { exact: true }),
    ).toBeVisible();
    await expect(
      scenario.page.getByText("Synthetic Gran Fondo · 14 Feb 1998").first(),
    ).toBeVisible();
    await capture(scenario, "goal-confirmed");

    await scenario.page.getByRole("button", { name: "Build Draft", exact: true }).click();
    await expect(
      scenario.page.getByRole("heading", { name: "Every week and Workout", exact: true }),
    ).toBeVisible();
    const built = await card(scenario.backend);
    expect(built.draft?.goal).toEqual({
      kind: "event",
      name: "Synthetic Gran Fondo",
      date: "1998-02-14",
    });
    expect(
      built.draft?.weeks
        .flatMap((week) => week.workouts)
        .filter((workout) => workout.kind === "event"),
    ).toEqual([expect.objectContaining({ name: "Synthetic Gran Fondo", date: "1998-02-14" })]);
    const weeks = scenario.page.getByRole("region", {
      name: "Every week and Workout",
      exact: true,
    });
    await expect(weeks.getByText("Synthetic Gran Fondo").first()).toBeVisible();
    await weeks.getByText("Synthetic Gran Fondo").first().scrollIntoViewIfNeeded();
    await capture(scenario, "draft-race-row");
  } finally {
    await close(scenario);
  }
});
