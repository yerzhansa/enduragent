import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import { planMirrorExternalId, planMirrorExternalIdPrefix } from "@enduragent/engine";
import { addCivilDays } from "@enduragent/kernel/planning";
import { launchDesktopFixture, type RunningDesktopFixture } from "../helpers/desktop-fixture.js";
import { createMemoryPlanCalendar } from "../helpers/plan-calendar-fake.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const token = "c".repeat(43);
const today = "1998-01-03";
const todayKey = 19980103;
const shots = process.env.CLEANUP_BANNER_SHOTS ?? "";

type Draft = NonNullable<Awaited<ReturnType<PlanCreationBackend["card"]>>>["draft"];
type Calendar = ReturnType<typeof createMemoryPlanCalendar>;
type CalendarEvent = Calendar["events"][number];

interface Scenario {
  readonly backend: PlanCreationBackend;
  readonly calendar: Calendar;
  readonly fixture: RunningDesktopFixture;
  readonly page: Page;
  readonly firstPlanId: string;
  readonly firstToday: CalendarEvent;
}

const test = base.extend<{ waitForApprove: boolean; scenario: Scenario }>({
  waitForApprove: [false, { option: true }],
  scenario: async ({ playwright, waitForApprove }, use, testInfo) => {
    const scratch = await mkdtemp(join(tmpdir(), "plan-replacement-cleanup-"));
    const calendar = createMemoryPlanCalendar();
    const backend = new PlanCreationBackend(join(scratch, "store.db"), false, {
      calendar,
      calendarConnected: true,
      waitForApprove,
    });
    let fixture: RunningDesktopFixture | undefined;
    let browser: Browser | undefined;
    try {
      backend.setCivilDate(today);
      await backend.open();
      const seed = await backend.seedActiveTraining();
      if (seed.planId === null) throw new TypeError("The first Plan was not activated");
      if (waitForApprove) await backend.approveFirstWeeks(seed.planId);
      await backend.calendarIdle();
      const firstToday = calendar.events.find((event) => event.dateKey === todayKey);
      if (firstToday === undefined) throw new TypeError("The first Plan has no Workout today");
      fixture = await launchDesktopFixture({
        script: backend.script,
        token,
        width: 1180,
        height: 820,
        colorScheme: "light",
        reducedMotion: true,
        hidden: true,
        routeChatAttachmentComposer: true,
        extraEnv: { LANG: "en_US.UTF-8", TZ: "UTC" },
      });
      await fixture.setViewport(1180, 820);
      browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
      const context = browser.contexts()[0];
      const page = context
        ?.pages()
        .find((candidate) => candidate.url().startsWith("enduragent://app/"));
      if (context === undefined || page === undefined)
        throw new TypeError("Plan calendar renderer is unavailable");
      await context.tracing.start({ screenshots: true, snapshots: true }).catch(() => undefined);
      await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
        timeout: 30_000,
      });
      await page.clock.setFixedTime(new Date(`${today}T12:00:00Z`));
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await use({ backend, calendar, fixture, page, firstPlanId: seed.planId, firstToday });
      const failed = testInfo.status !== testInfo.expectedStatus;
      await context.tracing
        .stop(failed ? { path: testInfo.outputPath("trace.zip") } : undefined)
        .catch(() => undefined);
    } finally {
      calendar.refuseDeletes = false;
      calendar.delayMs = 0;
      await browser?.close().catch(() => undefined);
      try {
        if (fixture !== undefined)
          expect(await fixture.close()).toEqual({ livePids: [], listenerCount: 0 });
      } finally {
        try {
          await backend.close();
        } finally {
          await rm(scratch, { recursive: true, force: true });
        }
      }
    }
  },
});

function at(time: string): number {
  return Date.parse(`${today}T${time}:00.000Z`);
}

function stuckLine(count: number, time: string): string {
  return `Your new Plan isn’t on intervals.icu yet. ${count} workouts from your old Plan couldn’t be removed at ${time}: intervals.icu refused the change. Nothing from your new Plan was sent.`;
}

async function navigate(scenario: Scenario, destination: "Coach" | "Calendar") {
  await scenario.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: destination, exact: true })
    .click();
}

async function showCalendar(scenario: Scenario) {
  await navigate(scenario, "Calendar");
  await expect(scenario.page.locator('[data-calendar-state="ready"]')).toBeVisible();
}

