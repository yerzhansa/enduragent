import { rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { typedInActivity } from "../../sync-intervals-icu/tests/fixtures/typed-in-activity.js";
import { readBackfillState } from "../src/backfill-state.js";
import { readRideData } from "../src/plan-calendar-ride-data.js";
import {
  fakeIntervals,
  openSyncingCoach,
  rideWithFile,
  syncHome,
  type FakeIntervals,
} from "./helpers/intervals-sync.js";

const DIRECT_REQUEST = "the sync called intervals.icu without the store runtime's fetch";

describe("a ride typed in by hand in the sync window", () => {
  const roots: string[] = [];
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error(DIRECT_REQUEST);
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  async function syncingCoach(intervals: FakeIntervals) {
    const coach = await openSyncingCoach(syncHome(roots, "typed-in-sync-"), intervals);
    return {
      ...coach,
      async sessionOf(externalId: string): Promise<string> {
        const session = await coach.sessionOf(externalId);
        if (session === null) throw new TypeError(`no session for ${externalId}`);
        return session;
      },
    };
  }

  it("never puts the typed-in ride in a bulk FIT request; the sync completes and Activity review lists it as summary only", async () => {
    const typedIn = typedInActivity("i83", "1998-07-15");
    const intervals = fakeIntervals([
      rideWithFile("i81", "1998-07-13"),
      rideWithFile("i82", "1998-07-14"),
      typedIn,
      rideWithFile("i84", "1998-07-16"),
      rideWithFile("i85", "1998-07-17"),
    ]);
    const coach = await syncingCoach(intervals);
    try {
      expect(await coach.sync(), "what the sync answered").toEqual({
        resolved: true,
        backfill: "completed",
        referenceSucceeded: true,
      });
      expect(intervals.bulkRequests.flat().sort()).toEqual(["i81", "i82", "i84", "i85"]);
      expect(await readBackfillState(coach.store)).toEqual({ kind: "complete" });
      expect(await coach.fitFiles()).toBe(4);

      const session = await coach.sessionOf("i83");
      const rides = await coach.calendar({
        action: "rides",
        startDateKey: 19980713,
        endDateKey: 19980718,
      });
      expect(rides.status).toBe("rides");
      if (rides.status !== "rides") return;
      expect(rides.rides.find((ride) => ride.activityId === session)).toMatchObject({
        fromIntervals: true,
        intervalsActivityId: "i83",
        durationS: 1_800,
        distanceM: 9_000,
      });
      expect((await readRideData(coach.store, session, "i83")).file).toBe("typed-in");
      expect(await coach.calendar({ action: "read-review", activityId: session })).toMatchObject({
        status: "review",
        review: { blocked: "none" },
      });
      await coach.calendar({
        action: "write-verdict",
        activityId: session,
        event: "opens",
        expected: { state: "not-written", replies: 0 },
      });
      await expect
        .poll(async () => coach.calendar({ action: "read-review", activityId: session }))
        .toMatchObject({ review: { verdict: { state: "kept", from: "summary" } } });
    } finally {
      await coach.close();
    }
  });

  it("keeps the other rides when intervals.icu leaves one out of the ZIP, and does not ask for it again", async () => {
    const intervals = fakeIntervals(
      ["i81", "i82", "i83", "i84", "i85"].map((id, index) =>
        rideWithFile(id, `1998-07-1${index + 3}`),
      ),
      ["i83"],
    );
    const coach = await syncingCoach(intervals);
    try {
      expect(await coach.sync(), "what the first sync answered").toEqual({
        resolved: true,
        backfill: "completed",
        referenceSucceeded: true,
      });
      expect(await readBackfillState(coach.store)).toEqual({ kind: "complete" });
      expect(await coach.fitFiles()).toBe(4);
      const leftOut = await coach.sessionOf("i83");
      expect((await readRideData(coach.store, leftOut, "i83")).file).toBe("waiting");
      const asked = intervals.bulkRequests.length;

      expect(await coach.sync(), "what the next sync answered").toEqual({
        resolved: true,
        backfill: "completed",
        referenceSucceeded: true,
      });
      expect(intervals.bulkRequests, "the next sync asked for FIT files again").toHaveLength(asked);
    } finally {
      await coach.close();
    }
  });
});
