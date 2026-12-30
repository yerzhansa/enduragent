import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { importFilesWithReport } from "@enduragent/kernel-node/ingest";
import { ACTIVE_PLAN_ID, activatePlan, plannedWorkoutId } from "./helpers/active-plan.js";
import { fitFile } from "./helpers/fit-file.js";
import {
  fakeIntervals,
  openSyncingCoach,
  rideWithFile,
  syncHome,
  type Row,
  type SyncingCoach,
} from "./helpers/intervals-sync.js";

const DAY_S = 86_400;
const HOUR_S = 3_600;
const RIDE_S = 3_700;
const CALIFORNIA_S = -7 * HOUR_S;
const TOKYO_S = 9 * HOUR_S;
const SYNCED = { resolved: true, backfill: "completed", referenceSucceeded: true };
const LANDINGS = [
  "the sync brings the ride and its file",
  "the athlete's file lands before the sync",
  "the athlete's file lands after the sync",
] as const;

type Landing = (typeof LANDINGS)[number];

interface Ride {
  readonly localStart: string;
  readonly offsetS: number;
}

const TUESDAY_EVENING_IN_CALIFORNIA: Ride = {
  localStart: "1998-07-14T18:30:00",
  offsetS: CALIFORNIA_S,
};
const EARLY_TUESDAY_IN_TOKYO: Ride = { localStart: "1998-07-14T06:30:00", offsetS: TOKYO_S };
const SUNDAY_EVENING_IN_CALIFORNIA: Ride = {
  localStart: "1998-07-12T18:30:00",
  offsetS: CALIFORNIA_S,
};

function startOf(ride: Ride): number {
  return Date.parse(`${ride.localStart}Z`) / 1_000 - ride.offsetS;
}

function isoOf(epochS: number): string {
  return new Date(epochS * 1_000).toISOString().slice(0, 19);
}

function dateKeyOf(ride: Ride): number {
  return Number(ride.localStart.slice(0, 10).replaceAll("-", ""));
}

function utcDateKeyOf(ride: Ride): number {
  return Number(isoOf(startOf(ride)).slice(0, 10).replaceAll("-", ""));
}

function listed(ride: Ride, index: number, landing: Landing): Row {
  return {
    ...rideWithFile(`i${String(100 + index)}`, ride.localStart.slice(0, 10)),
    start_date: `${isoOf(startOf(ride))}Z`,
    start_date_local: ride.localStart,
    file_type: landing === LANDINGS[0] ? "fit" : null,
  };
}

function fileOf(ride: Ride, localTime: boolean, recordOffsetsS = [0, 60, 120]) {
  return fitFile({
    laps: [{ startS: startOf(ride), elapsedS: RIDE_S }],
    recordOffsetsS,
    localOffsetS: localTime ? ride.offsetS : null,
  });
}

