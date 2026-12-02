import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPlanRepository,
  createPlanWorkoutMatchRepository,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import { importFilesWithReport } from "@enduragent/kernel-node/ingest";
import { typedInActivity } from "../../sync-intervals-icu/tests/fixtures/typed-in-activity.js";
import { fitFile } from "./helpers/fit-file.js";
import {
  SYNC_NOW,
  fakeIntervals,
  openSyncingCoach,
  rideWithFile,
  syncHome,
  type ActivitiesAnswer,
  type FakeIntervals,
  type SyncingCoach,
} from "./helpers/intervals-sync.js";

const DIRECT_REQUEST = "the sync called intervals.icu without the store runtime's fetch";
const SYNCED = { resolved: true, backfill: "completed", referenceSucceeded: true };
const DAY_MS = 86_400_000;
const PLAN_ID = `${"0".repeat(25)}1`;

function plannedWorkout(id: string, dateKey: number): PlanWorkoutRecord {
  return {
    id,
    planId: PLAN_ID,
    dateKey,
    sport: "cycling",
    name: "Synthetic endurance",
    durationS: 3_600,
    structureJson: "{}",
    origin: "coach",
    deviceId: "deleted-upstream-test",
    hlcPhysicalMs: 1,
    hlcCounter: 0,
  };
}

async function confirmRides(coach: SyncingCoach, rides: ReadonlyArray<readonly [string, number]>) {
  const workouts = rides.map(([, dateKey], index) =>
    plannedWorkout(`${"0".repeat(25)}${index + 2}`, dateKey),
  );
  await createPlanRepository(coach.store).replace(
    {
      id: PLAN_ID,
      originId: null,
      name: "Synthetic base block",
      primaryGoal: "Finish",
      startDateKey: 19980713,
      targetDateKey: null,
      status: "active",
      kind: "short_race_preparation",
      totalWeeks: 4,
      weekStartDay: 1,
      structureJson: "{}",
      createdAtMs: 1,
      updatedAtMs: 1,
      deviceId: "deleted-upstream-test",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    },
    workouts,
  );
  const matches = createPlanWorkoutMatchRepository(coach.store);
  for (const [index, [activityId, dateKey]] of rides.entries()) {
    await matches.observe({
      id: `${"0".repeat(24)}${index + 10}`,
      planId: PLAN_ID,
      planWorkoutId: workouts[index]?.id ?? "",
      activityId,
      providerActivityId: null,
      providerEventId: null,
      source: "heuristic",
      decision: "confirmed",
      activityDateKey: dateKey,
      activitySport: "cycling",
      activityDurationS: 3_600,
      observedAtMs: 10,
      decidedAtMs: 11,
      deviceId: "deleted-upstream-test",
      hlcPhysicalMs: 10,
      hlcCounter: 0,
    });
  }
}

