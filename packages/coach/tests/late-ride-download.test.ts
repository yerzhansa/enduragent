import { rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createActivityReviewRepository,
  createPlanWorkoutMatchRepository,
  createRideFileLapRepository,
  createRideIntervalRepository,
} from "@enduragent/kernel/planning";
import { createFakeRideFiles } from "../../../apps/desktop/tests/helpers/ride-file-fake.js";
import { landIcuStreams } from "../../../apps/desktop/tests/helpers/icu-ftp-fake.js";
import { rideFileLaps } from "../src/ride-file-laps.js";
import { rideFileStreams } from "../src/ride-file-streams.js";
import { saveIfRideInApp } from "../src/ride-in-app.js";
import { createRideRows } from "../src/ride-rows.js";
import { ACTIVE_PLAN_ID, activatePlan, plannedWorkoutId } from "./helpers/active-plan.js";
import {
  SYNC_NOW,
  fakeIntervals,
  openSyncingCoach,
  rideWithFile,
  syncHome,
  type SyncingCoach,
} from "./helpers/intervals-sync.js";

const SYNCED = { resolved: true, backfill: "completed", referenceSucceeded: true };
const NOTE = "Synthetic legs felt heavy";
const RIDE = "i82";
const OTHER_RIDE = "i81";
const START_S = Date.parse("1998-07-14T06:00:00Z") / 1_000;
const DAY_S = 86_400;
const RIDE_ROWS = [
  "ride_file_read",
  "ride_file_lap",
  "ride_interval_read",
  "ride_stream_check",
  "activity_review",
  "plan_workout_match",
] as const;

interface Gate {
  readonly opened: Promise<void>;
  open(): void;
}

function gate(): Gate {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open: () => open() };
}

type Download = "the original file" | "the intervals" | "the laps" | "the streams";

const DOWNLOADS: readonly Download[] = [
  "the original file",
  "the intervals",
  "the laps",
  "the streams",
];

