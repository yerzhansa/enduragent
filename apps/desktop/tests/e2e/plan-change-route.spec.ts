import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { PlanChangePreviewRpcParamsSchema } from "@enduragent/coach-contract";
import { launchDesktopFixture, type RunningDesktopFixture } from "../helpers/desktop-fixture.js";
import { openWorkoutCard } from "../helpers/calendar-app.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { recordScreencast } from "../helpers/screencast.js";

const token = "e".repeat(43);
const previews = fileURLToPath(new URL("./previews/plan-change-route/", import.meta.url));

interface Scenario {
  readonly backend: PlanCreationBackend;
  readonly fixture: RunningDesktopFixture;
  readonly scratch: string;
  readonly hard: { readonly date: string; readonly minutes: number; readonly week: number };
  readonly browser: Browser;
  readonly page: Page;
}

async function launch(playwright: Parameters<Parameters<typeof test>[2]>[0]["playwright"]) {
  const scratch = await mkdtemp(join(tmpdir(), "plan-change-route-"));
  const backend = new PlanCreationBackend(join(scratch, "store.db"));
  let fixture: RunningDesktopFixture | undefined;
  try {
    await backend.open();
    const seed = await backend.seedActiveTraining();
    const week = seed.draft.weeks.find((candidate) =>
      candidate.workouts.some((workout) => workout.kind === "hard" && workout.date !== null),
    );
    const hard = week?.workouts.find((workout) => workout.kind === "hard" && workout.date !== null);
    if (week === undefined || hard?.date == null)
      throw new TypeError("The seeded Plan has no dated hard Workout");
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
    await fixture.setViewport(1180, 820);
    const browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
    const page = browser
      .contexts()[0]
      ?.pages()
      .find((candidate) => candidate.url().startsWith("enduragent://app/"));
    if (page === undefined) throw new TypeError("Plan Change renderer is unavailable");
    await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
      timeout: 30_000,
    });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    return {
      backend,
      fixture,
      scratch,
      hard: { date: hard.date, minutes: hard.minutes, week: week.number },
      browser,
      page,
    } satisfies Scenario;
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

async function record(scenario: Scenario, testInfo: TestInfo) {
  const context = scenario.browser.contexts()[0];
  if (context === undefined) throw new TypeError("Playwright did not find the Electron context");
  return recordScreencast(context, scenario.page, { testInfo });
}

async function close(scenario: Scenario, stop: (path: string) => Promise<void>): Promise<void> {
  await stop(test.info().outputPath("video.webm")).catch(() => undefined);
  try {
    await test.info().attach("plan-change-route", {
      body: JSON.stringify({
        hard: scenario.hard,
        requests: scenario.backend.creationRequests.filter((request) =>
          request.method.startsWith("plan_change."),
        ),
        library: await scenario.backend.library(),
      }),
      contentType: "application/json",
    });
    await capture(scenario, "final");
  } finally {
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
}

async function capture(scenario: Scenario, name: string): Promise<void> {
  await mkdir(previews, { recursive: true });
  const path = join(previews, `${name}.png`);
  await scenario.page.screenshot({ path });
  await test.info().attach(`${name}-screenshot`, { path, contentType: "image/png" });
}

function previewTexts(scenario: Scenario): string[] {
  return scenario.backend.creationRequests
    .filter((request) => request.method === "plan_change.preview")
    .map((request) => PlanChangePreviewRpcParamsSchema.parse(request.params))
    .flatMap((params) =>
      "request" in params && params.request.kind === "text" ? [params.request.text] : [],
    );
}

async function confirmOneEasyRide(scenario: Scenario): Promise<void> {
  await scenario.page
    .getByRole("region", { name: "Did I read this right?", exact: true })
    .getByRole("button", { name: "See changes", exact: true })
    .click();
  const pending = scenario.page
    .locator('[data-conversation-projection^="plan-change"]')
    .getByRole("region", { name: "Make one ride easy", exact: true })
    .filter({ has: scenario.page.getByText("Pending", { exact: true }) });
  await expect(pending).toBeVisible();
  await pending.getByRole("heading").scrollIntoViewIfNeeded();
  const change = (await scenario.backend.library()).changes.find(
    (candidate) => candidate.status === "pending",
  );
  expect(change?.diff).toHaveLength(1);
  expect(change?.diff[0]).toMatchObject({
    before: { date: scenario.hard.date, kind: "hard" },
    after: { date: scenario.hard.date, kind: "easy" },
  });
}

function weekdayOf(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    timeZone: "UTC",
  });
}

function weekdayAndDay(date: string): RegExp {
  const day = new Date(`${date}T00:00:00Z`);
  const weekday = weekdayOf(date);
  return new RegExp(
    `^Please change my ride on (?=.*${weekday})(?=.*\\b${day.getUTCDate()}\\b).*:$`,
    "u",
  );
}

test("Ask the coach from a Calendar workout targets that workout's day", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(120_000);
  const scenario = await launch(playwright);
  const stop = await record(scenario, testInfo);
  try {
    const page = scenario.page;
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Calendar", exact: true })
      .click();
    await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
    await page
      .getByRole("button", { name: new RegExp(`^Week ${scenario.hard.week}, `, "u") })
      .click();
    const dateKey = scenario.hard.date.replaceAll("-", "");
    await openWorkoutCard(
      page,
      page.locator(`[role="cell"][data-date-key="${dateKey}"] [data-workout-id]`).first(),
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Ask the coach to change your Plan", exact: true })
      .click();
    const composer = page.locator("#message");
    await expect(composer).toHaveValue(weekdayAndDay(scenario.hard.date));
    await capture(scenario, "calendar-ask-prefill");
    const text = `${await composer.inputValue()} make it an easy 45 minute endurance ride`;
    scenario.backend.checker.understand(text, {
      kind: "easy-ride",
      date: scenario.hard.date,
      minutes: 45,
    });
    await composer.fill(text);
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    await expect.poll(() => previewTexts(scenario)).toEqual([text]);
    await confirmOneEasyRide(scenario);
    await capture(scenario, "calendar-ask-one-ride");
  } finally {
    await close(scenario, stop);
  }
});

test("a change typed in Coach after Activate reaches Plan Change", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(120_000);
  const scenario = await launch(playwright);
  const stop = await record(scenario, testInfo);
  try {
    const page = scenario.page;
    const text = `Please make next week's ${weekdayOf(scenario.hard.date)} controlled effort an easy endurance ride instead.`;
    scenario.backend.replyNext({
      text: "I sent that to Plan Change below.",
      requestsPlanChange: true,
    });
    scenario.backend.checker.understand(text, { kind: "easy-ride", date: scenario.hard.date });
    const composer = page.getByRole("combobox", { name: "Message your coach" });
    await composer.fill(text);
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    await expect(
      page.locator("article.chat-message--athlete").getByText(text, { exact: true }).last(),
    ).toBeVisible();
    await expect.poll(() => previewTexts(scenario), { timeout: 15_000 }).toEqual([text]);
    await capture(scenario, "coach-typed-check");
    await confirmOneEasyRide(scenario);
    await capture(scenario, "coach-typed-one-ride");
  } finally {
    await close(scenario, stop);
  }
});