describe("a ride deleted on intervals.icu", () => {
  const roots: string[] = [];
  const open: SyncingCoach[] = [];
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error(DIRECT_REQUEST);
      }),
    );
  });
  afterEach(async () => {
    for (const coach of open.splice(0)) await coach.close();
    vi.unstubAllGlobals();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  async function coachFor(intervals: FakeIntervals, clock = { now: SYNC_NOW }) {
    const home = syncHome(roots, "deleted-upstream-");
    const coach = await openSyncingCoach(home, intervals, clock);
    open.push(coach);
    return { home, coach, clock };
  }

  async function shownIds(coach: SyncingCoach, start = "1998-07-01", end = "1998-07-18") {
    return (await coach.rides(start, end)).map((ride) => ride.intervalsActivityId).sort();
  }

  async function reviewRows(coach: SyncingCoach, activityId: string): Promise<number> {
    const row = await coach.store.get(
      `SELECT (SELECT COUNT(*) FROM activity_review WHERE activity_id=?)
        + (SELECT COUNT(*) FROM ride_stream_check WHERE activity_id=?)
        + (SELECT COUNT(*) FROM ride_file_read WHERE activity_id=?) AS n`,
      [activityId, activityId, activityId],
    );
    return Number(row?.n);
  }

  it("leaves Calendar, Activity review and the coach after the next full sync, with its verdict and note", async () => {
    const intervals = fakeIntervals([
      rideWithFile("i81", "1998-07-13"),
      rideWithFile("i82", "1998-07-14", "Synthetic hill repeats"),
      typedInActivity("i83", "1998-07-15"),
    ]);
    const { coach } = await coachFor(intervals);
    expect(await coach.sync(), "what the first sync answered").toEqual(SYNCED);
    const deleted = await coach.sessionOf("i82");
    if (deleted === null) throw new TypeError("i82 has no session after the first sync");
    await coach.calendar({
      action: "save-note",
      activityId: deleted,
      note: "Synthetic legs felt heavy",
    });
    await coach.calendar({
      action: "write-verdict",
      activityId: deleted,
      event: "opens",
      expected: { state: "not-written", replies: 0 },
    });
    await expect
      .poll(async () => coach.calendar({ action: "read-review", activityId: deleted }))
      .toMatchObject({
        review: { verdict: { state: "kept" }, note: { text: "Synthetic legs felt heavy" } },
      });
    expect(await coach.fitFiles()).toBe(2);
    const kept = await coach.sessionOf("i81");
    if (kept === null) throw new TypeError("i81 has no session after the first sync");
    await confirmRides(coach, [
      [kept, 19980713],
      [deleted, 19980714],
    ]);

    intervals.rides = intervals.rides.filter((ride) => ride.id !== "i82");
    expect(await coach.sync(), "what the sync after the delete answered").toEqual(SYNCED);

    expect(await shownIds(coach), "the rides Calendar and Activity review list").toEqual([
      "i81",
      "i83",
    ]);
    expect(await coach.sessionOf("i82"), "the deleted ride still has a session").toBeNull();
    expect(await reviewRows(coach, deleted), "the deleted ride's verdict and note rows").toBe(0);
    expect(
      (await coach.store.all("SELECT activity_id FROM plan_workout_match")).map(
        (row) => row.activity_id,
      ),
      "the planned workouts matched to a ride",
    ).toEqual([kept]);
    const coachSees = await coach.coachRides();
    expect(coachSees.history.map((ride) => ride.id)).not.toContain(deleted);
    expect(coachSees.history).toHaveLength(2);
    expect(coachSees.recent.map((ride) => ride.id)).not.toContain(deleted);
    expect(coachSees.recent).toHaveLength(2);
  });

  it("keeps a ride's verdict, note and plan match when the upload its key comes from is deleted, and after it returns", async () => {
    const first = rideWithFile("i82", "1998-07-14", "Synthetic tempo ride");
    const duplicate = {
      ...rideWithFile("i85", "1998-07-14", "Synthetic tempo ride"),
      source: "OAUTH_CLIENT",
    };
    const intervals = fakeIntervals([first, duplicate]);
    const { coach } = await coachFor(intervals);
    const matched = async () =>
      (await coach.store.all("SELECT activity_id FROM plan_workout_match")).map(
        (row) => row.activity_id,
      );
    expect(await coach.sync()).toEqual(SYNCED);
    const merged = await coach.sessionOf("i82");
    if (merged === null) throw new TypeError("the ride has no session");
    expect(await coach.sessionOf("i85"), "the two uploads as one ride").toBe(merged);
    const keyedBy = await coach.store.get(
      `SELECT sr.external_id FROM source_record sr
JOIN ingest_candidate_index c ON c.artifact_kind = 'source_record' AND c.artifact_id = sr.id
JOIN workout w ON w.dedup_cluster_id = c.member_id`,
    );
    expect(keyedBy?.external_id, "the upload the ride's key comes from").toBe("i82");
    await coach.calendar({ action: "save-note", activityId: merged, note: "Synthetic tempo note" });
    await coach.calendar({
      action: "write-verdict",
      activityId: merged,
      event: "opens",
      expected: { state: "not-written", replies: 0 },
    });
    await expect
      .poll(async () => coach.calendar({ action: "read-review", activityId: merged }))
      .toMatchObject({ review: { verdict: { state: "kept" } } });
    await confirmRides(coach, [[merged, 19980714]]);

    intervals.rides = [duplicate];
    expect(await coach.sync()).toEqual(SYNCED);
    const kept = await coach.sessionOf("i85");
    if (kept === null) throw new TypeError("the kept upload has no session");
    expect(kept, "the ride's key once its duplicate left").not.toBe(merged);
    expect(await coach.calendar({ action: "read-review", activityId: kept })).toMatchObject({
      review: { verdict: { state: "kept" }, note: { text: "Synthetic tempo note" } },
    });
    expect(await matched(), "the planned workout matched to the ride").toEqual([kept]);

    intervals.rides = [first, duplicate];
    expect(await coach.sync()).toEqual(SYNCED);
    expect(await coach.sessionOf("i85"), "the ride's key with its first upload back").toBe(merged);
    expect(await coach.calendar({ action: "read-review", activityId: merged })).toMatchObject({
      review: { verdict: { state: "kept" }, note: { text: "Synthetic tempo note" } },
    });
    expect(await matched()).toEqual([merged]);
  });

  it.each<readonly [string, (intervals: FakeIntervals) => void]>([
    ["the activities request fails", (intervals) => (intervals.activities = "fails")],
    [
      "intervals.icu lists a row without an id",
      (intervals) => (intervals.activities = "row-without-id" satisfies ActivitiesAnswer),
    ],
    ["the rest of the capture fails", (intervals) => (intervals.wellnessFails = true)],
  ])("stays while %s, and leaves on the next full sync", async (_case, breakFetch) => {
    const intervals = fakeIntervals([
      rideWithFile("i81", "1998-07-13"),
      rideWithFile("i82", "1998-07-14"),
    ]);
    const { coach } = await coachFor(intervals);
    expect(await coach.sync()).toEqual(SYNCED);
    const kept = await coach.sessionOf("i82");

    intervals.rides = intervals.rides.filter((ride) => ride.id !== "i82");
    breakFetch(intervals);
    await coach.sync();
    expect(await shownIds(coach), "the rides after a partial or failed fetch").toEqual([
      "i81",
      "i82",
    ]);
    expect(await coach.sessionOf("i82")).toBe(kept);
    expect((await coach.coachRides()).history).toHaveLength(2);

    intervals.activities = "listed";
    intervals.wellnessFails = false;
    expect(await coach.sync()).toEqual(SYNCED);
    expect(await shownIds(coach), "the rides after the next full sync").toEqual(["i81"]);
  });

  it("is left alone when it is older than the fetched window", async () => {
    const intervals = fakeIntervals([
      rideWithFile("i60", "1998-03-01"),
      rideWithFile("i81", "1998-07-13"),
      rideWithFile("i82", "1998-07-14"),
    ]);
    const { coach, clock } = await coachFor(intervals);
    expect(await coach.sync()).toEqual(SYNCED);
    const oldFileRide = await coach.rides("1998-03-01", "1998-03-01");
    expect(oldFileRide, "the old ride before the delete").toHaveLength(1);

    clock.now = SYNC_NOW + 100 * DAY_MS;
    intervals.rides = [];
    expect(await coach.sync()).toEqual(SYNCED);

    expect(await coach.rides("1998-03-01", "1998-03-01"), "the old file ride").toEqual(oldFileRide);
    expect(await shownIds(coach), "the rides now older than the window").toEqual(["i81", "i82"]);
  });

  it("leaves the athlete's own file of the same ride in the app", async () => {
    const intervals = fakeIntervals([
      rideWithFile("i81", "1998-07-13"),
      rideWithFile("i82", "1998-07-14"),
    ]);
    const { home, coach } = await coachFor(intervals);
    expect(await coach.sync()).toEqual(SYNCED);
    const ownFile = join(home.root, "own-ride.fit");
    const start = Date.parse("1998-07-14T06:00:00Z") / 1_000;
    writeFileSync(
      ownFile,
      fitFile({ laps: [{ startS: start, elapsedS: 3_700 }], recordOffsetsS: [0, 30, 90, 150] }),
    );
    await importFilesWithReport({
      inputPaths: [ownFile],
      archiveDir: home.archiveDir,
      store: coach.store,
    });
    expect(await coach.rides("1998-07-14", "1998-07-14")).toHaveLength(1);

    intervals.rides = intervals.rides.filter((ride) => ride.id !== "i82");
    expect(await coach.sync()).toEqual(SYNCED);

    const left = await coach.rides("1998-07-14", "1998-07-14");
    expect(
      left.map((ride) => ({ fromIntervals: ride.fromIntervals, id: ride.intervalsActivityId })),
      "the ride from the athlete's own file",
    ).toEqual([{ fromIntervals: false, id: null }]);
    expect(await coach.sessionOf("i82")).toBeNull();
  });

  it("stays gone when the athlete imports the same file intervals.icu had for it", async () => {
    const intervals = fakeIntervals([
      rideWithFile("i81", "1998-07-13"),
      rideWithFile("i82", "1998-07-14"),
    ]);
    const { home, coach } = await coachFor(intervals);
    expect(await coach.sync()).toEqual(SYNCED);
    intervals.rides = intervals.rides.filter((ride) => ride.id !== "i82");
    expect(await coach.sync()).toEqual(SYNCED);
    expect(await shownIds(coach)).toEqual(["i81"]);

    const sameFile = join(home.root, "same-bytes.fit");
    const start = Date.parse("1998-07-14T06:00:00Z") / 1_000;
    writeFileSync(
      sameFile,
      fitFile({ laps: [{ startS: start, elapsedS: 3_700 }], recordOffsetsS: [0, 60, 120] }),
    );
    const files = await coach.fitFiles();
    await importFilesWithReport({
      inputPaths: [sameFile],
      archiveDir: home.archiveDir,
      store: coach.store,
    });
    expect(await coach.fitFiles(), "the file is the one intervals.icu had").toBe(files);
    expect(
      await coach.rides("1998-07-14", "1998-07-14"),
      "the deleted ride after its own bytes were imported",
    ).toEqual([]);
    expect(await coach.sync()).toEqual(SYNCED);
    expect(await coach.rides("1998-07-14", "1998-07-14")).toEqual([]);
  });

  it("typed in again shows once, with its name", async () => {
    const intervals = fakeIntervals([
      rideWithFile("i81", "1998-07-13"),
      typedInActivity("i83", "1998-07-15"),
    ]);
    const { coach } = await coachFor(intervals);
    expect(await coach.sync()).toEqual(SYNCED);

    intervals.rides = [rideWithFile("i81", "1998-07-13"), typedInActivity("i90", "1998-07-15")];
    expect(await coach.sync()).toEqual(SYNCED);

    const rides = await coach.rides("1998-07-15", "1998-07-15");
    expect(
      rides.map((ride) => ({ id: ride.intervalsActivityId, name: ride.name })),
      "the re-created ride on Calendar",
    ).toEqual([{ id: "i90", name: "Synthetic commute (typed in)" }]);
    expect(await coach.sessionOf("i83")).toBeNull();
  });

  it("stays gone after a restart, a renamed ride and a new ride, and comes back when listed again", async () => {
    const intervals = fakeIntervals([
      rideWithFile("i81", "1998-07-13"),
      rideWithFile("i82", "1998-07-14"),
    ]);
    const { home, coach } = await coachFor(intervals);
    expect(await coach.sync()).toEqual(SYNCED);
    const deleted = intervals.rides.find((ride) => ride.id === "i82");
    intervals.rides = intervals.rides.filter((ride) => ride !== deleted);
    expect(await coach.sync()).toEqual(SYNCED);
    expect(await shownIds(coach)).toEqual(["i81"]);
    expect(await coach.sync(), "a second sync with nothing new").toEqual(SYNCED);
    expect(await shownIds(coach)).toEqual(["i81"]);
    await open.splice(0).at(0)?.close();

    const restarted = await openSyncingCoach(home, intervals);
    open.push(restarted);
    expect(await shownIds(restarted), "the rides after a restart").toEqual(["i81"]);
    intervals.rides = [
      rideWithFile("i81", "1998-07-13", "Synthetic renamed ride"),
      rideWithFile("i84", "1998-07-16"),
    ];
    expect(await restarted.sync()).toEqual(SYNCED);
    const rides = await restarted.rides("1998-07-01", "1998-07-18");
    expect(rides.map((ride) => [ride.intervalsActivityId, ride.name]).sort()).toEqual([
      ["i81", "Synthetic renamed ride"],
      ["i84", "Synthetic endurance ride"],
    ]);

    if (deleted === undefined) throw new TypeError("i82 was not upstream");
    intervals.rides = [...intervals.rides, deleted];
    expect(await restarted.sync()).toEqual(SYNCED);
    expect(await shownIds(restarted), "the rides once i82 is listed again").toEqual([
      "i81",
      "i82",
      "i84",
    ]);
  });
});