describe("the day of a ride", () => {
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
    coach: SyncingCoach,
    files: readonly Uint8Array[],
    folder = "own-files",
  ) {
    const directory = join(home.root, folder);
    mkdirSync(directory);
    const inputPaths = files.map((bytes, index) => {
      const path = join(directory, `${String(index)}.fit`);
      writeFileSync(path, bytes);
      return path;
    });
    await importFilesWithReport({ inputPaths, archiveDir: home.archiveDir, store: coach.store });
  }

  async function landed(rides: readonly Ride[], landing: Landing, localTime: boolean) {
    const intervals = fakeIntervals(rides.map((ride, index) => listed(ride, index, landing)));
    const files = rides.map((ride) => fileOf(ride, localTime));
    for (const [index, bytes] of files.entries()) {
      intervals.fitFiles.set(`i${String(100 + index)}`, bytes);
    }
    const home = syncHome(roots, "ride-day-");
    const coach = await openSyncingCoach(home, intervals);
    open.push(coach);
    if (landing === LANDINGS[1]) await importOwn(home, coach, files);
    expect(await coach.sync(), "what the sync answered").toEqual(SYNCED);
    if (landing === LANDINGS[2]) await importOwn(home, coach, files);
    expect(await coach.fitFiles(), "the ride files in the store").toBe(rides.length);
    return { home, coach, intervals };
  }

  async function calendarDays(coach: SyncingCoach, start: string, end: string) {
    return (await coach.rides(start, end))
      .map((ride) => ({ id: ride.intervalsActivityId, dateKey: ride.dateKey }))
      .sort((left, right) => String(left.id).localeCompare(String(right.id)));
  }

  describe.each(LANDINGS)("when %s", (landing) => {
    it.each([
      ["a Tuesday evening ride in California", TUESDAY_EVENING_IN_CALIFORNIA],
      ["an early Tuesday ride in Tokyo", EARLY_TUESDAY_IN_TOKYO],
    ] as const)(
      "keeps %s on Tuesday in the Calendar though its file has no local time",
      async (_name, ride) => {
        const { coach } = await landed([ride], landing, false);

        expect(utcDateKeyOf(ride), "the day in UTC is another day").not.toBe(19980714);
        expect(await calendarDays(coach, "1998-07-10", "1998-07-18")).toEqual([
          { id: "i100", dateKey: 19980714 },
        ]);
      },
    );

    it("counts a Sunday evening ride in the week that ends on that Sunday", async () => {
      const { coach } = await landed([SUNDAY_EVENING_IN_CALIFORNIA], landing, false);
      const [ride] = await coach.rides("1998-07-06", "1998-07-18");

      expect((await coach.coachRides()).weeks).toEqual({
        previous: [ride?.activityId],
        current: [],
      });
    });

    it("suggests the workout planned for the day of the ride", async () => {
      const { coach } = await landed([TUESDAY_EVENING_IN_CALIFORNIA], landing, false);
      await activatePlan(coach.store, 19980713, [{ dateKey: 19980714 }, { dateKey: 19980715 }]);

      const [ride] = await coach.rides("1998-07-10", "1998-07-18");

      expect(ride?.match).toMatchObject({
        kind: "suggested",
        planWorkoutId: plannedWorkoutId(0),
      });
    });
  });

  describe("when the athlete's file showed the ride on the wrong day before the sync", () => {
    async function shownOnTheWrongDay(ride: Ride, planned: readonly number[]) {
      const home = syncHome(roots, "ride-day-");
      const coach = await openSyncingCoach(home, fakeIntervals([listed(ride, 0, LANDINGS[1])]));
      open.push(coach);
      await activatePlan(
        coach.store,
        19980706,
        planned.map((dateKey) => ({ dateKey })),
      );
      await importOwn(home, coach, [fileOf(ride, false)]);
      const shown = await rideShown(coach);
      expect(shown).toMatchObject({
        dateKey: utcDateKeyOf(ride),
        match: { kind: "suggested", dateKey: utcDateKeyOf(ride) },
      });
      return { coach, activityId: shown.activityId };
    }

    async function rideShown(coach: SyncingCoach) {
      const [ride] = await coach.rides("1998-07-06", "1998-07-18");
      if (ride === undefined) throw new TypeError("the Calendar shows no ride");
      return ride;
    }

    async function outcomesInWeekOf(coach: SyncingCoach, startDateKey: number) {
      const read = await coach.calendar({
        action: "read",
        startDateKey,
        endDateKey: startDateKey + 6,
      });
      if (read.status !== "calendar") throw new TypeError(`the Calendar answered ${read.status}`);
      return read.plan?.workouts.map(({ dateKey, outcome }) => ({
        dateKey,
        outcome: outcome.kind,
      }));
    }

    it.each([
      ["both days", [19980714, 19980715], { kind: "suggested", dateKey: 19980714 }],
      ["only the wrong day", [19980715], { kind: "none" }],
    ] as const)(
      "suggests a workout of the right day only, with a workout planned on %s",
      async (_planned, planned, match) => {
        const { coach } = await shownOnTheWrongDay(TUESDAY_EVENING_IN_CALIFORNIA, planned);

        expect(await coach.sync()).toEqual(SYNCED);

        expect(await rideShown(coach)).toMatchObject({ dateKey: 19980714, match });
      },
    );

    it("asks nothing about the workout of the wrong day when the ride is in the week before", async () => {
      const { coach } = await shownOnTheWrongDay(SUNDAY_EVENING_IN_CALIFORNIA, [19980713]);
      expect(await outcomesInWeekOf(coach, 19980713)).toEqual([
        { dateKey: 19980713, outcome: "is-this-it" },
      ]);

      expect(await coach.sync()).toEqual(SYNCED);

      expect(await outcomesInWeekOf(coach, 19980713)).toEqual([
        { dateKey: 19980713, outcome: "missed" },
      ]);
    });

    it.each([
      ["confirmed", "confirm", 1],
      ["chose by hand", "rematch", 2],
    ] as const)("keeps the workout that the athlete %s", async (_how, kind, chosen) => {
      const planned = [19980714, 19980715, 19980716];
      const { coach, activityId } = await shownOnTheWrongDay(
        TUESDAY_EVENING_IN_CALIFORNIA,
        planned,
      );
      await coach.calendar({
        action: "decide-ride",
        planId: ACTIVE_PLAN_ID,
        activityId,
        expected: { kind: "suggested", planWorkoutId: plannedWorkoutId(1) },
        decision: { kind, planWorkoutId: plannedWorkoutId(chosen) },
      });

      expect(await coach.sync()).toEqual(SYNCED);

      expect(await rideShown(coach)).toMatchObject({
        dateKey: 19980714,
        match: { kind: "confirmed", planWorkoutId: plannedWorkoutId(chosen) },
      });
    });
  });

  it(
    "is the day intervals.icu shows, for any start, place, landing order and file",
    { timeout: 120_000 },
    async () => {
      const rides = fc.array(
        fc.record({
          second: fc.integer({ min: 0, max: DAY_S - 1 }),
          quarterHours: fc.integer({ min: -48, max: 56 }),
        }),
        { minLength: 1, maxLength: 10 },
      );
      await fc.assert(
        fc
          .asyncProperty(
            rides,
            fc.constantFrom(...LANDINGS),
            fc.boolean(),
            async (drawn, landing, localTime) => {
              const firstDayS = Date.parse("1998-06-20T00:00:00Z") / 1_000;
              const ridden = drawn.map(({ second, quarterHours }, index) => ({
                localStart: isoOf(firstDayS + 2 * index * DAY_S + second),
                offsetS: quarterHours * 900,
              }));
              const { coach } = await landed(ridden, landing, localTime);

              expect(await calendarDays(coach, "1998-06-15", "1998-07-15")).toEqual(
                ridden.map((ride, index) => ({
                  id: `i${String(100 + index)}`,
                  dateKey: dateKeyOf(ride),
                })),
              );
            },
          )
          .afterEach(cleanUp),
        { numRuns: 30 },
      );
    },
  );

  it.each([
    ["first", true],
    ["second", false],
  ] as const)(
    "is the day of the file that has a local time, when it is the %s of two files",
    async (_which, first) => {
      const home = syncHome(roots, "ride-day-");
      const coach = await openSyncingCoach(home, fakeIntervals([]));
      open.push(coach);
      const ride = TUESDAY_EVENING_IN_CALIFORNIA;
      const knowsTheDay = fileOf(ride, true);
      const guesses = fileOf(ride, false, [0, 30, 90, 150]);

      await importOwn(home, coach, [first ? knowsTheDay : guesses], "first");
      await importOwn(home, coach, [first ? guesses : knowsTheDay], "second");

      expect(await coach.fitFiles()).toBe(2);
      expect(await calendarDays(coach, "1998-07-10", "1998-07-18")).toEqual([
        { id: null, dateKey: 19980714 },
      ]);
    },
  );

  it("is the UTC day when only a file without a local time knows the ride", async () => {
    const home = syncHome(roots, "ride-day-");
    const coach = await openSyncingCoach(home, fakeIntervals([]));
    open.push(coach);

    await importOwn(home, coach, [fileOf(TUESDAY_EVENING_IN_CALIFORNIA, false)]);

    expect(await calendarDays(coach, "1998-07-10", "1998-07-18")).toEqual([
      { id: null, dateKey: 19980715 },
    ]);
  });

  it("is the file's day when the file has a local time and intervals.icu shows another day", async () => {
    const ride = TUESDAY_EVENING_IN_CALIFORNIA;
    const intervals = fakeIntervals([
      { ...listed(ride, 0, LANDINGS[1]), start_date_local: "1998-07-15T01:30:00" },
    ]);
    const home = syncHome(roots, "ride-day-");
    const coach = await openSyncingCoach(home, intervals);
    open.push(coach);
    await importOwn(home, coach, [fileOf(ride, true)]);

    expect(await coach.sync()).toEqual(SYNCED);

    expect(await calendarDays(coach, "1998-07-10", "1998-07-18")).toEqual([
      { id: "i100", dateKey: 19980714 },
    ]);
  });
});