describe("a download that ends after its ride left the app", { timeout: 60_000 }, () => {
  const roots: string[] = [];
  const open: SyncingCoach[] = [];
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("the sync called intervals.icu without the store runtime's fetch");
      }),
    );
  });
  afterEach(async () => {
    for (const coach of open.splice(0)) await coach.close();
    vi.unstubAllGlobals();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  async function syncedRide(files = createFakeRideFiles()) {
    const listed = [rideWithFile(OTHER_RIDE, "1998-07-13"), rideWithFile(RIDE, "1998-07-14")];
    const intervals = Object.assign(fakeIntervals(listed), { rideFile: files.port });
    const coach = await openSyncingCoach(syncHome(roots, "late-ride-download-"), intervals);
    open.push(coach);
    expect(await coach.sync()).toEqual(SYNCED);
    const activityId = await rideKey(coach);
    return {
      coach,
      activityId,
      async leaves() {
        intervals.rides = listed.filter((ride) => ride.id !== RIDE);
        expect(await coach.sync()).toEqual(SYNCED);
        expect(await coach.sessionOf(RIDE), "the ride is gone").toBeNull();
      },
      async returns() {
        intervals.rides = listed;
        expect(await coach.sync()).toEqual(SYNCED);
        expect(await rideKey(coach), "the ride is back on its key").toBe(activityId);
      },
    };
  }

  async function rideKey(coach: SyncingCoach, id = RIDE): Promise<string> {
    const key = await coach.sessionOf(id);
    if (key === null) throw new TypeError("the ride has no session");
    return key;
  }

  async function saveNote(coach: SyncingCoach, activityId: string, note: string) {
    await coach.calendar({ action: "save-note", activityId, note });
  }

  async function writeVerdict(coach: SyncingCoach, activityId: string) {
    await coach.calendar({
      action: "write-verdict",
      activityId,
      event: "opens",
      expected: { state: "not-written", replies: 0 },
    });
    await expect
      .poll(() => reviewOf(coach, activityId))
      .toMatchObject({ review: { verdict: { state: "kept" } } });
  }

  function reviewOf(coach: SyncingCoach, activityId: string) {
    return coach.calendar({ action: "read-review", activityId });
  }

  async function rowsOf(coach: SyncingCoach, activityId: string) {
    const held: string[] = [];
    for (const table of RIDE_ROWS) {
      const row = await coach.store.get(
        `SELECT COUNT(*) AS n FROM ${table} WHERE activity_id = ?`,
        [activityId],
      );
      if (Number(row?.n) > 0) held.push(table);
    }
    return held;
  }

  async function landedStreams(coach: SyncingCoach) {
    const row = await coach.store.get(
      "SELECT COUNT(*) AS n FROM source_record WHERE external_id = ?",
      [`streams:${RIDE}`],
    );
    return Number(row?.n);
  }

  function start(coach: SyncingCoach, activityId: string, download: Download, answer: Gate) {
    const files = createFakeRideFiles();
    files.seed(RIDE, { startS: START_S, movingS: 3_600 }, { laps: [1_800, 1_800] });
    files.sendStreams(RIDE, { time: [0, 1, 2], watts: [150, 152, 151] });
    const reached = gate();
    const held = async <T>(work: () => Promise<T>): Promise<T> => {
      reached.open();
      await answer.opened;
      return work();
    };
    const file = {
      read: (id: string) => held(() => files.port.read(id)),
      streams: (id: string, startS: number) => held(() => files.port.streams(id, startS)),
    };
    const now = () => SYNC_NOW;
    const target = { activityId, providerActivityId: RIDE, startS: START_S };
    const run = async (): Promise<unknown> => {
      switch (download) {
        case "the original file":
        case "the intervals":
          return createRideRows({
            store: coach.store,
            file:
              download === "the original file" ? file : { read: async () => ({ kind: "none" }) },
            intervals: {
              intervals: () =>
                download === "the intervals"
                  ? held(async () => ({
                      kind: "intervals",
                      payload: { icu_intervals: [{ type: "WORK", start_time: 0 }] },
                    }))
                  : Promise.reject(new Error("no intervals")),
            },
            archive: { readArtifact: () => Promise.reject(new Error("no synced file")) },
            now,
            fetchWaitMs: 60_000,
          }).read(activityId, { fetch: true });
        case "the laps": {
          const laps = rideFileLaps({ store: coach.store, file, now });
          const { download: ride } = await laps.read(target, true);
          laps.start(ride);
          return laps.settled(activityId);
        }
        case "the streams":
          return rideFileStreams({ store: coach.store, file, now }).check(target);
      }
    };
    const done = run();
    return { reached: reached.opened, done };
  }

  async function lateDownload(download: Download) {
    const ride = await syncedRide();
    await saveNote(ride.coach, ride.activityId, NOTE);
    await writeVerdict(ride.coach, ride.activityId);
    const answer = gate();
    const running = start(ride.coach, ride.activityId, download, answer);
    await running.reached;
    await ride.leaves();
    answer.open();
    await running.done;
    return ride;
  }

  it.each(DOWNLOADS)("saves nothing of %s for the ride that is gone", async (download) => {
    const { coach, activityId } = await lateDownload(download);

    expect(await rowsOf(coach, activityId), "rows of the ride that is gone").toEqual([]);
    expect(await landedStreams(coach), "file data of the ride that is gone").toBe(0);
  });

  it.each(DOWNLOADS)(
    "shows the verdict and the note again when the ride comes back after a late download of %s",
    async (download) => {
      const { coach, activityId, returns } = await lateDownload(download);

      await returns();

      expect(await reviewOf(coach, activityId)).toMatchObject({
        review: { verdict: { state: "kept" }, note: { text: NOTE } },
      });
    },
  );

  it.each(DOWNLOADS)("saves %s when the ride is still in the app", async (download) => {
    const { coach, activityId } = await syncedRide();
    const answer = gate();
    const running = start(coach, activityId, download, answer);
    await running.reached;
    answer.open();
    await running.done;

    const read = createRideFileLapRepository(coach.store).read(activityId);
    switch (download) {
      case "the original file":
      case "the laps":
        expect(await read).toMatchObject({ kind: "file", laps: [{}, {}] });
        break;
      case "the intervals":
        expect(await createRideIntervalRepository(coach.store).read(activityId)).toMatchObject({
          intervals: [{ type: "WORK" }],
        });
        break;
      case "the streams":
        expect(await landedStreams(coach)).toBe(1);
        expect(await rowsOf(coach, activityId)).toEqual(["ride_stream_check"]);
    }
  });

  it("saves nothing for a ride in the app under the intervals.icu id of another ride", async () => {
    const { coach, activityId } = await syncedRide();
    const save = vi.fn(async () => undefined);
    const saved = (providerActivityId: string) =>
      saveIfRideInApp(coach.store, { activityId, providerActivityId }, save);

    expect(await saved(OTHER_RIDE)).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(await saved(RIDE)).toBe(true);
    expect(save).toHaveBeenCalledOnce();
  });

  it("starts no wait for file data for a ride that is already gone", async () => {
    const { coach, activityId, leaves } = await syncedRide();
    await leaves();

    const answer = gate();
    answer.open();
    await start(coach, activityId, "the streams", answer).done;

    expect(await rowsOf(coach, activityId)).toEqual([]);
    expect(await landedStreams(coach)).toBe(0);
  });

  it("shows a note that an older version left aside once the fixed version syncs", async () => {
    const ride = await syncedRide();
    await saveNote(ride.coach, ride.activityId, NOTE);
    await writeVerdict(ride.coach, ride.activityId);
    await ride.leaves();
    await createRideIntervalRepository(ride.coach.store).save(ride.activityId, {
      readAtMs: SYNC_NOW,
      intervals: [],
    });
    await ride.returns();
    await ride.returns();

    expect(await reviewOf(ride.coach, ride.activityId)).toMatchObject({
      review: { verdict: { state: "kept" }, note: { text: NOTE } },
    });
  });

  it("shows a note that is hidden although its ride is in the app once an unchanged sync runs", async () => {
    const { coach, activityId, leaves, returns } = await syncedRide();
    await saveNote(coach, activityId, NOTE);
    await writeVerdict(coach, activityId);
    await leaves();
    const aside = await coach.store.get(
      "SELECT parking_key, origin_key, candidate_ids_json FROM parked_ride_review",
    );
    if (aside === undefined) throw new TypeError("the note is not kept aside");
    await returns();
    await coach.store.run("UPDATE activity_review SET activity_id = ? WHERE activity_id = ?", [
      String(aside.parking_key),
      activityId,
    ]);
    await coach.store.run(
      "INSERT INTO parked_ride_review (parking_key, origin_key, candidate_ids_json) VALUES (?, ?, ?)",
      [String(aside.parking_key), String(aside.origin_key), String(aside.candidate_ids_json)],
    );
    await createRideIntervalRepository(coach.store).save(activityId, {
      readAtMs: SYNC_NOW,
      intervals: [],
    });
    expect(await reviewOf(coach, activityId), "the note is hidden").toMatchObject({
      review: { verdict: { state: "not-written" }, note: null },
    });

    await returns();

    expect(await reviewOf(coach, activityId)).toMatchObject({
      review: { verdict: { state: "kept" }, note: { text: NOTE } },
    });
  });

  it("keeps the newer note of a ride that came back, and never puts the older one over it", async () => {
    const ride = await syncedRide();
    await saveNote(ride.coach, ride.activityId, "Synthetic older note");
    await ride.leaves();
    await createActivityReviewRepository(ride.coach.store).save(
      {
        activityId: ride.activityId,
        verdict: { state: "not-written" },
        replies: 0,
        earlier: null,
        note: { text: "Synthetic newer note", savedAtMs: SYNC_NOW },
      },
      SYNC_NOW,
    );
    await ride.returns();

    expect(await reviewOf(ride.coach, ride.activityId)).toMatchObject({
      review: { note: { text: "Synthetic newer note" } },
    });
    const kept = await ride.coach.store.all(
      "SELECT r.note FROM activity_review r JOIN parked_ride_review p ON p.parking_key = r.activity_id",
    );
    expect(kept, "the older note is still in the store").toEqual([
      { note: "Synthetic older note" },
    ]);
  });

  it("writes no verdict for a ride that left while the coach waited for its laps", async () => {
    const files = createFakeRideFiles();
    files.seed(RIDE, { startS: START_S, movingS: 3_600 }, { laps: [1_800, 1_800], held: true });
    files.seed(
      OTHER_RIDE,
      { startS: START_S - DAY_S, movingS: 3_600 },
      { laps: [1_800, 1_800], held: true },
    );
    const ride = await syncedRide(files);
    const { coach, activityId } = ride;
    const otherId = await rideKey(coach, OTHER_RIDE);
    for (const id of [RIDE, OTHER_RIDE]) {
      await landIcuStreams(coach.store, id, { time: [0, 1, 2], watts: [150, 152, 151] });
    }
    await confirmPlannedWorkouts(coach, [otherId, activityId]);
    await saveNote(coach, activityId, NOTE);
    await coach.calendar({
      action: "write-verdict",
      activityId,
      event: "opens",
      expected: { state: "not-written", replies: 0 },
    });
    expect(await reviewOf(coach, activityId), "the verdict waits for the laps").toMatchObject({
      review: { verdict: { state: "writing" } },
    });
    expect(files.requests, "the laps are on their way").toEqual([RIDE]);

    await ride.leaves();
    files.release(RIDE);
    await writeVerdictOnceLapsArrive(coach, files, otherId);
    expect(await rowsOf(coach, activityId), "rows of the ride that is gone").toEqual([]);

    await ride.returns();
    expect(await reviewOf(coach, activityId)).toMatchObject({ review: { note: { text: NOTE } } });
  });

  async function writeVerdictOnceLapsArrive(
    coach: SyncingCoach,
    files: ReturnType<typeof createFakeRideFiles>,
    otherId: string,
  ) {
    await coach.calendar({
      action: "write-verdict",
      activityId: otherId,
      event: "opens",
      expected: { state: "not-written", replies: 0 },
    });
    expect(await reviewOf(coach, otherId), "this verdict waits for its laps too").toMatchObject({
      review: { verdict: { state: "writing" } },
    });
    files.release(OTHER_RIDE);
    await expect
      .poll(() => reviewOf(coach, otherId), { timeout: 30_000 })
      .toMatchObject({ review: { verdict: { state: "kept" } } });
  }

  async function confirmPlannedWorkouts(coach: SyncingCoach, activityIds: readonly string[]) {
    const step = (part: string, seconds: number, percent: number) => ({
      kind: "step",
      step: { part, seconds, target: { kind: "steady", percent } },
    });
    const content = {
      version: 1,
      zone: "sweet-spot",
      load: 50,
      why: "sustained-power",
      blocks: [step("warm-up", 1_800, 60), step("cool-down", 1_800, 45)],
    };
    const firstDay = 19980713;
    await activatePlan(
      coach.store,
      firstDay,
      activityIds.map((_id, index) => ({ dateKey: firstDay + index, content })),
    );
    for (const [index, activityId] of activityIds.entries()) {
      await createPlanWorkoutMatchRepository(coach.store).observe({
        id: `${"0".repeat(24)}M${String(index)}`,
        planId: ACTIVE_PLAN_ID,
        planWorkoutId: plannedWorkoutId(index),
        activityId,
        providerActivityId: null,
        providerEventId: null,
        source: "heuristic",
        decision: "confirmed",
        activityDateKey: firstDay + index,
        activitySport: "cycling",
        activityDurationS: 3_600,
        observedAtMs: 1,
        decidedAtMs: 1,
        deviceId: "late-ride-download-test",
        hlcPhysicalMs: 1,
        hlcCounter: 0,
      });
    }
  }
});
