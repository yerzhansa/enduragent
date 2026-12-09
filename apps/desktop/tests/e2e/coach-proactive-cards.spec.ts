import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  cell,
  close,
  isoDay,
  launch,
  minutesOf,
  openCalendar,
  rideKey,
  type Scenario,
} from "../helpers/calendar-app.js";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { recordScreencast } from "../helpers/screencast.js";

const evidence = process.env.PROACTIVE_CARDS_EVIDENCE_DIR;
const MORNING_NOTE =
  "Sleep was short and HRV is below your usual. Ride it as planned, all in Zone 2.";
const VERDICT = "Steady and easy, which is what the day needed.";
const WEEK_NOTE =
  "A steady first week. Saturday’s long ride is the session that matters next week.";

interface PlannedWorkout {
  readonly id: string;
  readonly dateKey: number;
  readonly name: string;
  readonly minutes: number;
}

function duration(minutes: number): string {
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

async function firstWorkout(backend: PlanCreationBackend, planId: string): Promise<PlannedWorkout> {
  const first = (await backend.physicalWorkouts(planId))
    .flatMap((workout) =>
      workout.dateKey === null ? [] : [{ ...workout, dateKey: workout.dateKey }],
    )
    .sort((left, right) => left.dateKey - right.dateKey)[0];
  if (first === undefined) throw new TypeError("Training Plan has no dated workouts");
  const structure = JSON.parse(first.structureJson) as { readonly name?: unknown };
  if (typeof structure.name !== "string") throw new TypeError("Stored Workout has no name");
  return {
    id: first.id,
    dateKey: first.dateKey,
    name: structure.name,
    minutes: minutesOf(first.structureJson),
  };
}

async function seedMorning(backend: PlanCreationBackend): Promise<{
  readonly today: string;
  readonly workout: PlannedWorkout;
}> {
  const seed = await backend.seedActiveTraining();
  if (seed.planId === null) throw new TypeError("Training Plan was not activated");
  await backend.calendarIdle();
  const workout = await firstWorkout(backend, seed.planId);
  const today = isoDay(workout.dateKey);
  backend.setCivilDate(today);
  for (const back of [3, 2, 1]) {
    await backend.seedWellness(addCivilDays(workout.dateKey, -back), {
      hrvMs: 66,
      sleepS: 27_000,
      restingHeartRateBpm: 47,
    });
  }
  await backend.seedWellness(workout.dateKey, {
    hrvMs: 58,
    sleepS: 20_400,
    restingHeartRateBpm: 49,
    fitness: 40,
    fatigue: 51,
  });
  backend.setSyncClock(Date.parse(`${today}T07:00:00Z`));
  backend.morningCheckReplies.push(MORNING_NOTE);
  await backend.considerMorningCheck();
  return { today, workout };
}

async function seedOneWorkoutChange(backend: PlanCreationBackend): Promise<string> {
  backend.setCivilDate("1998-01-01");
  const seed = await backend.seedActiveTraining({ goal: "event" });
  if (seed.planId === null) throw new TypeError("Training Plan was not activated");
  await backend.calendarIdle();
  const previewed = await backend.previewChange({
    commandId: "proactive-cards-preview",
    planId: seed.planId,
    expectedVersion: 1,
    intent: { kind: "weekday-duration", day: 1, minutes: 30 },
  });
  if (previewed.status !== "previewed" || previewed.change.diff.length !== 1)
    throw new TypeError("The one-workout change was not previewed");
  return "1998-01-01";
}

async function film(scenario: Scenario, name: string): Promise<(() => Promise<void>) | null> {
  if (evidence === undefined) return null;
  await mkdir(evidence, { recursive: true });
  const stop = await recordScreencast(scenario.page.context(), scenario.page);
  return () => stop(join(evidence, `${name}.webm`));
}

async function shot(scenario: Scenario, name: string, part?: Locator): Promise<void> {
  if (evidence === undefined) return;
  await mkdir(evidence, { recursive: true });
  const path = join(evidence, `${name}.png`);
  if (part === undefined) await scenario.page.screenshot({ path });
  else await part.screenshot({ path });
}

function conversation(page: Page): Locator {
  return page.getByRole("log", { name: "Coach conversation" });
}

async function reopenCoach(page: Page): Promise<void> {
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await navigation.getByRole("button", { name: "Settings", exact: true }).click();
  await navigation.getByRole("button", { name: "Coach", exact: true }).click();
}

async function syncNow(scenario: Scenario): Promise<void> {
  const syncs = scenario.backend.syncs;
  await scenario.page.locator("button.sync-chip").click();
  await expect.poll(() => scenario.backend.syncs).toBeGreaterThan(syncs);
}

async function syncNowAndRereadSignIn(scenario: Scenario): Promise<void> {
  const methods = scenario.backend.requestedMethods;
  const from = methods.length;
  await syncNow(scenario);
  await expect
    .poll(() => {
      const since = methods.slice(from);
      return since.indexOf("getRuntimeConfig", since.indexOf("sync") + 1) !== -1;
    })
    .toBe(true);
  await scenario.page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

interface TrainingWeeks {
  readonly planId: string;
  readonly start: number;
  readonly workouts: readonly PlannedWorkout[];
}

async function trainingWeeks(backend: PlanCreationBackend): Promise<TrainingWeeks> {
  const seed = await backend.seedActiveTraining();
  if (seed.planId === null) throw new TypeError("Training Plan was not activated");
  await backend.calendarIdle();
  const shape = await backend.planShape(seed.planId);
  const workouts = (await backend.physicalWorkouts(seed.planId))
    .flatMap((workout) => {
      if (workout.dateKey === null) return [];
      const structure = JSON.parse(workout.structureJson) as { readonly name?: unknown };
      if (typeof structure.name !== "string") throw new TypeError("Stored Workout has no name");
      return [
        {
          id: workout.id,
          dateKey: workout.dateKey,
          name: structure.name,
          minutes: minutesOf(workout.structureJson),
        },
      ];
    })
    .sort((left, right) => left.dateKey - right.dateKey);
  return { planId: seed.planId, start: shape.startDateKey, workouts };
}

test.describe("Coach proactive cards", () => {
  test("a morning check shows four facts and Ride as planned leaves a receipt", async ({
    playwright,
  }) => {
    let planned: PlannedWorkout | undefined;
    const scenario = await launch(
      playwright,
      async (backend) => {
        const { today, workout } = await seedMorning(backend);
        planned = workout;
        return today;
      },
      "light",
      { proactiveCards: true, extraEnv: { TZ: "UTC" } },
    );
    const stop = await film(scenario, "morning-check-ride-as-planned");
    try {
      if (planned === undefined) throw new TypeError("No planned workout");
      const page = scenario.page;
      await reopenCoach(page);
      const card = conversation(page).getByRole("region", {
        name: `${planned.name} today: ${duration(planned.minutes)}`,
        exact: true,
      });
      await expect(card).toBeVisible();
      await expect(card.getByText(/^Morning check · /u)).toHaveText(
        /^Morning check · (?:07:00|7:00\sAM)$/u,
      );
      await expect(card.locator("dt")).toHaveText(["HRV", "Sleep", "Form", "Resting HR"]);
      await expect(card.locator("dd")).toHaveText(["58 ms · -12%", "5 h 40 min", "-11", "49 bpm"]);
      await expect(card.getByText(MORNING_NOTE, { exact: true })).toBeVisible();
      await shot(scenario, "morning-check-light", card);
      await card.getByRole("button", { name: "Ride as planned", exact: true }).click();
      const receipt = conversation(page).getByText(
        `Riding as planned · ${planned.name}, ${duration(planned.minutes)}`,
        { exact: true },
      );
      await expect(receipt).toBeVisible();
      await expect(card).toHaveCount(0);
      expect(scenario.backend.requestedMethods).toContain("answerCoachCard");
      expect(scenario.backend.requestedMethods).not.toContain("enqueueChatMessage");
      await shot(scenario, "morning-check-receipt-light");
    } finally {
      await stop?.();
      await close(scenario);
    }
  });

  test("Make it easier fills the composer and sends nothing", async ({ playwright }) => {
    let planned: PlannedWorkout | undefined;
    const scenario = await launch(
      playwright,
      async (backend) => {
        const { today, workout } = await seedMorning(backend);
        planned = workout;
        return today;
      },
      "light",
      { proactiveCards: true, extraEnv: { TZ: "UTC" } },
    );
    const stop = await film(scenario, "morning-check-make-it-easier");
    try {
      if (planned === undefined) throw new TypeError("No planned workout");
      const page = scenario.page;
      await reopenCoach(page);
      const card = conversation(page).getByRole("region", {
        name: `${planned.name} today: ${duration(planned.minutes)}`,
        exact: true,
      });
      await card.getByRole("button", { name: "Make it easier", exact: true }).click();
      await expect(page.locator("#message")).toHaveValue(
        `Can you make today’s ${planned.name} easier? I slept 5 h 40 min and my HRV is 12% below usual.`,
      );
      await expect(page.locator("#message")).toBeFocused();
      await expect(card).toBeVisible();
      await expect(
        card.getByRole("button", { name: "Ride as planned", exact: true }),
      ).toBeEnabled();
      expect(scenario.backend.requestedMethods).not.toContain("enqueueChatMessage");
      expect(scenario.backend.requestedMethods).not.toContain("answerCoachCard");
      await shot(scenario, "morning-check-make-it-easier-light");
    } finally {
      await stop?.();
      await close(scenario);
    }
  });

  test("a synced ride posts a debrief that opens its Activity review", async ({ playwright }) => {
    const activityId = rideKey(7);
    let planned: PlannedWorkout | undefined;
    const scenario = await launch(
      playwright,
      async (backend) => {
        const seed = await backend.seedActiveTraining();
        if (seed.planId === null) throw new TypeError("Training Plan was not activated");
        await backend.calendarIdle();
        const workout = await firstWorkout(backend, seed.planId);
        planned = workout;
        const today = isoDay(workout.dateKey);
        backend.setCivilDate(today);
        backend.setSyncClock(Date.parse(`${today}T10:22:00Z`));
        await backend.seedCalendarRide({
          key: activityId,
          dateKey: workout.dateKey,
          name: "Synthetic endurance ride",
          movingS: 3_720,
          distanceM: 31_200,
          averageWatts: 171,
          averageHeartRate: 132,
          load: 48,
          icu: {
            streams: {
              time: Array.from({ length: 3_720 }, (_, at) => at),
              watts: Array.from({ length: 3_720 }, () => 171),
            },
          },
          match: { planId: seed.planId, planWorkoutId: workout.id, decision: "confirmed" },
        });
        backend.verdictReplies.push(VERDICT);
        await backend.recordSuccessfulSync(Date.parse(`${today}T06:00:00Z`));
        return today;
      },
      "light",
      { proactiveCards: true, extraEnv: { TZ: "UTC" } },
    );
    const stop = await film(scenario, "ride-debrief-open-review");
    try {
      const page = scenario.page;
      const debrief = conversation(page).getByRole("region", {
        name: `${planned?.name} · 1 h 2 min · 31 km`,
        exact: true,
      });
      await expect(debrief).toHaveCount(0);
      const syncs = scenario.backend.syncs;
      await page.locator("button.sync-chip").click();
      await expect.poll(() => scenario.backend.syncs).toBe(syncs + 1);
      await expect(debrief).toBeVisible({ timeout: 30_000 });
      await expect(debrief.getByText(/^Ride debrief · /u)).toBeVisible();
      await expect(debrief.locator("dt")).toHaveText(["Load", "Avg power", "Avg HR"]);
      await expect(debrief.locator("dd")).toHaveText(["48", "171 W", "132 bpm"]);
      await expect(debrief.getByText(VERDICT, { exact: true })).toBeVisible();
      await shot(scenario, "ride-debrief-light", debrief);
      await debrief.getByRole("button", { name: "Open Activity review", exact: true }).click();
      await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
      await expect(page.locator(`[data-ride-detail="${activityId}"]`)).toBeVisible();
      await expect(page.getByRole("region", { name: "Coach’s verdict" })).toContainText(VERDICT);
      expect(scenario.backend.requestedMethods).not.toContain("enqueueChatMessage");
      await shot(scenario, "ride-debrief-activity-review-light");
    } finally {
      await stop?.();
      await close(scenario);
    }
  });

  test("a one-workout change shows the compact card and Approve changes the Calendar", async ({
    playwright,
  }) => {
    const monday = 19980105;
    const scenario = await launch(playwright, (backend) => seedOneWorkoutChange(backend), "light", {
      proactiveCards: true,
      extraEnv: { TZ: "UTC" },
    });
    const stop = await film(scenario, "workout-change-approve");
    try {
      const page = scenario.page;
      const navigation = page.getByRole("navigation", { name: "Main navigation" });
      await navigation.getByRole("button", { name: "Settings", exact: true }).click();
      await navigation.getByRole("button", { name: "Coach", exact: true }).click();
      const changes = page.locator('[data-conversation-projection^="plan-change"]');
      const card = changes.getByRole("region", {
        name: "Monday: Easy ride becomes 30 min",
        exact: true,
      });
      await expect(card).toBeVisible();
      await expect(card.getByText("Workout change · needs your OK", { exact: true })).toBeVisible();
      await expect(card.getByText("45 min → 30 min", { exact: true })).toBeVisible();
      await expect(
        card.getByText("Goes to intervals.icu after you approve, so your head unit gets it.", {
          exact: true,
        }),
      ).toBeVisible();
      await expect(card.getByRole("button", { name: "Apply to Plan" })).toHaveCount(0);
      await shot(scenario, "workout-change-light", card);
      await card.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(
        changes.getByText("Approved · Monday’s Easy ride is 30 min on intervals.icu", {
          exact: true,
        }),
      ).toBeVisible();
      await expect(card).toHaveCount(0);
      const library = await scenario.backend.library();
      expect(library.changes.map((change) => change.status)).toEqual(["applied"]);
      await shot(scenario, "workout-change-receipt-light");
      await openCalendar(scenario);
      await expect(cell(scenario, monday)).toContainText("Easy ride30m");
      await expect(cell(scenario, monday)).not.toContainText("45m");
      await shot(scenario, "workout-change-calendar-light");
    } finally {
      await stop?.();
      await close(scenario);
    }
  });

  test("Not now on a one-workout change leaves the workout as it was", async ({ playwright }) => {
    const monday = 19980105;
    const scenario = await launch(playwright, (backend) => seedOneWorkoutChange(backend), "light", {
      proactiveCards: true,
      extraEnv: { TZ: "UTC" },
    });
    const stop = await film(scenario, "workout-change-not-now");
    try {
      const page = scenario.page;
      const changes = page.locator('[data-conversation-projection^="plan-change"]');
      const card = changes.getByRole("region", {
        name: "Monday: Easy ride becomes 30 min",
        exact: true,
      });
      await card.getByRole("button", { name: "Not now", exact: true }).click();
      await expect(
        changes.getByText("Not applied · Monday’s Easy ride stays 45 min", { exact: true }),
      ).toBeVisible();
      await expect(card).toHaveCount(0);
      await expect
        .poll(async () => (await scenario.backend.library()).changes.map((change) => change.status))
        .toEqual(["cancelled"]);
      await expect
        .poll(() => scenario.backend.requestedMethods.includes("answerCoachCard"))
        .toBe(true);
      expect(scenario.backend.requestedMethods).not.toContain("enqueueChatMessage");
      await shot(scenario, "workout-change-not-applied-light");
      await openCalendar(scenario);
      await expect(cell(scenario, monday)).toContainText("Easy ride45m");
    } finally {
      await stop?.();
      await close(scenario);
    }
  });
  test("a workout missed yesterday posts after the morning sync and Move it fills the composer", async ({
    playwright,
  }) => {
    let missed: PlannedWorkout | undefined;
    const scenario = await launch(
      playwright,
      async (backend) => {
        const plan = await trainingWeeks(backend);
        const lastDay = addCivilDays(plan.start, 6);
        missed = plan.workouts.find(
          (workout) =>
            workout.dateKey < lastDay &&
            plan.workouts.filter((other) => other.dateKey === workout.dateKey).length === 1,
        );
        if (missed === undefined) throw new TypeError("Training Week 1 has no lone workout");
        const today = isoDay(addCivilDays(missed.dateKey, 1));
        backend.setCivilDate(today);
        backend.setSyncClock(Date.parse(`${today}T07:10:00Z`));
        return today;
      },
      "light",
      { proactiveCards: true, extraEnv: { TZ: "UTC" } },
    );
    const stop = await film(scenario, "missed-workout-move-it");
    try {
      if (missed === undefined) throw new TypeError("No missed workout");
      const page = scenario.page;
      const card = conversation(page).getByRole("region", {
        name: `Yesterday: ${missed.name}, ${duration(missed.minutes)}`,
        exact: true,
      });
      await expect(card).toHaveCount(0);
      await syncNow(scenario);
      await expect(card).toBeVisible({ timeout: 30_000 });
      await expect(card.getByText(/^Missed workout · /u)).toBeVisible();
      await expect(card.locator("dt")).toHaveText(["This week", "Next workout"]);
      await expect(card.locator("dd").first()).toHaveText(/^0 of \d+ done$/u);
      await expect(
        card.getByText(
          "No ride synced for it. Choose what to do, and the coach adjusts the rest of the week.",
          { exact: true },
        ),
      ).toBeVisible();
      await shot(scenario, "missed-workout-light", card);
      await card.getByRole("button", { name: "Move it", exact: true }).click();
      await expect(page.locator("#message")).toHaveValue(
        `Can you move yesterday’s ${missed.name} to another day this week?`,
      );
      await expect(page.locator("#message")).toBeFocused();
      await expect(card).toBeVisible();
      expect(scenario.backend.requestedMethods).not.toContain("enqueueChatMessage");
      expect(scenario.backend.requestedMethods).not.toContain("answerCoachCard");
      await shot(scenario, "missed-workout-move-it-light");
    } finally {
      await stop?.();
      await close(scenario);
    }
  });

  test("a finished Training Week posts its review and Open Calendar shows the new week", async ({
    playwright,
  }) => {
    let nextStart = 0;
    const scenario = await launch(
      playwright,
      async (backend) => {
        const plan = await trainingWeeks(backend);
        const lastDay = addCivilDays(plan.start, 6);
        nextStart = addCivilDays(plan.start, 7);
        const ridden = plan.workouts.find((workout) => workout.dateKey <= lastDay);
        if (ridden === undefined) throw new TypeError("Training Week 1 has no workout");
        await backend.seedCalendarRide({
          key: rideKey(5),
          dateKey: ridden.dateKey,
          name: ridden.name,
          movingS: ridden.minutes * 60,
          distanceM: 30_000,
          averageWatts: 165,
          load: 52,
          match: { planId: plan.planId, planWorkoutId: ridden.id, decision: "confirmed" },
        });
        await backend.seedWellness(plan.start, { fitness: 40, fatigue: 48 });
        await backend.seedWellness(lastDay, { fitness: 41, fatigue: 55 });
        backend.weekReviewReplies.push(WEEK_NOTE);
        const today = isoDay(nextStart);
        backend.setCivilDate(today);
        backend.setSyncClock(Date.parse(`${today}T07:05:00Z`));
        return today;
      },
      "light",
      { proactiveCards: true, extraEnv: { TZ: "UTC" } },
    );
    const stop = await film(scenario, "week-review-open-calendar");
    try {
      const page = scenario.page;
      const card = conversation(page).getByRole("region", { name: /^Training Week 1 · /u });
      await expect(card).toHaveCount(0);
      await syncNow(scenario);
      await expect(card).toBeVisible({ timeout: 30_000 });
      await expect(card.getByText(/^Week review · /u)).toBeVisible();
      await expect(card.locator("dt")).toHaveText(["Workouts", "Time", "Load", "Form"]);
      await expect(card.locator("dd")).toHaveText([
        /^1 of \d+ done$/u,
        /^.+ of .+$/u,
        "52",
        "-8 → -14",
      ]);
      await expect(
        card.getByRole("list", { name: "Next week" }).getByRole("listitem"),
      ).not.toHaveCount(0);
      await expect(card.getByText(WEEK_NOTE, { exact: true })).toBeVisible();
      expect(scenario.backend.weekReviewRequests).toHaveLength(1);
      await shot(scenario, "week-review-light", card);
      await card.getByRole("button", { name: "Open Calendar", exact: true }).click();
      await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
      await expect(cell(scenario, nextStart)).toBeVisible();
      await expect(cell(scenario, addCivilDays(nextStart, 6))).toBeVisible();
      expect(scenario.backend.requestedMethods).not.toContain("enqueueChatMessage");
      await shot(scenario, "week-review-calendar-light");
    } finally {
      await stop?.();
      await close(scenario);
    }
  });

  test("a sign-in intervals.icu accepts again while syncs still fail turns Sign in again into Sync now, also after a reload", async ({
    playwright,
  }) => {
    const scenario = await launch(
      playwright,
      async (backend) => {
        const today = "1998-03-10";
        backend.setCivilDate(today);
        await backend.recordSuccessfulSync(Date.parse("1998-03-09T06:00:00Z"));
        backend.setSyncClock(Date.parse(`${today}T08:30:00Z`));
        backend.credentialRejected = true;
        backend.syncFails = true;
        return today;
      },
      "light",
      { proactiveCards: true, extraEnv: { TZ: "UTC" } },
    );
    const page = scenario.page;
    const saved = await page.evaluate(
      (value) => window.enduragentAuth.writeCredential({ slot: "intervals-icu", value }),
      `intervals-oauth:${"k".repeat(43)}`,
    );
    expect(saved).toMatchObject({ slot: "intervals-icu", status: "configured" });
    await page.reload();
    await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
      timeout: 30_000,
    });
    const stop = await film(scenario, "sync-problem-sign-in-works-again");
    try {
      await syncNow(scenario);
      const rejected = conversation(page).getByRole("region", {
        name: "intervals.icu stopped accepting your sign-in",
        exact: true,
      });
      await expect(rejected).toBeVisible({ timeout: 30_000 });
      await expect(
        rejected.getByRole("button", { name: "Sign in again", exact: true }),
      ).toBeVisible();
      await shot(scenario, "sync-problem-rejected-light", rejected);

      scenario.backend.credentialRejected = false;
      await syncNowAndRereadSignIn(scenario);
      await expect(
        rejected.getByRole("button", { name: "Sign in again", exact: true }),
        "a failed sync with no answer for the sign-in says nothing about it",
      ).toBeVisible();

      scenario.backend.credentialAnswered = true;
      await syncNow(scenario);
      const notSyncing = conversation(page).getByRole("region", {
        name: /^intervals\.icu hasn’t synced since /u,
      });
      await expect(notSyncing).toBeVisible({ timeout: 30_000 });
      await expect(notSyncing.getByRole("button", { name: "Sync now", exact: true })).toBeVisible();
      await expect(rejected).toHaveCount(0);
      await shot(scenario, "sync-problem-sign-in-works-again-light", notSyncing);

      await page.reload();
      await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
        timeout: 30_000,
      });
      await expect(notSyncing.getByRole("button", { name: "Sync now", exact: true })).toBeVisible({
        timeout: 30_000,
      });
    } finally {
      await stop?.();
      await close(scenario);
    }
  });

  test("a rejected sign-in posts the sync problem, Sign in again opens the sign-in, and a good sync leaves the receipt", async ({
    playwright,
  }) => {
    const scenario = await launch(
      playwright,
      async (backend) => {
        const today = "1998-03-10";
        backend.setCivilDate(today);
        await backend.recordSuccessfulSync(Date.parse("1998-03-09T06:00:00Z"));
        backend.setSyncClock(Date.parse(`${today}T08:30:00Z`));
        backend.credentialRejected = true;
        backend.syncFails = true;
        return today;
      },
      "light",
      { proactiveCards: true, extraEnv: { TZ: "UTC" } },
    );
    const stop = await film(scenario, "sync-problem-sign-in-again");
    try {
      const page = scenario.page;
      const card = conversation(page).getByRole("region", {
        name: "intervals.icu stopped accepting your sign-in",
        exact: true,
      });
      await expect(card).toHaveCount(0);
      await syncNow(scenario);
      await expect(card).toBeVisible({ timeout: 30_000 });
      await expect(card.getByText(/^Sync problem · /u)).toBeVisible();
      await expect(card.locator("dt")).toHaveText(["Last good sync", "Waiting"]);
      await expect(card.locator("dd").last()).toHaveText("New rides, wellness");
      await expect(card.getByRole("button", { name: "Sync now" })).toHaveCount(0);
      await shot(scenario, "sync-problem-light", card);
      await card.getByRole("button", { name: "Sign in again", exact: true }).click();
      const signIn = page.locator("#onboarding-training-panel-settings");
      await expect(signIn).toBeVisible();
      await expect(signIn.locator("h3")).toBeFocused();
      await shot(scenario, "sync-problem-sign-in-light");

      scenario.backend.credentialRejected = false;
      scenario.backend.syncFails = false;
      scenario.backend.setSyncClock(Date.parse("1998-03-10T09:14:00Z"));
      await syncNow(scenario);
      await page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: "Coach", exact: true })
        .click();
      const receipt = conversation(page).getByText(/^intervals\.icu is syncing again · /u);
      await expect(receipt).toBeVisible({ timeout: 30_000 });
      await expect(card).toHaveCount(0);
      expect(scenario.backend.requestedMethods).not.toContain("enqueueChatMessage");
      await shot(scenario, "sync-problem-receipt-light");
    } finally {
      await stop?.();
      await close(scenario);
    }
  });
});
