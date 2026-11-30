import { expect, test } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  cell,
  close,
  isoDay,
  launch,
  minutesOf,
  rideKey,
  snap,
  type Scenario,
} from "../helpers/calendar-app.js";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const THEMES: readonly ("light" | "dark")[] = ["light", "dark"];
const WIDTHS: readonly number[] = [1180, 760];

interface DatedWorkout {
  readonly id: string;
  readonly dateKey: number;
  readonly name: string;
  readonly minutes: number;
}

async function datedWorkouts(
  backend: PlanCreationBackend,
  planId: string,
): Promise<DatedWorkout[]> {
  return (await backend.physicalWorkouts(planId))
    .flatMap((workout) => {
      if (workout.dateKey === null) return [];
      const structure: unknown = JSON.parse(workout.structureJson);
      if (
        structure === null ||
        typeof structure !== "object" ||
        !("name" in structure) ||
        typeof structure.name !== "string"
      )
        return [];
      return [
        {
          id: workout.id,
          dateKey: workout.dateKey,
          name: structure.name,
          minutes: Math.round(minutesOf(workout.structureJson)),
        },
      ];
    })
    .sort((left, right) => left.dateKey - right.dateKey || left.id.localeCompare(right.id));
}

function weekdayOf(dateKey: number): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${isoDay(dateKey)}T00:00:00Z`),
  );
}

function lengthOf(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes}m` : `${hours}h ${minutes % 60}m`;
}

