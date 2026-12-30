import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanCalendarRpcParams } from "@enduragent/coach-contract";
import type { ReferenceRuntime } from "@enduragent/core";
import {
  createPlanWorkoutMatchRepository,
  type PlanWorkoutMatchRecord,
} from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { importFilesWithReport } from "@enduragent/kernel-node/ingest";
import { createStoreRuntime } from "../src/store-runtime.js";
import { ACTIVE_PLAN_ID, activatePlan, plannedWorkoutId } from "./helpers/active-plan.js";
import { fitFile } from "./helpers/fit-file.js";
import {
  fakeIntervals,
  openSyncingCoach,
  rideWithFile,
  SYNC_NOW,
  syncHome,
  type FakeIntervals,
  type Row,
  type SyncClock,
  type SyncingCoach,
} from "./helpers/intervals-sync.js";
import { storeRideDaysLikeDesktop0170 } from "./helpers/old-ride-days.js";

const HOUR_S = 3_600;
const DAY_S = 86_400;
const RIDE_S = 3_700;
const CALIFORNIA_S = -7 * HOUR_S;
const TOKYO_S = 9 * HOUR_S;
const SYNCED = { resolved: true, backfill: "completed", referenceSucceeded: true };
const TUESDAY = 19980714;
const WEDNESDAY = 19980715;
const THURSDAY = 19980716;

interface Ride {
  readonly id: string;
  readonly localStart: string;
  readonly offsetS: number;
  readonly file: "without local time" | "with local time" | "none";
  readonly listed: readonly string[];
}

function ride(id: string, localStart: string, offsetS: number, more: Partial<Ride> = {}): Ride {
  return { id, localStart, offsetS, file: "without local time", listed: [localStart], ...more };
}

const EVENING = ride("i100", "1998-07-14T18:30:00", CALIFORNIA_S);
const EARLY_IN_TOKYO = ride("i101", "1998-07-10T06:30:00", TOKYO_S);
const SUNDAY_EVENING = ride("i102", "1998-07-12T18:30:00", CALIFORNIA_S);

function startOf({ localStart, offsetS }: Ride): number {
  return Date.parse(`${localStart}Z`) / 1_000 - offsetS;
}

function isoOf(epochS: number): string {
  return new Date(epochS * 1_000).toISOString().slice(0, 19);
}

function dayOf(iso: string): number {
  return Number(iso.slice(0, 10).replaceAll("-", ""));
}

function utcDayOf(ridden: Ride): number {
  return dayOf(isoOf(startOf(ridden)));
}

function listings(ridden: Ride): Row[] {
  return ridden.listed.map((shown, index) => ({
    ...rideWithFile(index === 0 ? ridden.id : `${ridden.id}-${String(index)}`, shown.slice(0, 10)),
    start_date: `${isoOf(startOf(ridden))}Z`,
    start_date_local: shown,
    file_type: index === 0 && ridden.file !== "none" ? "fit" : null,
  }));
}

function fileOf(ridden: Ride): Uint8Array<ArrayBuffer> {
  return fitFile({
    laps: [{ startS: startOf(ridden), elapsedS: RIDE_S }],
    recordOffsetsS: [0, 60, 120],
    localOffsetS: ridden.file === "with local time" ? ridden.offsetS : null,
  });
}

