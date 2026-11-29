import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { PlanCalendarRpcResultSchema } from "@enduragent/coach-contract";
import { addCivilDays } from "@enduragent/kernel/planning";
import { createMemoryPlanCalendar } from "./helpers/plan-calendar-fake.js";
import { PlanCreationBackend } from "./helpers/plan-creation-backend.js";

const RIDE = "01".repeat(32);

function isoDay(dateKey: number): string {
  const text = String(dateKey);
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
}

async function confirmedRide(file: {
  readonly laps?: readonly number[] | null;
  readonly fails?: boolean;
}) {
  const scratch = await mkdtemp(join(tmpdir(), "e2e-ride-file-"));
  const backend = new PlanCreationBackend(join(scratch, "store.db"), false, true, {
    calendar: createMemoryPlanCalendar(),
    calendarConnected: true,
  });
  onTestFinished(async () => {
    await backend.close();
    await rm(scratch, { recursive: true, force: true });
  });
  backend.setCivilDate("1998-01-05");
  await backend.open();
  const seed = await backend.seedActiveTraining();
  if (seed.planId === null) throw new TypeError("Training Plan was not activated");
  await backend.calendarIdle();
  const workout = (await backend.physicalWorkouts(seed.planId)).find(
    (row) => row.dateKey !== null && "content" in JSON.parse(row.structureJson),
  );
  if (workout?.dateKey === undefined || workout.dateKey === null) {
    throw new TypeError("Training Plan has no workout with steps");
  }
  backend.setCivilDate(isoDay(addCivilDays(workout.dateKey, 21)));
  await backend.seedCalendarRide({
    key: RIDE,
    dateKey: workout.dateKey,
    name: "Synthetic road ride",
    movingS: 3_600,
    distanceM: 25_200,
    averageWatts: 180,
    file,
    match: { planId: seed.planId, planWorkoutId: workout.id, decision: "confirmed" },
  });
  const reason = async (open = true) => {
    const [line] = await backend.script.onRequest({
      id: 1,
      method: "plan.calendar",
      params: { action: "ride-plan-detail", activityId: RIDE, open },
    });
    const read = PlanCalendarRpcResultSchema.parse(JSON.parse(line ?? "null"));
    if (read.status !== "ride-plan-detail" || read.detail.kind !== "steps") {
      throw new TypeError("Expected the ride's steps");
    }
    return read.detail.alignedBy.kind === "time" ? read.detail.alignedBy.reason : "laps";
  };
  const settled = () =>
    vi.waitFor(
      async () => {
        const found = await reason(false);
        if (found === "reading") throw new Error("The laps are still being read");
        return found;
      },
      { timeout: 15_000 },
    );
  return { backend, reason, settled };
}

describe("the e2e backend's original ride files", () => {
  it("reads a synthetic file with one lap for a ride by default", async () => {
    const ride = await confirmedRide({});

    expect(await ride.reason()).toBe("reading");
    expect(await ride.settled()).toBe("one-lap");
    expect(ride.backend.rideFiles.requests).toHaveLength(1);
  });

  it("reads the laps a test gives the ride's file", async () => {
    const ride = await confirmedRide({ laps: [1_200, 1_200, 1_200] });

    expect(await ride.settled()).toMatch(/^(laps|laps-dont-match)$/u);
  });

  it("answers no-file for a ride with no original file, and failed for a download that fails", async () => {
    const missing = await confirmedRide({ laps: null });
    const failing = await confirmedRide({ fails: true });

    expect(await missing.settled()).toBe("no-file");
    expect(await failing.settled()).toBe("failed");
    expect(await failing.reason()).toBe("failed");
    expect(failing.backend.rideFiles.requests).toHaveLength(1);
  });
});
