import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
  type PlaywrightWorkerArgs,
} from "@playwright/test";
import type { PlanCreationCardModel } from "@enduragent/coach-contract";
import { launchDesktopFixture, type RunningDesktopFixture } from "../helpers/desktop-fixture.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { recordScreencast } from "../helpers/screencast.js";

const token = "h".repeat(43);
const RACE = "1998-10-10";
const RIDING_DAYS = [2, 3, 6, 7];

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
  const scratch = await mkdtemp(join(tmpdir(), "plan-draft-answers-"));
  const backend = new PlanCreationBackend(join(scratch, "store.db"), false, {
    calendarConnected: true,
  });
  backend.setCivilDate("1998-08-25");
  backend.setSyncedEventCandidate({
    id: 42,
    name: "Synthetic Gran Fondo",
    start_date_local: `${RACE}T07:00:00`,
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

function isoWeekday(date: string): number {
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

async function shownMinutes(rows: Locator): Promise<number[]> {
  return (await rows.allTextContents()).map((text) =>
    Number(/· (\d+) min/u.exec(text)?.[1] ?? NaN),
  );
}

async function weekTotal(weeks: Locator, week: number): Promise<number> {
  const heading = weeks.getByText(new RegExp(`^Week ${week} · .* · \\d+ min$`, "u"));
  await expect(heading, `Week ${week} shows its total`).toBeVisible();
  return Number(/· (\d+) min$/u.exec((await heading.textContent()) ?? "")?.[1] ?? NaN);
}

test("builds the Draft from 6 h a week, a 3 h longest ride and Tue, Wed, Sat, Sun, with nothing after the race", async ({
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
    const race = goalQuestion.locator('[data-parity="choice.row"]', {
      hasText: "Synthetic Gran Fondo · 10 Oct 1998",
    });
    await expect(race).toBeVisible();
    const candidateId = await race.getAttribute("data-answer");
    if (candidateId === null) throw new TypeError("The race row has no answer id");
    await choose(scenario, candidateId);

    await choose(scenario, "fixed");
    await scenario.page.locator('[data-answer="hours-6"]').click();
    await scenario.page.locator('[data-parity="availability.longest"]').fill("3");
    for (const day of RIDING_DAYS)
      await scenario.page.locator(`input[name="usableWeekdays"][value="${day}"]`).check();
    await capture(scenario, "availability-answers");
    await continueAnswer(scenario);
    await scenario.page.locator('[data-answer="earliest"]').click();
    await scenario.page.getByLabel("Plan starts", { exact: true }).fill("1998-08-25");
    await continueAnswer(scenario);
    await choose(scenario, "none");
    await choose(scenario, "regular");
    await choose(scenario, "finish-comfortably");
    await choose(scenario, "none");
    await choose(scenario, "by-feel");
    await expect(
      scenario.page.getByText("The essentials are complete.", { exact: true }),
    ).toBeVisible();

    await scenario.page.getByRole("button", { name: "Build Draft", exact: true }).click();
    const weeks = scenario.page.getByRole("region", {
      name: "Every week and Workout",
      exact: true,
    });
    const outlineHeading = scenario.page.getByRole("heading", {
      name: "Every week and Workout",
      exact: true,
    });
    await expect(outlineHeading).toBeVisible();
    const draft = (await card(scenario.backend)).draft;
    if (draft === null) throw new TypeError("The Draft was not built");
    expect(draft.weeks, "The Draft runs from 25 Aug up to the race week").toHaveLength(7);
    await outlineHeading.scrollIntoViewIfNeeded();
    await capture(scenario, "draft-top");

    const totals: number[] = [];
    const shown: number[] = [];
    for (const week of draft.weeks) {
      const list = weeks.getByRole("list", { name: `Week ${week.number} Workouts`, exact: true });
      await list.scrollIntoViewIfNeeded();
      await expect(list, `Week ${week.number} is on screen`).toBeVisible();
      const rows = list.getByRole("listitem");
      await expect(rows, `Week ${week.number} shows every planned ride`).toHaveCount(
        week.workouts.length,
      );
      for (const [index, workout] of week.workouts.entries()) {
        const row = rows.nth(index);
        await expect(row).toBeVisible();
        await expect(row).toContainText(`${workout.name} · ${workout.minutes} min`);
        await row.click({ trial: true });
      }
      shown.push(...(await shownMinutes(rows)));
      totals.push(await weekTotal(weeks, week.number));
      await capture(scenario, `draft-week-${week.number}`);
    }

    const raceRows = weeks
      .getByRole("list", { name: "Week 7 Workouts", exact: true })
      .getByRole("listitem");
    await raceRows.last().scrollIntoViewIfNeeded();
    await expect(raceRows.last(), "The race is the last ride of the Plan").toContainText(
      "Synthetic Gran Fondo",
    );
    const afterRace = draft.weeks
      .flatMap((week) => week.workouts)
      .filter((workout) => (workout.date ?? "") > RACE);
    expect(afterRace, "Nothing is planned after race day").toEqual([]);
    await expect(raceRows.filter({ hasText: "Long ride" })).toHaveCount(0);

    for (const week of draft.weeks.slice(0, -1))
      expect(
        week.workouts.map((workout) => isoWeekday(workout.date ?? "")),
        `Week ${week.number} rides on Tue, Wed, Sat and Sun`,
      ).toEqual(RIDING_DAYS);
    for (const minutes of shown)
      expect(minutes, "No ride is longer than 3 hours").toBeLessThanOrEqual(180);
    const peakRows = weeks.getByRole("list", { name: "Week 6 Workouts", exact: true });
    await peakRows.scrollIntoViewIfNeeded();
    await expect(
      peakRows.getByRole("listitem").filter({ hasText: "Long ride · 180 min" }),
      "The long ride builds up to the 3 hour answer",
    ).toBeVisible();

    for (const total of totals)
      expect(total, "Every week stays within 6 hours").toBeLessThanOrEqual(360);
    const [first, , third, recovery, , peak, raceWeek] = totals;
    expect(recovery, "Week 4 is an easier week").toBeLessThan(third ?? 0);
    expect(peak, "Week 6 is the biggest week").toBe(Math.max(...totals));
    expect(peak, "Training builds from week 1").toBeGreaterThan(first ?? 0);
    expect(raceWeek, "The race week tapers").toBeLessThan(peak ?? 0);
  } finally {
    await close(scenario);
  }
});
