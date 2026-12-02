import { expect, test } from "@playwright/test";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { close, isoDay, launch, rideKey, snap, type Scenario } from "../helpers/calendar-app.js";

const EVENT = "Local cycling event";
const FTP = 280;
const RACE_S = 17_520;
const HOURLY_WATTS = [213, 210, 204, 190, 179];

function kindOf(structureJson: string): string | null {
  const structure: unknown = JSON.parse(structureJson);
  return structure !== null &&
    typeof structure === "object" &&
    "kind" in structure &&
    typeof structure.kind === "string"
    ? structure.kind
    : null;
}

async function eventWorkout(backend: PlanCreationBackend, planId: string | null) {
  if (planId === null) throw new TypeError("Training Plan was not activated");
  const event = (await backend.physicalWorkouts(planId)).find(
    (workout) => kindOf(workout.structureJson) === "event" && workout.dateKey !== null,
  );
  if (event?.dateKey == null) throw new TypeError("Training Plan has no event");
  return { ...event, planId, dateKey: event.dateKey };
}

function raceStreams() {
  const time = Array.from({ length: RACE_S }, (_, offset) => offset);
  return {
    time,
    watts: time.map((offset) => HOURLY_WATTS[Math.floor(offset / 3_600)] ?? 0),
  };
}

async function openActivityReview(scenario: Scenario) {
  await scenario.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(scenario.page.locator('[data-activity-review-state="ready"]')).toBeVisible();
}

test.describe("The coach's verdict on a race", () => {
  test("sends the coach the race's Event, length and power each hour, with no planned length", async ({
    playwright,
  }) => {
    const scenario = await launch(playwright, async (backend) => {
      const seed = await backend.seedActiveTraining({ goal: "event" });
      await backend.calendarIdle();
      const race = await eventWorkout(backend, seed.planId);
      await backend.seedCalendarRide({
        key: rideKey(7),
        dateKey: race.dateKey,
        name: "Synthetic race ride",
        movingS: RACE_S,
        distanceM: 142_000,
        averageWatts: 200,
        averageHeartRate: 151,
        load: 305,
        icu: { ftp: FTP, streams: raceStreams() },
        match: { planId: race.planId, planWorkoutId: race.id, decision: "confirmed" },
      });
      backend.setCivilDate(isoDay(race.dateKey));
      backend.verdictReplies.push(
        "A well-paced race: you held 73 to 76% for three hours, then eased to 64% in the last part. Ride easy until your legs feel fresh.",
      );
      return isoDay(race.dateKey);
    });
    try {
      await openActivityReview(scenario);
      const verdict = scenario.page.getByRole("region", { name: "Coach’s verdict" });
      await expect(verdict).toContainText("A well-paced race", { timeout: 15_000 });
      await expect(verdict.locator("[data-verdict-meta]")).toHaveText(
        /^Written [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}, \d{1,2}:\d{2} [AP]M, from your ride file and your Plan$/u,
      );
      expect(scenario.backend.verdictRequests).toHaveLength(1);
      const asked = scenario.backend.verdictRequests[0];
      expect(asked?.matched, "the verdict request carries no race facts").toEqual({
        kind: "race",
        race: {
          name: EVENT,
          role: "goal",
          durationS: RACE_S,
          power: {
            unit: "percent-of-ftp",
            parts: [
              { part: "0–1 h", averagePower: 76 },
              { part: "1–2 h", averagePower: 75 },
              { part: "2–3 h", averagePower: 73 },
              { part: "3–4 h", averagePower: 68 },
              { part: "4 h–end", averagePower: 64 },
            ],
          },
        },
        noteBeforeRide: null,
      });
      expect(
        asked?.week?.workouts.find((workout) => workout.name === EVENT)?.durationS,
        "the verdict request gives the race its placeholder length",
      ).toBeNull();
      await snap(scenario, "race-verdict");
    } finally {
      await close(scenario);
    }
  });
});