async function openActivityReview(scenario: Scenario): Promise<void> {
  await scenario.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(scenario.page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

async function shots(scenario: Scenario, name: string): Promise<void> {
  for (const width of WIDTHS) {
    await scenario.fixture.setViewport(width, 860);
    await snap(scenario, `${name}-${width}`);
  }
  await scenario.fixture.setViewport(1280, 860);
}

for (const theme of THEMES) {
  test.describe(`Next on Activity review (${theme})`, () => {
    test("the newest ride points at the next open Plan Workout, and its button opens that workout on the Calendar", async ({
      playwright,
    }) => {
      let next: DatedWorkout | undefined;
      let today = 0;
      const scenario = await launch(
        playwright,
        async (backend) => {
          const seed = await backend.seedActiveTraining();
          if (seed.planId === null) throw new TypeError("Training Plan was not activated");
          await backend.calendarIdle();
          const workouts = await datedWorkouts(backend, seed.planId);
          const index = workouts.findIndex(
            (workout, at) =>
              at > 0 &&
              workouts[at + 1] !== undefined &&
              (workouts[at + 1]?.dateKey ?? 0) <= addCivilDays(workout.dateKey, 6) &&
              (workouts[at + 1]?.dateKey ?? 0) > workout.dateKey,
          );
          const late = workouts[index - 1];
          const waiting = workouts[index];
          next = workouts[index + 1];
          if (late === undefined || waiting === undefined || next === undefined)
            throw new TypeError("Training Plan has no three workouts in a row");
          today = waiting.dateKey;
          backend.setCivilDate(isoDay(today));
          await backend.seedCalendarRide({
            key: rideKey(1),
            dateKey: today,
            name: "Synthetic late ride",
            movingS: late.minutes * 60,
            distanceM: late.minutes * 420,
            match: { planId: seed.planId, planWorkoutId: late.id, decision: "confirmed" },
          });
          await backend.seedCalendarRide({
            key: rideKey(2),
            dateKey: addCivilDays(today, -1),
            name: "Synthetic early ride",
            movingS: waiting.minutes * 60,
            distanceM: waiting.minutes * 420,
            match: { planId: seed.planId, planWorkoutId: waiting.id, decision: "suggested" },
          });
          await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
          return isoDay(today);
        },
        theme,
      );
      try {
        if (next === undefined) throw new TypeError("No next workout was seeded");
        const page = scenario.page;
        await openActivityReview(scenario);
        const list = page.getByRole("navigation", { name: "Activities" });
        await expect(list.locator(`[data-ride-id="${rideKey(2)}"]`)).toContainText("Is this");
        await expect(page.locator(`[data-ride-detail="${rideKey(1)}"]`)).toBeVisible();
        const card = page.getByRole("region", { name: "Next", exact: true });
        await expect(card, "the newest ride has no Next card").toBeVisible();
        const weekday = weekdayOf(next.dateKey);
        await expect(card).toContainText(`${weekday}: ${next.name}, ${lengthOf(next.minutes)}.`);
        await shots(scenario, `ride-next-plan-${theme}`);
        await list.locator(`[data-ride-id="${rideKey(2)}"]`).click();
        await expect(page.locator(`[data-ride-detail="${rideKey(2)}"]`)).toBeVisible();
        await expect(page.getByRole("region", { name: "Next", exact: true })).toHaveCount(0);
        await list.locator(`[data-ride-id="${rideKey(1)}"]`).click();
        await card.getByRole("button", { name: `Open ${weekday}’s workout`, exact: true }).click();
        await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
        const sheet = page.getByRole("dialog", { name: next.name, exact: true });
        await expect(sheet, "Next's button opens that workout's sheet").toBeVisible();
        await expect(cell(scenario, today)).toContainText("Is this it?");
        await snap(scenario, `ride-next-plan-sheet-${theme}`);
      } finally {
        await close(scenario);
      }
    });

    test("a ride with no Plan asks the coach for one as a Chat draft that keeps the earlier draft", async ({
      playwright,
    }) => {
      const scenario = await launch(
        playwright,
        async (backend) => {
          const today = 19980120;
          backend.setCivilDate(isoDay(today));
          await backend.seedCalendarRide({
            key: rideKey(4),
            dateKey: addCivilDays(today, -1),
            name: "Synthetic café ride",
            movingS: 3_300,
            distanceM: 24_100,
          });
          await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
          return isoDay(today);
        },
        theme,
        { keepsDraftText: true },
      );
      try {
        const page = scenario.page;
        const composer = page.locator("textarea#message");
        await expect(composer).toBeVisible();
        await composer.fill("Keep my existing draft");
        await openActivityReview(scenario);
        const card = page.getByRole("region", { name: "Next", exact: true });
        await expect(card, "a ride with no Plan has no Next card").toBeVisible();
        await expect(card).toContainText("No Plan yet, so nothing is scheduled.");
        await shots(scenario, `ride-next-no-plan-${theme}`);
        await card.getByRole("button", { name: "Ask the coach for a Plan", exact: true }).click();
        await expect(composer).toHaveValue(
          "Keep my existing draft\n\nHelp me build a training Plan.",
        );
        await snap(scenario, `ride-next-no-plan-draft-${theme}`);
      } finally {
        await close(scenario);
      }
    });

    test("after an FTP test ride, Next asks to check its proposal and opens the FTP sheet", async ({
      playwright,
    }) => {
      const key = rideKey(5);
      const scenario = await launch(
        playwright,
        async (backend) => {
          const seed = await backend.seedActiveTraining();
          if (seed.planId === null) throw new TypeError("Training Plan was not activated");
          await backend.calendarIdle();
          const ftpTest = (await datedWorkouts(backend, seed.planId))[1];
          if (ftpTest === undefined) throw new TypeError("Training Plan has no second workout");
          const today = addCivilDays(ftpTest.dateKey, 1);
          backend.setCivilDate(isoDay(today));
          const seconds = 1_800;
          await backend.seedCalendarRide({
            key,
            dateKey: ftpTest.dateKey,
            name: "Synthetic FTP test",
            movingS: seconds,
            distanceM: 16_000,
            averageWatts: 250,
            icu: {
              streams: {
                time: Array.from({ length: seconds }, (_, second) => second),
                watts: Array.from({ length: seconds }, () => 250),
              },
            },
            match: { planId: seed.planId, planWorkoutId: ftpTest.id, decision: "confirmed" },
          });
          await backend.markFtpTestRide(ftpTest.id, key, "20-minute FTP test");
          backend.icuFtp.settings = {
            id: 77,
            ftp: 210,
            indoorFtp: null,
            updated: `${isoDay(addCivilDays(ftpTest.dateKey, -60))}T08:00:00.120+00:00`,
          };
          await backend.syncFtp();
          await backend.recordSuccessfulSync(Date.parse(`${isoDay(today)}T06:00:00Z`));
          return isoDay(today);
        },
        theme,
      );
      try {
        const page = scenario.page;
        await openActivityReview(scenario);
        await expect(page.locator(`[data-ride-detail="${key}"]`)).toBeVisible();
        const card = page.getByRole("region", { name: "Next", exact: true });
        await expect(card, "the FTP test ride has no Next card").toBeVisible();
        await expect(card).toContainText(
          "Your FTP test is done. Check the FTP it proposes before your next workout.",
        );
        await shots(scenario, `ride-next-ftp-test-${theme}`);
        await card.getByRole("button", { name: "Review the FTP proposal", exact: true }).click();
        const sheet = page.getByRole("complementary", { name: "FTP" });
        await expect(sheet, "Next's button opens the FTP sheet").toBeVisible();
        await expect(sheet.getByRole("region", { name: "The coach’s FTP proposal" })).toBeVisible();
        await snap(scenario, `ride-next-ftp-sheet-${theme}`);
        expect(scenario.backend.icuFtp.writes).toEqual([]);
      } finally {
        await close(scenario);
      }
    });
  });
}