async function everyTable(store: SqlStore): Promise<ReadonlyMap<string, readonly Row[]>> {
  const names = await store.all(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const tables = new Map<string, readonly Row[]>();
  for (const { name } of names) {
    const rows = await store.all(`SELECT * FROM "${String(name)}"`);
    tables.set(
      String(name),
      rows.sort((left, right) =>
        String(Object.values(left)[0]).localeCompare(String(Object.values(right)[0])),
      ),
    );
  }
  return tables;
}

describe("a ride that desktop 0.17.0 stored on the day in UTC", () => {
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
  const cleanUp = async () => {
    for (const coach of open.splice(0)) await coach.close();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  };
  afterEach(async () => {
    await cleanUp();
    vi.unstubAllGlobals();
  });

  async function importOwn(
    home: AthleteHome,
    store: SyncingCoach["store"],
    rides: readonly Ride[],
  ) {
    if (rides.length === 0) return;
    const directory = join(home.root, "own-files");
    mkdirSync(directory);
    const inputPaths = rides.map((own) => {
      const path = join(directory, `${own.id}.fit`);
      writeFileSync(path, fileOf(own));
      return path;
    });
    await importFilesWithReport({ inputPaths, archiveDir: home.archiveDir, store });
  }

  async function openCoach(intervals: FakeIntervals) {
    const home = syncHome(roots, "stored-ride-day-");
    const clock: SyncClock = { now: SYNC_NOW };
    const coach = await openSyncingCoach(home, intervals, clock);
    open.push(coach);
    const call = async (request: PlanCalendarRpcParams) => coach.calendar(request);
    const shown = async () => coach.rides("1998-06-01", "1998-07-18");
    return {
      home,
      intervals,
      coach,
      store: coach.store,
      shown,
      async sync() {
        clock.now += 3_600_000;
        return coach.sync();
      },
      async syncSignedOut() {
        const runtime = createStoreRuntime({
          env: {},
          config: {
            dataSource: "store",
            llm: { provider: "openai-codex", model: "gpt-5.4", apiKey: "" },
            intervals: { apiKey: "", athleteId: "" },
            session: {
              historyTokenBudgetRatio: 0.3,
              idleMinutes: 0,
              dailyResetHour: 4,
              resetArchiveRetentionDays: 0,
              timezone: "UTC",
            },
            contextWindowTokens: 1_000,
            dataDir: "unused",
          },
          home,
          writerContext: { home, store: coach.store, listener: {} as never },
          reference: { scheduler: { stop: vi.fn() } } as unknown as ReferenceRuntime,
        });
        const { published } = await runtime.runWindow();
        await runtime.close();
        expect(published, "a sync without a sign-in downloads nothing").toBe(false);
      },
      async days() {
        return Object.fromEntries(
          (await shown()).map((read) => [read.intervalsActivityId ?? "only a file", read.dateKey]),
        );
      },
      async theRide() {
        const rides = await shown();
        const [only] = rides;
        if (only === undefined || rides.length > 1) throw new TypeError("expected one ride");
        return only;
      },
      async outcomes() {
        const read = await call({
          action: "read",
          startDateKey: 19980706,
          endDateKey: 19980719,
        });
        if (read.status !== "calendar") throw new TypeError(`the Calendar said ${read.status}`);
        return Object.fromEntries(
          (read.plan?.workouts ?? []).map(({ dateKey, outcome }) => [
            dateKey,
            outcome.kind === "moved" ? `moved to ${String(outcome.toDateKey)}` : outcome.kind,
          ]),
        );
      },
      async decide(
        kind: "confirm" | "rematch" | "extra",
        suggested: number,
        workout: number = suggested,
        shownRide?: string,
      ) {
        const [only] = await coach.store.all("SELECT session_key FROM session");
        return call({
          action: "decide-ride",
          planId: ACTIVE_PLAN_ID,
          activityId: shownRide ?? String(only?.session_key),
          expected: { kind: "suggested", planWorkoutId: plannedWorkoutId(suggested) },
          decision:
            kind === "extra" ? { kind } : { kind, planWorkoutId: plannedWorkoutId(workout) },
        });
      },
      async matches() {
        return createPlanWorkoutMatchRepository(coach.store).readForPlan(ACTIVE_PLAN_ID);
      },
      async storedDay(id: string) {
        const row = await coach.store.get(
          `SELECT s.local_date_key FROM source_record r
JOIN session s ON s.session_key = r.session_key WHERE r.external_id = ?`,
          [id],
        );
        return row?.local_date_key;
      },
    };
  }

  type OldStore = Awaited<ReturnType<typeof openCoach>>;

  async function oldStore(
    rides: readonly Ride[],
    planned: readonly number[] = [],
    planStart = 19980706,
  ): Promise<OldStore> {
    const intervals = fakeIntervals(rides.flatMap(listings));
    for (const ridden of rides) intervals.fitFiles.set(ridden.id, fileOf(ridden));
    const old = await openCoach(intervals);
    expect(await old.sync(), "the sync that stored the rides").toEqual(SYNCED);
    await importOwn(
      old.home,
      old.store,
      rides.filter((ridden) => ridden.listed.length === 0),
    );
    await storeRideDaysLikeDesktop0170(old.store);
    if (planned.length > 0) {
      await activatePlan(
        old.store,
        planStart,
        planned.map((dateKey) => ({ dateKey })),
      );
    }
    return old;
  }

  async function holdMatch(
    old: OldStore,
    ridden: Ride,
    match: Pick<PlanWorkoutMatchRecord, "source" | "decision"> & { readonly workout: number },
  ): Promise<void> {
    const activityId = await old.coach.sessionOf(ridden.id);
    if (activityId === null) throw new TypeError(`no ride for ${ridden.id}`);
    const repository = createPlanWorkoutMatchRepository(old.store);
    const platform = match.source === "platform";
    const id = `${"0".repeat(24)}M${String(match.workout)}`;
    await repository.observe({
      id,
      planId: ACTIVE_PLAN_ID,
      planWorkoutId: plannedWorkoutId(match.workout),
      activityId,
      providerActivityId: ridden.id,
      providerEventId: platform ? 777 : null,
      source: match.source,
      decision: platform ? "confirmed" : "suggested",
      activityDateKey: utcDayOf(ridden),
      activitySport: "cycling",
      activityDurationS: RIDE_S,
      observedAtMs: 1,
      decidedAtMs: platform ? 1 : null,
      deviceId: "old-device",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    });
    if (match.decision === "suggested" || (platform && match.decision === "confirmed")) return;
    await repository.decide({
      id,
      decision: match.decision,
      decidedAtMs: 2,
      deviceId: "old-device",
      hlcPhysicalMs: 2,
      hlcCounter: 0,
    });
  }

  it("is on the day intervals.icu gives after one sync, in the Calendar and in the coach's weeks", async () => {
    const old = await oldStore([EVENING, EARLY_IN_TOKYO, SUNDAY_EVENING]);
    expect(await old.days(), "the days 0.17.0 stored").toEqual({
      i100: 19980715,
      i101: 19980709,
      i102: 19980713,
    });

    expect(await old.sync()).toEqual(SYNCED);

    expect(await old.days()).toEqual({ i100: 19980714, i101: 19980710, i102: 19980712 });
    const sunday = await old.coach.sessionOf("i102");
    const weeks = (await old.coach.coachRides()).weeks;
    expect(weeks.previous).toContain(sunday);
    expect(weeks.current).not.toContain(sunday);
  });

  it.each([
    [
      "its two intervals.icu records name different days",
      { listed: ["1998-07-14T18:30:00", "1998-07-13T18:30:00"] },
      WEDNESDAY,
    ],
    ["intervals.icu does not know it", { listed: [] }, WEDNESDAY],
    [
      "its file has a local time and intervals.icu names another day",
      { file: "with local time", listed: ["1998-07-15T01:30:00"] },
      TUESDAY,
    ],
  ] as const)("stays on its day when %s", async (_why, more, day) => {
    const old = await oldStore([{ ...EVENING, ...more }, SUNDAY_EVENING]);
    const [rideKey, ...others] = (
      await old.store.all("SELECT session_key FROM session WHERE start_utc = ?", [startOf(EVENING)])
    ).map((row) => String(row.session_key));
    expect(others, "all its records are one ride").toEqual([]);
    const stored = async () =>
      (await old.store.get("SELECT local_date_key FROM session WHERE session_key = ?", [rideKey]))
        ?.local_date_key;
    expect(await stored()).toBe(day);

    expect(await old.sync()).toEqual(SYNCED);

    expect(await stored()).toBe(day);
    expect(await old.storedDay("i102"), "the other ride").toBe(19980712);
  });

  it("is corrected when its two intervals.icu records name the same day", async () => {
    const old = await oldStore([
      { ...EVENING, listed: ["1998-07-14T18:30:00", "1998-07-14T18:30:00"] },
    ]);
    expect((await old.theRide()).dateKey).toBe(WEDNESDAY);

    expect(await old.sync()).toEqual(SYNCED);

    expect((await old.theRide()).dateKey).toBe(TUESDAY);
  });

  it("is corrected though the archive has lost its file, and the sync does not fail", async () => {
    const old = await oldStore([EVENING, SUNDAY_EVENING]);
    const files = readdirSync(old.home.archiveDir, { recursive: true, encoding: "utf8" }).filter(
      (path) => /\.fit(?:\.|$)/u.test(path),
    );
    expect(files).toHaveLength(2);
    for (const path of files) rmSync(join(old.home.archiveDir, path));

    expect(await old.sync()).toEqual(SYNCED);

    expect(await old.days()).toEqual({ i100: TUESDAY, i102: 19980712 });
  });

  it("is corrected when intervals.icu does not answer", async () => {
    const old = await oldStore([EVENING]);
    old.intervals.activities = "fails";

    expect(await old.sync()).not.toEqual(SYNCED);

    expect(await old.storedDay("i100")).toBe(TUESDAY);
  });

  it("is corrected when the athlete has signed out of intervals.icu", async () => {
    const old = await oldStore([EVENING]);

    await old.syncSignedOut();

    expect(await old.storedDay("i100")).toBe(TUESDAY);
  });

  describe("with a workout planned on Tuesday, Wednesday and Thursday", () => {
    const PLANNED = [TUESDAY, WEDNESDAY, THURSDAY];

    it("loses the suggestion of the wrong day and gets the one of the right day", async () => {
      const old = await oldStore([EVENING], PLANNED);
      expect((await old.theRide()).match).toMatchObject({ kind: "suggested", dateKey: WEDNESDAY });

      expect(await old.sync()).toEqual(SYNCED);

      expect(await old.matches(), "before the page reads again").toEqual([]);
      expect((await old.theRide()).match).toMatchObject({ kind: "suggested", dateKey: TUESDAY });
      expect(await old.outcomes()).toEqual({
        [TUESDAY]: "is-this-it",
        [WEDNESDAY]: "missed",
        [THURSDAY]: "missed",
      });
    });

    it.each(["confirm", "rematch", "extra"] as const)(
      "refuses the answer '%s' to the suggestion that a page still shows after the correction",
      async (answer) => {
        const old = await oldStore([EVENING], PLANNED);
        expect((await old.theRide()).match).toMatchObject({ kind: "suggested" });
        expect(await old.sync()).toEqual(SYNCED);

        expect(await old.decide(answer, 1, answer === "rematch" ? 2 : 1)).toEqual({
          status: "refused",
          reason: "match-changed",
        });

        expect(await old.matches()).toEqual([]);
        expect((await old.theRide()).match).toMatchObject({ kind: "suggested", dateKey: TUESDAY });
      },
    );

    it("keeps the workout of the wrong day that the athlete confirmed, and shows it as moved", async () => {
      const old = await oldStore([EVENING], PLANNED);
      await old.shown();
      await old.decide("confirm", 1);
      expect(await old.outcomes()).toMatchObject({ [WEDNESDAY]: "done-as-planned" });
      const [before] = await old.matches();

      expect(await old.sync()).toEqual(SYNCED);

      expect(await old.matches()).toEqual([{ ...before, activityDateKey: TUESDAY }]);
      expect(await old.outcomes()).toEqual({
        [TUESDAY]: "missed",
        [WEDNESDAY]: `moved to ${String(TUESDAY)}`,
        [THURSDAY]: "missed",
      });
    });

    it("counts the workout that the athlete chose by hand as done on its day", async () => {
      const old = await oldStore([EVENING], PLANNED);
      await old.shown();
      await old.decide("rematch", 1, 0);
      expect(await old.outcomes()).toMatchObject({ [TUESDAY]: `moved to ${String(WEDNESDAY)}` });

      expect(await old.sync()).toEqual(SYNCED);

      expect(await old.outcomes()).toEqual({
        [TUESDAY]: "done-as-planned",
        [WEDNESDAY]: "missed",
        [THURSDAY]: "missed",
      });
    });

    it("gives a match that the athlete turned down before the day of the ride when it is chosen again", async () => {
      const old = await oldStore([EVENING], PLANNED);
      await old.shown();
      await old.decide("extra", 1);
      expect(await old.sync()).toEqual(SYNCED);
      expect((await old.theRide()).match).toMatchObject({ kind: "suggested", dateKey: TUESDAY });

      await old.decide("rematch", 0, 1);

      expect(await old.outcomes()).toMatchObject({ [WEDNESDAY]: `moved to ${String(TUESDAY)}` });
    });
  });

  it("changes nothing else in any table, and nothing at all the second time", async () => {
    const wrong = {
      suggested: EVENING,
      confirmed: EARLY_IN_TOKYO,
      paired: SUNDAY_EVENING,
      turnedDown: ride("i103", "1998-07-07T18:30:00", CALIFORNIA_S),
      unpaired: ride("i104", "1998-07-05T18:30:00", CALIFORNIA_S),
      unplanned: ride("i105", "1998-07-02T18:30:00", CALIFORNIA_S),
    };
    const right = {
      midday: ride("i106", "1998-06-30T12:00:00", CALIFORNIA_S),
      localTime: ride("i107", "1998-06-27T18:30:00", CALIFORNIA_S, {
        file: "with local time",
        listed: ["1998-06-28T01:30:00"],
      }),
      disagreeing: ride("i108", "1998-06-24T18:30:00", CALIFORNIA_S, {
        listed: ["1998-06-24T18:30:00", "1998-06-23T18:30:00"],
      }),
      fileOnly: ride("own", "1998-06-20T18:30:00", CALIFORNIA_S, { listed: [] }),
      listedOnly: ride("i110", "1998-06-17T18:30:00", CALIFORNIA_S, { file: "none" }),
    };
    const old = await oldStore(
      [...Object.values(wrong), ...Object.values(right)],
      [19980715, 19980709, 19980713, 19980708, 19980706, 19980630],
      19980629,
    );
    await holdMatch(old, wrong.suggested, {
      workout: 0,
      source: "heuristic",
      decision: "suggested",
    });
    await holdMatch(old, wrong.confirmed, {
      workout: 1,
      source: "heuristic",
      decision: "confirmed",
    });
    await holdMatch(old, wrong.paired, { workout: 2, source: "platform", decision: "confirmed" });
    await holdMatch(old, wrong.turnedDown, {
      workout: 3,
      source: "heuristic",
      decision: "rejected",
    });
    await holdMatch(old, wrong.unpaired, { workout: 4, source: "platform", decision: "unpaired" });
    await holdMatch(old, right.midday, { workout: 5, source: "heuristic", decision: "suggested" });
    const evening = String(await old.coach.sessionOf("i100"));
    await old.store.run(
      `INSERT INTO activity_review (activity_id, verdict_state, replies, note, note_saved_at_ms, updated_at_ms)
VALUES (?, 'not-written', 0, 'Felt strong.', 1, 1)`,
      [evening],
    );
    const metric = async (kind: "date" | "session", scope: string) =>
      old.store.run(
        `INSERT INTO metric_snapshot (snapshot_key, scope_kind, scope_id, metric_key, value_json, kernel_version, basis_version)
VALUES (?, ?, ?, 'load', '1', '1', '1')`,
        [`${kind}:${scope}`, kind, scope],
      );
    for (const day of ["19980713", "19980714", "19980715", "19980630", "19980716"]) {
      await metric("date", day);
    }
    await metric("session", evening);
    const before = await everyTable(old.store);

    await old.syncSignedOut();

    const after = await everyTable(old.store);
    const correctedDay = new Map(
      await Promise.all(
        Object.values(wrong).map(
          async (ridden) =>
            [await old.coach.sessionOf(ridden.id), dayOf(ridden.localStart)] as const,
        ),
      ),
    );
    expect(correctedDay.size, "six rides on a wrong day").toBe(6);
    const rows = (table: string) => before.get(table) ?? [];
    const expected = new Map(before)
      .set(
        "session",
        rows("session").map((row) => ({
          ...row,
          local_date_key: correctedDay.get(String(row.session_key)) ?? row.local_date_key,
        })),
      )
      .set(
        "plan_workout_match",
        rows("plan_workout_match")
          .filter((row) => row.activity_id !== evening)
          .map((row) => ({
            ...row,
            activity_date_key: correctedDay.get(String(row.activity_id)) ?? row.activity_date_key,
          })),
      )
      .set(
        "metric_snapshot",
        rows("metric_snapshot").filter(
          (row) =>
            !["date:19980713", "date:19980714", "date:19980715"].includes(String(row.snapshot_key)),
        ),
      );
    for (const [table, content] of expected) expect(after.get(table), table).toEqual(content);

    await old.syncSignedOut();
    expect(await everyTable(old.store), "the second time").toEqual(after);
  });

  it("stays as it was when the correction breaks off, the sync still works, and the next one finishes it", async () => {
    const old = await oldStore([EVENING, SUNDAY_EVENING], [TUESDAY, WEDNESDAY]);
    await holdMatch(old, EVENING, { workout: 1, source: "heuristic", decision: "confirmed" });
    await old.store.exec(`CREATE TRIGGER break_off BEFORE UPDATE ON plan_workout_match
BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`);
    const before = await everyTable(old.store);

    expect(await old.sync()).toEqual(SYNCED);

    const after = await everyTable(old.store);
    for (const table of ["session", "plan_workout_match"]) {
      expect(after.get(table), table).toEqual(before.get(table));
    }
    await old.store.exec("DROP TRIGGER break_off");
    expect(await old.sync()).toEqual(SYNCED);
    expect(await old.storedDay("i100")).toBe(TUESDAY);
    expect(await old.storedDay("i102")).toBe(19980712);
    expect((await old.matches()).map((match) => match.activityDateKey)).toEqual([TUESDAY]);
  });

  describe("when the import of a sync moves a ride from Wednesday to Tuesday", () => {
    async function rideOnWednesday(rows: readonly Row[], own: readonly Ride[]) {
      const found = await openCoach(fakeIntervals(rows));
      await activatePlan(
        found.store,
        19980706,
        [TUESDAY, WEDNESDAY, THURSDAY].map((dateKey) => ({ dateKey })),
      );
      if (rows.length > 0) expect(await found.sync()).toEqual(SYNCED);
      await importOwn(found.home, found.store, own);
      expect(await found.theRide()).toMatchObject({
        dateKey: WEDNESDAY,
        match: { kind: "suggested", dateKey: WEDNESDAY },
      });
      return found;
    }

    const listedOnTuesday = listings({ ...EVENING, file: "none" });
    const editedOnIntervals = async () => {
      const found = await rideOnWednesday(
        listings({
          ...EVENING,
          localStart: "1998-07-15T18:30:00",
          listed: ["1998-07-15T18:30:00"],
          file: "none",
        }),
        [],
      );
      found.intervals.rides = listedOnTuesday;
      return found;
    };
    const knownFromOwnFile = async () => {
      const found = await rideOnWednesday([], [EVENING]);
      found.intervals.rides = listedOnTuesday;
      return found;
    };
    const MOVES = [
      ["the athlete changed its date on intervals.icu", editedOnIntervals],
      ["only a file without a local time knew it", knownFromOwnFile],
    ] as const;

    it.each(MOVES)(
      "refuses a yes to the suggestion that the page still shows, when %s",
      async (_why, start) => {
        const found = await start();
        const onThePage = (await found.theRide()).activityId;
        expect(await found.sync()).toEqual(SYNCED);
        expect(await found.storedDay("i100")).toBe(TUESDAY);

        expect(await found.decide("confirm", 1, 1, onThePage)).toMatchObject({ status: "refused" });

        expect(await found.matches()).toEqual([]);
      },
    );

    describe.each(MOVES)("because %s", (_why, start) => {
      it.each([
        ["confirmed", "confirm", 1, WEDNESDAY, `moved to ${String(TUESDAY)}`],
        ["chose by hand", "rematch", 0, TUESDAY, "done-as-planned"],
      ] as const)(
        "moves the day of the match that the athlete %s in the same sync",
        async (_how, kind, workout, day, outcome) => {
          const found = await start();
          await found.decide(kind, 1, workout);
          const before = await found.matches();

          expect(await found.sync()).toEqual(SYNCED);

          const activityId = await found.coach.sessionOf("i100");
          expect(await found.matches()).toEqual(
            before.map((match) => ({ ...match, activityId, activityDateKey: TUESDAY })),
          );
          expect(await found.outcomes()).toMatchObject({ [day]: outcome });
        },
      );
    });
  });

  it(
    "is on the day a new store would give it, for any start, place, file and answer of intervals.icu",
    { timeout: 120_000 },
    async () => {
      const drawnRide = fc.record({
        second: fc.integer({ min: 0, max: DAY_S - 1 }),
        quarterHours: fc.integer({ min: -48, max: 56 }),
        file: fc.constantFrom("without local time", "with local time", "none"),
        listed: fc.boolean(),
      });
      await fc.assert(
        fc
          .asyncProperty(
            fc.array(drawnRide, { minLength: 1, maxLength: 8 }),
            fc.boolean(),
            async (drawn, signedOut) => {
              const firstDayS = Date.parse("1998-06-20T00:00:00Z") / 1_000;
              const rides = drawn.map(({ second, quarterHours, file, listed }, index) => {
                const localStart = isoOf(firstDayS + 3 * index * DAY_S + second);
                return ride(`i${String(200 + index)}`, localStart, quarterHours * 900, {
                  file: listed || file !== "none" ? file : "without local time",
                  listed: listed ? [localStart] : [],
                });
              });
              const old = await oldStore(rides);
              const known = (ridden: Ride) =>
                ridden.listed.length > 0 || ridden.file === "with local time";

              if (signedOut) await old.syncSignedOut();
              else expect(await old.sync()).toEqual(SYNCED);

              const stored = await old.store.all(
                "SELECT start_utc, local_date_key FROM session ORDER BY start_utc",
              );
              expect(stored).toEqual(
                rides
                  .map((ridden) => ({
                    start_utc: startOf(ridden),
                    local_date_key: known(ridden) ? dayOf(ridden.localStart) : utcDayOf(ridden),
                  }))
                  .sort((left, right) => left.start_utc - right.start_utc),
              );
            },
          )
          .afterEach(cleanUp),
        { numRuns: 25 },
      );
    },
  );
});