function banner(scenario: Scenario) {
  return scenario.page.locator("[data-cleanup-banner]");
}

function bannerText(scenario: Scenario) {
  return banner(scenario).getByRole("status");
}

function retry(scenario: Scenario) {
  return banner(scenario).getByRole("button", { name: "Retry", exact: true });
}

function draftWorkoutId(structureJson: string): string {
  const structure: unknown = JSON.parse(structureJson);
  if (
    structure === null ||
    typeof structure !== "object" ||
    !("id" in structure) ||
    typeof structure.id !== "string"
  )
    throw new TypeError("Stored Workout has no Draft identity");
  return structure.id;
}

async function choose(scenario: Scenario, answer: string) {
  const before = await scenario.backend.card();
  if (before === null) throw new TypeError("Plan Creation is unavailable");
  await scenario.page.locator(`[data-parity="choice.row"][data-answer="${answer}"]`).click();
  await expect.poll(async () => (await scenario.backend.card())?.version).toBe(before.version + 1);
}

async function continueAnswer(scenario: Scenario, confirm = false) {
  const before = await scenario.backend.card();
  if (before === null) throw new TypeError("Plan Creation is unavailable");
  await scenario.page.getByRole("button", { name: "Continue", exact: true }).click();
  if (confirm)
    await scenario.page
      .getByRole("region", { name: "Did I read this right?", exact: true })
      .getByRole("button", { name: "Confirm", exact: true })
      .click();
  await expect.poll(async () => (await scenario.backend.card())?.version).toBe(before.version + 1);
}

async function activePlanId(scenario: Scenario) {
  const plan = (await scenario.backend.inspectActivation()).planningPlans.find(
    (row) => row.status === "active",
  );
  if (typeof plan?.plan_id !== "string") throw new TypeError("No Plan is active");
  return plan.plan_id;
}

async function replace(scenario: Scenario): Promise<{ planId: string; draft: Draft }> {
  const before = await activePlanId(scenario);
  await navigate(scenario, "Coach");
  await scenario.page.locator("#message").fill("/plan");
  await scenario.page.locator("#message").press("Enter");
  await expect(
    scenario.page.locator('[data-parity="question.card"][data-question="goal"]'),
  ).toBeVisible();
  await expect.poll(async () => (await scenario.backend.card())?.status).toBe("in-progress");
  await choose(scenario, "fitness");
  await choose(scenario, "4");
  await choose(scenario, "fixed");
  await scenario.page.locator('[data-answer="hours-6"]').click();
  await scenario.page.locator('[data-parity="availability.longest"]').fill("2");
  for (const day of [1, 3, 6])
    await scenario.page.locator(`input[name="usableWeekdays"][value="${day}"]`).check();
  await continueAnswer(scenario);
  await scenario.page.locator('[data-answer="earliest"]').click();
  await scenario.page.getByLabel("Plan starts", { exact: true }).fill(today);
  await continueAnswer(scenario);
  await choose(scenario, "none");
  await choose(scenario, "regular");
  await scenario.page.locator('[data-parity="choice.custom"][data-answer="custom"]').click();
  await scenario.page.locator('[data-parity="custom.textarea"]').fill("Ride four steady hours");
  await continueAnswer(scenario, true);
  await choose(scenario, "none");
  await expect(
    scenario.page.getByRole("heading", { name: "Set your FTP before the Plan is built" }),
  ).toBeVisible();
  await choose(scenario, "by-feel");
  await scenario.page.getByRole("button", { name: "Build Draft", exact: true }).click();
  await expect(
    scenario.page.getByRole("button", { name: "Activate Plan", exact: true }),
  ).toBeEnabled();
  const card = await scenario.backend.card();
  if (card?.draft === null || card?.draft === undefined)
    throw new TypeError("Replacement Draft is unavailable");
  await scenario.page.getByRole("button", { name: "Activate Plan", exact: true }).click();
  const dialog = scenario.page.getByRole("dialog", { name: "Close and activate?", exact: true });
  await dialog.getByRole("button", { name: "Activate new Plan", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => activePlanId(scenario)).not.toBe(before);
  await scenario.backend.calendarIdle();
  return { planId: await activePlanId(scenario), draft: card.draft };
}

async function cleanupOf(scenario: Scenario, planId: string) {
  const job = (await scenario.backend.inspectActivation()).jobs.find(
    (row) => row.plan_id === planId && row.kind === "cleanup",
  );
  if (job === undefined) throw new TypeError("Replacing the Plan did not start its cleanup");
  return { status: String(job.status), failures: Number(job.failure_count) };
}

async function expectCleanup(
  scenario: Scenario,
  planId: string,
  status: "failed" | "verified",
  message?: string,
) {
  await expect
    .poll(async () => (await cleanupOf(scenario, planId)).status, { message, timeout: 20_000 })
    .toBe(status);
}

function writesOf(scenario: Scenario, planId: string) {
  return scenario.calendar.creates
    .filter((event) => event.externalId.startsWith(planMirrorExternalIdPrefix(planId)))
    .map((event) => event.dateKey);
}

function eventsOf(scenario: Scenario, planId: string) {
  return scenario.calendar.events.filter((event) =>
    event.externalId?.startsWith(planMirrorExternalIdPrefix(planId)),
  );
}

function laterEventsOf(scenario: Scenario, planId: string) {
  return eventsOf(scenario, planId).filter((event) => event.dateKey > todayKey);
}

async function dotOffFirstLine(scenario: Scenario): Promise<number> {
  return scenario.page.evaluate(() => {
    const root = document.querySelector("[data-cleanup-banner]");
    const dot = root?.querySelector("span[aria-hidden='true']");
    const line = root?.querySelector("strong")?.getClientRects()[0];
    if (dot === null || dot === undefined || line === undefined)
      throw new TypeError("The cleanup banner has no dot or lead");
    const box = dot.getBoundingClientRect();
    return Math.abs(box.top + box.height / 2 - (line.top + line.height / 2));
  });
}

async function switchPages(scenario: Scenario) {
  for (let round = 0; round < 4; round += 1) {
    await navigate(scenario, "Calendar");
    await scenario.page.waitForTimeout(1_500);
    await navigate(scenario, "Coach");
    await scenario.page.waitForTimeout(1_500);
  }
  await scenario.backend.calendarIdle();
}

async function expectOnlyNewPlanFromTomorrow(scenario: Scenario, planId: string, draft: Draft) {
  if (draft === null) throw new TypeError("Replacement Draft is unavailable");
  await scenario.backend.calendarIdle();
  const library = await scenario.backend.library();
  if (library.active === null) throw new TypeError("Replacement Plan is unavailable");
  const end = addCivilDays(Number(library.active.start.replaceAll("-", "")), 13);
  expect(
    eventsOf(scenario, scenario.firstPlanId),
    "Only today's Workout from the first Plan should stay on intervals.icu",
  ).toEqual([scenario.firstToday]);
  const physicalIds = new Map(
    (await scenario.backend.physicalWorkouts(planId)).map((workout) => [
      draftWorkoutId(workout.structureJson),
      workout.id,
    ]),
  );
  const expected = draft.weeks
    .flatMap((week) => week.workouts)
    .filter(
      (workout) =>
        workout.date !== null &&
        workout.date > today &&
        Number(workout.date.replaceAll("-", "")) <= end,
    )
    .map((workout) => {
      const physicalId = physicalIds.get(workout.id);
      if (physicalId === undefined) throw new TypeError("Draft Workout has no physical identity");
      return planMirrorExternalId(planId, physicalId);
    })
    .sort();
  expect(expected.length).toBeGreaterThan(0);
  expect(
    eventsOf(scenario, planId)
      .map((event) => event.externalId)
      .sort(),
    "After Retry the new Plan's workouts from tomorrow should be on intervals.icu",
  ).toEqual(expected);
  expect(
    scenario.calendar.events.filter((event) => event.dateKey === todayKey),
    "Today's Workout should still be the first Plan's",
  ).toEqual([scenario.firstToday]);
}

async function capture(scenario: Scenario, name: string, width: number) {
  if (shots === "") return;
  await mkdir(shots, { recursive: true });
  for (const scheme of ["light", "dark"] as const) {
    await scenario.page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await scenario.fixture.setViewport(width, 820);
    await expect(banner(scenario)).toBeVisible();
    await scenario.page.screenshot({ path: join(shots, `${name}-${width}-${scheme}.png`) });
  }
  await scenario.page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await scenario.fixture.setViewport(1180, 820);
}

test("tells the athlete when the old Plan's workouts can't come off, and Retry sends the new Plan once they can", async ({
  scenario,
}) => {
  test.setTimeout(240_000);
  scenario.backend.setSyncClock(at("13:12"));
  scenario.calendar.refuseDeletes = true;
  const { planId, draft } = await replace(scenario);
  await expectCleanup(scenario, scenario.firstPlanId, "failed");
  expect(
    writesOf(scenario, planId),
    "The new Plan's workouts reached intervals.icu while the old Plan's workouts could not be removed",
  ).toEqual([]);
  const stuck = laterEventsOf(scenario, scenario.firstPlanId);
  expect(stuck.length, "the old Plan's workouts from tomorrow on").toBeGreaterThan(1);

  await showCalendar(scenario);
  await expect(
    bannerText(scenario),
    "The Calendar should say the new Plan is waiting for the old Plan's workouts to come off",
  ).toHaveText(stuckLine(stuck.length, "1:12 PM"));
  await expect(retry(scenario)).toBeEnabled();
  expect(
    await dotOffFirstLine(scenario),
    "the warn dot sits on the first line of the failed banner",
  ).toBeLessThanOrEqual(2);
  const open = banner(scenario).getByRole("link", { name: "Open intervals.icu", exact: true });
  await expect(open).toHaveAttribute("href", "https://intervals.icu/calendar");
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(open).toHaveAttribute("rel", "noopener noreferrer");
  await capture(scenario, "cleanup-banner", 1180);
  await capture(scenario, "cleanup-banner", 760);

  const [byHand, ...left] = stuck;
  if (byHand === undefined) throw new TypeError("No old workout to delete by hand");
  scenario.calendar.deleteByAthlete(byHand.id);
  scenario.backend.setSyncClock(at("13:20"));
  scenario.calendar.delayMs = 400;
  await retry(scenario).click();
  await expect(retry(scenario), "Retry is disabled while it runs").toBeDisabled();
  await expect(bannerText(scenario)).toHaveText(
    `Your new Plan isn’t on intervals.icu yet. Removing ${stuck.length} workouts from intervals.icu…`,
  );
  expect(
    await dotOffFirstLine(scenario),
    "the warn dot sits on the one line of the retrying banner",
  ).toBeLessThanOrEqual(2);
  if (shots !== "")
    await scenario.page.screenshot({ path: join(shots, "cleanup-banner-retrying-1180-light.png") });
  await expect(
    bannerText(scenario),
    "Retry while intervals.icu still refuses brings the banner back with the new time, and the workout deleted by hand counts as removed",
  ).toHaveText(stuckLine(left.length, "1:20 PM"), { timeout: 30_000 });
  await expect(retry(scenario)).toBeEnabled();
  scenario.calendar.delayMs = 0;
  expect(
    laterEventsOf(scenario, scenario.firstPlanId)
      .map((event) => event.id)
      .sort(),
  ).toEqual(left.map((event) => event.id).sort());
  expect(writesOf(scenario, planId)).toEqual([]);

  scenario.calendar.refuseDeletes = false;
  scenario.backend.setSyncClock(at("13:25"));
  await retry(scenario).click();
  await expect(banner(scenario), "Once the old workouts are gone the banner goes").toHaveCount(0, {
    timeout: 30_000,
  });
  await expectCleanup(scenario, scenario.firstPlanId, "verified");
  await expectOnlyNewPlanFromTomorrow(scenario, planId, draft);
  await expect(
    scenario.page.locator('[data-calendar-grid] [data-copy="on-intervals"]').first(),
  ).toBeVisible();
});

test("moves the banner's time on after a failed background try, and removes it after one that works", async ({
  scenario,
}) => {
  test.setTimeout(240_000);
  scenario.backend.setSyncClock(at("14:00"));
  const stuck = laterEventsOf(scenario, scenario.firstPlanId);
  scenario.calendar.refuseDeletes = true;
  await replace(scenario);
  await expectCleanup(scenario, scenario.firstPlanId, "failed");
  await showCalendar(scenario);
  await expect(bannerText(scenario)).toHaveText(stuckLine(stuck.length, "2:00 PM"));

  scenario.backend.setSyncClock(at("14:16"));
  await scenario.backend.calendarRun();
  await expect(
    bannerText(scenario),
    "A failed background try moves the open banner's time on, with no page change",
  ).toHaveText(stuckLine(stuck.length, "2:16 PM"), { timeout: 30_000 });

  scenario.calendar.refuseDeletes = false;
  scenario.backend.setSyncClock(at("14:32"));
  await scenario.backend.calendarRun();
  await expect(
    banner(scenario),
    "A background try that works removes the open banner, as Retry does",
  ).toHaveCount(0, { timeout: 30_000 });
  await expectCleanup(scenario, scenario.firstPlanId, "verified");
});

test("makes no intervals.icu call when the athlete switches between the Calendar and Chat", async ({
  scenario,
}) => {
  test.setTimeout(120_000);
  await scenario.backend.calendarIdle();
  const lists = scenario.calendar.lists.length;
  const deletes = scenario.calendar.deletes.length;

  await switchPages(scenario);

  expect(scenario.calendar.lists.length - lists, "intervals.icu reads from page switches").toBe(0);
  expect(scenario.calendar.deletes.length - deletes).toBe(0);
});

test("never retries a failed cleanup because the athlete switched pages", async ({ scenario }) => {
  test.setTimeout(240_000);
  scenario.backend.setSyncClock(at("13:12"));
  scenario.calendar.refuseDeletes = true;
  await replace(scenario);
  await expectCleanup(scenario, scenario.firstPlanId, "failed");
  const failed = await cleanupOf(scenario, scenario.firstPlanId);
  const lists = scenario.calendar.lists.length;
  const deletes = scenario.calendar.deletes.length;

  await switchPages(scenario);

  expect(scenario.calendar.lists.length - lists, "intervals.icu reads from page switches").toBe(0);
  expect(scenario.calendar.deletes.length - deletes, "delete attempts from page switches").toBe(0);
  expect(await cleanupOf(scenario, scenario.firstPlanId)).toEqual(failed);
});

test("shows the banner over the Calendar with no Plan after End Plan's deletes are refused, and Retry clears it", async ({
  scenario,
}) => {
  test.setTimeout(240_000);
  scenario.backend.setSyncClock(at("10:40"));
  const stuck = laterEventsOf(scenario, scenario.firstPlanId);
  expect(stuck.length, "the Plan's workouts from tomorrow on").toBeGreaterThan(1);
  scenario.calendar.refuseDeletes = true;
  await showCalendar(scenario);
  await scenario.page.getByRole("button", { name: "Plan details", exact: true }).click();
  const sheet = scenario.page.locator("[data-plan-details]");
  await sheet.getByRole("button", { name: "End Plan", exact: true }).click();
  await scenario.page
    .locator("[data-end-confirm]")
    .getByRole("button", { name: "End Plan", exact: true })
    .click();
  await expect(sheet).toBeHidden({ timeout: 15_000 });
  await expect(
    scenario.page.getByRole("heading", { name: "Plan ended", exact: true }),
  ).toBeVisible();
  await expectCleanup(scenario, scenario.firstPlanId, "failed");
  await expect(scenario.page.getByText(/removed from intervals\.icu/u)).toHaveCount(0);

  await expect(
    bannerText(scenario),
    "The Calendar with no Plan should say the ended Plan's workouts are still on intervals.icu",
  ).toHaveText(
    `${stuck.length} workouts from your ended Plan are still on intervals.icu. They couldn’t be removed at 10:40 AM: intervals.icu refused the change.`,
    { timeout: 15_000 },
  );
  await expect(banner(scenario).getByRole("link", { name: "Open intervals.icu" })).toBeVisible();
  await capture(scenario, "cleanup-banner-ended", 1180);
  await capture(scenario, "cleanup-banner-ended", 760);

  scenario.calendar.refuseDeletes = false;
  scenario.backend.setSyncClock(at("10:45"));
  await retry(scenario).click();
  await expect(banner(scenario), "Once the old workouts are gone the banner goes").toHaveCount(0, {
    timeout: 30_000,
  });
  await expectCleanup(scenario, scenario.firstPlanId, "verified");
  expect(laterEventsOf(scenario, scenario.firstPlanId)).toEqual([]);
  await expect(
    scenario.page.getByText(`${stuck.length} workouts removed from intervals.icu.`, {
      exact: true,
    }),
    "The ended Plan's card counts the workouts the retry removed",
  ).toBeVisible({ timeout: 15_000 });
});

test("holds the newest Plan behind an older failed cleanup, and the banner's Retry sends it", async ({
  scenario,
}) => {
  test.setTimeout(300_000);
  scenario.backend.setSyncClock(at("09:05"));
  scenario.calendar.refuseDeletes = true;
  const stuck = laterEventsOf(scenario, scenario.firstPlanId);
  const second = await replace(scenario);
  await expectCleanup(scenario, scenario.firstPlanId, "failed");
  expect(writesOf(scenario, second.planId)).toEqual([]);

  const third = await replace(scenario);
  await expectCleanup(
    scenario,
    second.planId,
    "verified",
    "The second Plan never reached intervals.icu, so its cleanup has nothing to remove",
  );
  await expectCleanup(scenario, scenario.firstPlanId, "failed");
  expect(
    writesOf(scenario, third.planId),
    "The newest Plan's workouts reached intervals.icu next to the first Plan's, whose cleanup failed",
  ).toEqual([]);

  await showCalendar(scenario);
  await expect(
    bannerText(scenario),
    "The Calendar should say the newest Plan waits for the first Plan's workouts to come off",
  ).toHaveText(stuckLine(stuck.length, "9:05 AM"));

  scenario.calendar.refuseDeletes = false;
  scenario.backend.setSyncClock(at("09:12"));
  await retry(scenario).click();
  await expect(banner(scenario)).toHaveCount(0, { timeout: 30_000 });
  await expectCleanup(scenario, scenario.firstPlanId, "verified");
  await expectOnlyNewPlanFromTomorrow(scenario, third.planId, third.draft);
  expect(eventsOf(scenario, second.planId)).toEqual([]);
});

test.describe("with Approve", () => {
  test.use({ waitForApprove: true });

  test("shows the banner after Not now in the Approve sheet's Removing failed state", async ({
    scenario,
  }) => {
    test.setTimeout(240_000);
    scenario.backend.setSyncClock(at("16:40"));
    const stuck = laterEventsOf(scenario, scenario.firstPlanId);
    expect(stuck.length, "the old Plan's workouts from tomorrow on").toBeGreaterThan(1);
    scenario.calendar.refuseDeletes = true;
    await replace(scenario);
    const sheet = scenario.page.locator("[data-approve-sheet]");
    await expect(sheet).toBeVisible({ timeout: 30_000 });
    await sheet.getByRole("button", { name: /^Approve \d+ off, \d+ on$/u }).click();
    await expect(sheet.getByRole("alert")).toContainText(
      "Nothing from your new Plan was sent yet.",
      {
        timeout: 30_000,
      },
    );
    await expect(banner(scenario), "The banner waits while the sheet is open").toHaveCount(0);

    await sheet.getByRole("button", { name: "Not now", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(
      bannerText(scenario),
      "After Not now the Calendar keeps saying the new Plan is not on intervals.icu",
    ).toHaveText(stuckLine(stuck.length, "4:40 PM"));
    await expect(retry(scenario)).toBeEnabled();
  });

  test("shows the banner on the open Calendar after Not now while the sheet is still removing", async ({
    scenario,
  }) => {
    test.setTimeout(240_000);
    scenario.backend.setSyncClock(at("18:05"));
    const stuck = laterEventsOf(scenario, scenario.firstPlanId);
    expect(stuck.length, "the old Plan's workouts from tomorrow on").toBeGreaterThan(1);
    scenario.calendar.refuseDeletes = true;
    await replace(scenario);
    const sheet = scenario.page.locator("[data-approve-sheet]");
    await expect(sheet).toBeVisible({ timeout: 30_000 });
    scenario.calendar.delayMs = 1_500;
    await sheet.getByRole("button", { name: /^Approve \d+ off, \d+ on$/u }).click();
    await expect(sheet.getByText(/^Removing \d+ workouts? from intervals\.icu…$/u)).toBeVisible();
    await sheet.getByRole("button", { name: "Not now", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    scenario.calendar.delayMs = 0;
    await expectCleanup(scenario, scenario.firstPlanId, "failed");
    await expect(
      bannerText(scenario),
      "The open Calendar should show the banner once the removal fails, without a page change",
    ).toHaveText(stuckLine(stuck.length, "6:05 PM"), { timeout: 15_000 });
  });
});
