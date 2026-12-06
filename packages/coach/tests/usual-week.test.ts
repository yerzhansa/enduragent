import { describe, expect, it, onTestFinished } from "vitest";
import { PlanCreationWeekSchema, type PlanCreationWeek } from "@enduragent/coach-contract";
import { addCivilDays } from "@enduragent/engine/sport";
import {
  createTrainingCoverageRepository,
  runMigrations,
  type CoverageCommitInput,
  type CoverageCommitRow,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import {
  createUsualWeekSource,
  deriveUsualWeek,
  usualWeekWindow,
  usualWeekWindowCovered,
  type UsualWeekInput,
  type UsualWeekRide,
} from "../src/usual-week.js";

const TODAY = "1998-12-02";
const WINDOW = { start: "1998-10-19", end: "1998-11-29" };
const HISTORY_SOURCE = { kind: "history", windowStart: WINDOW.start, windowEnd: WINDOW.end };
const PREFERENCE_ID = "0000000000000000000000000P";
const BOARD_WEEK_SECONDS = [21_960, 24_840, 18_000, 25_560, 23_040, 25_200];
const BOARD_LONGEST_RIDE_SECONDS = 10_920;
const BOARD_LONG_RIDE_SECONDS = 9_000;

const BOARD_WEEK: PlanCreationWeek = {
  mode: "fixed",
  usableWeekdays: [2, 4, 6, 7],
  weeklyHoursLimit: 7,
  longestWorkoutHours: 3,
  baseline: "regular",
  source: { kind: "history", windowStart: WINDOW.start, windowEnd: WINDOW.end },
};

function ride(
  localDate: string,
  movingSeconds: number | null,
  elapsedSeconds: number | null = null,
): UsualWeekRide {
  return { localDate, movingSeconds, elapsedSeconds };
}

const weekStart = (index: number): string => addCivilDays(WINDOW.start, index * 7);
const dayOf = (week: number, isoWeekday: number): string =>
  addCivilDays(weekStart(week), isoWeekday - 1);

function boardRides(weekSeconds: readonly number[] = BOARD_WEEK_SECONDS): UsualWeekRide[] {
  return weekSeconds.flatMap((seconds, week) => {
    if (seconds === 0) return [];
    const long = week === 3 ? BOARD_LONGEST_RIDE_SECONDS : BOARD_LONG_RIDE_SECONDS;
    const short = (seconds - long) / 3;
    return [
      ride(dayOf(week, 2), short),
      ride(dayOf(week, 4), short),
      ride(dayOf(week, 6), short),
      ride(dayOf(week, 7), long),
    ];
  });
}

function derive(overrides: Partial<UsualWeekInput> = {}) {
  return deriveUsualWeek({
    rides: boardRides(),
    covered: true,
    preference: null,
    today: TODAY,
    firstDay: 1,
    ...overrides,
  });
}

function prefillOf(rides: readonly UsualWeekRide[]): PlanCreationWeek | null {
  const { prefill } = derive({ rides });
  if (prefill !== null) expect(PlanCreationWeekSchema.parse(prefill)).toEqual(prefill);
  return prefill;
}

describe("the Usual Week window", () => {
  it("is the last 6 complete Training Weeks before the week that holds today", () => {
    expect(usualWeekWindow(TODAY, 1)).toEqual(WINDOW);
    expect(usualWeekWindow("1998-11-30", 1)).toEqual(WINDOW);
    expect(usualWeekWindow("1998-12-06", 1)).toEqual(WINDOW);
    expect(usualWeekWindow("1998-12-07", 1)).toEqual({ start: "1998-10-26", end: "1998-12-06" });
  });

  it("starts each week on the region's first day of the week", () => {
    expect(usualWeekWindow(TODAY, 7)).toEqual({ start: "1998-10-18", end: "1998-11-28" });
    expect(usualWeekWindow(TODAY, 6)).toEqual({ start: "1998-10-17", end: "1998-11-27" });
    expect(usualWeekWindow("1998-11-28", 6)).toEqual({ start: "1998-10-17", end: "1998-11-27" });
    expect(usualWeekWindow(TODAY, 3)).toEqual({ start: "1998-10-21", end: "1998-12-01" });
  });

  it.each([0, 8, 1.5, Number.NaN])("rejects %s as the first day of the week", (firstDay) => {
    expect(() => usualWeekWindow(TODAY, firstDay)).toThrow(RangeError);
  });
});

describe("deriving the Usual Week from history", () => {
  it("reproduces the board: 7.1, 7.0 and 6.9 h give 7 h; 3 h 02 gives 3 h; Tue, Thu, Sat, Sun", () => {
    const usualWeek = derive();
    expect(usualWeek.window).toEqual(WINDOW);
    expect(usualWeek.prefill).toEqual(BOARD_WEEK);
    expect(usualWeek.history).toEqual({
      weeks: BOARD_WEEK_SECONDS.map((seconds, week) => ({
        start: weekStart(week),
        rides: 4,
        seconds,
      })),
      longestRideSeconds: BOARD_LONGEST_RIDE_SECONDS,
    });
  });

  it("does not lower the hours for a covered holiday week with no rides", () => {
    const holiday = [...BOARD_WEEK_SECONDS];
    holiday[2] = 0;
    const usualWeek = derive({ rides: boardRides(holiday) });
    expect(usualWeek.prefill).toEqual(BOARD_WEEK);
    expect(usualWeek.history?.weeks[2]).toEqual({ start: weekStart(2), rides: 0, seconds: 0 });
  });

  it("gives Flexible when fewer than 2 weekdays had a ride in 3 of the 6 weeks", () => {
    const rides = [
      ...[0, 2, 4].map((week) => ride(dayOf(week, 2), 7_200)),
      ...[1, 3].map((week) => ride(dayOf(week, 5), 7_200)),
      ...[0, 1].map((week) => ride(dayOf(week, 6), 3_600)),
    ];
    expect(prefillOf(rides)).toEqual({
      mode: "flexible",
      weeklyHoursLimit: 2.5,
      longestWorkoutHours: 2,
      baseline: "regular",
      source: HISTORY_SOURCE,
    });
    expect(prefillOf([...rides, ride(dayOf(2, 6), 3_600)])).toMatchObject({
      mode: "fixed",
      usableWeekdays: [2, 6],
      weeklyHoursLimit: 3,
    });
  });

  it("counts a weekday once per week, however many rides it had", () => {
    const rides = [
      ride(dayOf(0, 2), 3_600),
      ride(dayOf(0, 2), 3_600),
      ride(dayOf(0, 2), 3_600),
      ride(dayOf(1, 2), 3_600),
      ride(dayOf(0, 4), 3_600),
      ride(dayOf(1, 4), 3_600),
      ride(dayOf(2, 4), 3_600),
    ];
    expect(prefillOf(rides)).toMatchObject({ mode: "flexible" });
  });

  it.each([
    [6, "regular"],
    [5, "regular"],
    [4, "occasional"],
    [2, "occasional"],
    [1, "starting-again"],
  ] as const)("calls %i weeks with a ride a %s baseline", (weeks, baseline) => {
    const rides = Array.from({ length: weeks }, (_, week) => ride(dayOf(week, 3), 3_600));
    expect(prefillOf(rides)).toMatchObject({ baseline });
  });

  it("uses moving time, then elapsed time, and counts a ride with neither", () => {
    const usualWeek = derive({
      rides: [
        ride(dayOf(0, 2), 3_600, 5_400),
        ride(dayOf(0, 4), null, 5_400),
        ride(dayOf(0, 6), null, null),
        ride(dayOf(1, 2), 1_800.4, null),
      ],
    });
    expect(usualWeek.history?.weeks.slice(0, 2)).toEqual([
      { start: weekStart(0), rides: 3, seconds: 9_000 },
      { start: weekStart(1), rides: 1, seconds: 1_800 },
    ]);
    expect(usualWeek.history?.longestRideSeconds).toBe(5_400);
  });

  it("ignores rides outside the window", () => {
    const usualWeek = derive({
      rides: [...boardRides(), ride("1998-10-18", 36_000), ride("1998-11-30", 36_000)],
    });
    expect(usualWeek.prefill).toEqual(BOARD_WEEK);
  });

  it("keeps every value inside the schema at the extremes", () => {
    expect(prefillOf([ride(dayOf(0, 3), 1_200)])).toMatchObject({
      weeklyHoursLimit: 1,
      longestWorkoutHours: 1,
    });
    const huge = [0, 1, 2, 3, 4, 5].flatMap((week) =>
      [1, 2, 3, 4, 5, 6, 7].map((day) => ride(dayOf(week, day), 21_600)),
    );
    expect(prefillOf(huge)).toMatchObject({
      mode: "fixed",
      usableWeekdays: [1, 2, 3, 4, 5, 6, 7],
      weeklyHoursLimit: 30,
      longestWorkoutHours: 6,
    });
    expect(prefillOf([ride(dayOf(0, 3), 36_000)])).toMatchObject({
      weeklyHoursLimit: 3.5,
      longestWorkoutHours: 3.5,
    });
    expect(prefillOf([ride(dayOf(0, 3), 18_000)])).toMatchObject({
      weeklyHoursLimit: 1.5,
      longestWorkoutHours: 1.5,
    });
    expect(prefillOf([...boardRides(), ride(dayOf(1, 3), 36_000)])).toMatchObject({
      longestWorkoutHours: 8,
    });
  });

  it("rounds to the nearest half hour", () => {
    expect(prefillOf([0, 1, 2].map((week) => ride(dayOf(week, 3), 26_099)))).toMatchObject({
      weeklyHoursLimit: 7,
      longestWorkoutHours: 7,
    });
    expect(prefillOf([0, 1, 2].map((week) => ride(dayOf(week, 3), 26_100)))).toMatchObject({
      weeklyHoursLimit: 7.5,
      longestWorkoutHours: 7.5,
    });
  });

  it("offers no prefill but keeps the evidence for a covered window with no rides", () => {
    expect(derive({ rides: [] })).toEqual({
      window: WINDOW,
      prefill: null,
      history: {
        weeks: [0, 1, 2, 3, 4, 5].map((week) => ({
          start: weekStart(week),
          rides: 0,
          seconds: 0,
        })),
        longestRideSeconds: 0,
      },
    });
  });

  it("offers neither a prefill nor history for an uncovered window", () => {
    expect(derive({ covered: false })).toEqual({ window: WINDOW, prefill: null, history: null });
  });
});

describe("the Usual Week preference", () => {
  const saved = {
    mode: "flexible",
    weeklyHoursLimit: 5,
    longestWorkoutHours: 2,
    baseline: "occasional",
  };
  const preferred: PlanCreationWeek = {
    mode: "flexible",
    weeklyHoursLimit: 5,
    longestWorkoutHours: 2,
    baseline: "occasional",
    source: { kind: "preference", preferenceId: PREFERENCE_ID },
  };

  it("wins over covered history and leaves the history evidence in place", () => {
    const usualWeek = derive({ preference: { id: PREFERENCE_ID, value: saved } });
    expect(usualWeek.prefill).toEqual(preferred);
    expect(usualWeek.history?.longestRideSeconds).toBe(BOARD_LONGEST_RIDE_SECONDS);
  });

  it("fills the week when history is uncovered", () => {
    expect(derive({ covered: false, preference: { id: PREFERENCE_ID, value: saved } })).toEqual({
      window: WINDOW,
      prefill: preferred,
      history: null,
    });
  });

  it("replaces whatever source the saved value carries", () => {
    expect(
      derive({
        preference: { id: PREFERENCE_ID, value: { ...saved, source: { kind: "athlete" } } },
      }).prefill,
    ).toEqual(preferred);
  });

  it.each<[string, unknown, string]>([
    ["a number", 8, PREFERENCE_ID],
    ["null", null, PREFERENCE_ID],
    ["an array", [saved], PREFERENCE_ID],
    ["hours off the half hour", { ...saved, weeklyHoursLimit: 5.2 }, PREFERENCE_ID],
    ["a longest ride above the hours", { ...saved, longestWorkoutHours: 6 }, PREFERENCE_ID],
    ["no baseline", { ...saved, baseline: undefined }, PREFERENCE_ID],
    ["Fixed with no ride days", { ...saved, mode: "fixed", usableWeekdays: [] }, PREFERENCE_ID],
    ["an unknown key", { ...saved, note: "x" }, PREFERENCE_ID],
    ["a malformed id", saved, "not-a-ulid"],
  ])("falls through to history when the saved value has %s", (_case, value, id) => {
    expect(derive({ preference: { id, value } }).prefill).toEqual(BOARD_WEEK);
  });
});

type CommitFields = Omit<CoverageCommitInput, "source" | "lane" | "authorityKind" | "authorityId">;

const middayEpoch = (date: string): number => Date.parse(`${date}T12:00:00Z`) / 1_000;

function coverage(
  coveredOldest: string,
  coveredNewest: string,
  fields: Partial<CommitFields> = {},
): CommitFields {
  return {
    calendarTimeZone: "UTC",
    coveredOldest,
    coveredNewest,
    committedEpochSeconds: middayEpoch(TODAY),
    gaps: { datedLocalDates: [], undatedCount: 0 },
    ...fields,
  };
}

function commits(...rows: CommitFields[]): CoverageCommitRow[] {
  return rows.map((row, index) => ({
    ...row,
    source: "intervals-icu",
    lane: "activities",
    authorityKind: "activity-backfill",
    authorityId: `backfill-${index}`,
    coverageCommitId: index + 1,
  }));
}

const covered = (...rows: CommitFields[]): boolean =>
  usualWeekWindowCovered(commits(...rows), WINDOW, "UTC");

describe("whether the Usual Week window is covered", () => {
  it("is covered when one owned span holds the whole window", () => {
    expect(covered(coverage("1998-09-01", "1998-12-01"))).toBe(true);
    expect(covered(coverage(WINDOW.start, WINDOW.end))).toBe(true);
  });

  it("joins adjacent commits into one span", () => {
    expect(
      covered(
        coverage("1998-09-01", "1998-11-10", { committedEpochSeconds: middayEpoch("1998-11-11") }),
        coverage("1998-11-11", "1998-12-01"),
      ),
    ).toBe(true);
  });

  it("accepts an older span that holds the window when a later span starts after a gap", () => {
    expect(
      covered(
        coverage("1998-09-01", "1998-11-29", { committedEpochSeconds: middayEpoch("1998-11-30") }),
        coverage("1998-12-01", "1998-12-01"),
      ),
    ).toBe(true);
  });

  it("is uncovered with no commits", () => {
    expect(covered()).toBe(false);
  });

  it("is uncovered when coverage starts late or ends early", () => {
    expect(covered(coverage("1998-10-20", "1998-12-01"))).toBe(false);
    expect(covered(coverage("1998-09-01", "1998-11-28"))).toBe(false);
    expect(
      covered(
        coverage("1998-09-01", "1998-12-01", { committedEpochSeconds: middayEpoch(WINDOW.end) }),
      ),
    ).toBe(false);
  });

  it("is uncovered when a gap between commits falls inside the window", () => {
    expect(
      covered(
        coverage("1998-09-01", "1998-11-05", { committedEpochSeconds: middayEpoch("1998-11-11") }),
        coverage("1998-11-07", "1998-12-01"),
      ),
    ).toBe(false);
  });

  it("is uncovered when a dropped dated ride falls inside the window", () => {
    const dropped = (date: string) =>
      covered(
        coverage("1998-09-01", "1998-12-01", {
          gaps: { datedLocalDates: [date], undatedCount: 0 },
        }),
      );
    expect(dropped("1998-11-02")).toBe(false);
    expect(dropped(WINDOW.end)).toBe(false);
    expect(dropped("1998-10-05")).toBe(true);
    expect(dropped("1998-11-30")).toBe(true);
  });

  it("is uncovered when an undated drop touches the window", () => {
    expect(
      covered(
        coverage("1998-09-01", "1998-12-01", { gaps: { datedLocalDates: [], undatedCount: 1 } }),
      ),
    ).toBe(false);
    expect(
      covered(
        coverage("1998-09-01", "1998-10-18", {
          committedEpochSeconds: middayEpoch("1998-10-19"),
          gaps: { datedLocalDates: [], undatedCount: 2 },
        }),
        coverage("1998-10-19", "1998-12-01"),
      ),
    ).toBe(true);
  });

  it("counts only commits in the current calendar time zone", () => {
    expect(covered(coverage("1998-09-01", "1998-12-01", { calendarTimeZone: "Asia/Tokyo" }))).toBe(
      false,
    );
    expect(
      covered(
        coverage("1998-09-01", "1998-12-01", {
          calendarTimeZone: "Asia/Tokyo",
          committedEpochSeconds: middayEpoch("1998-12-01"),
        }),
        coverage("1998-09-01", "1998-12-01"),
      ),
    ).toBe(true);
  });

  it("is uncovered while the latest commit is in another time zone", () => {
    expect(
      covered(
        coverage("1998-09-01", "1998-12-01", { committedEpochSeconds: middayEpoch("1998-12-02") }),
        coverage("1998-11-30", "1998-12-01", {
          calendarTimeZone: "Asia/Tokyo",
          committedEpochSeconds: middayEpoch("1998-12-02") + 60,
        }),
      ),
    ).toBe(false);
  });
});

describe("the Usual Week source over a migrated store", () => {
  const sessionKey = (index: number): string => index.toString(16).padStart(64, "a");
  const RUN_KEY = sessionKey(0);

  async function storeWith(rides: readonly UsualWeekRide[]) {
    const store = openSqliteStorage(":memory:");
    onTestFinished(() => store.close());
    await runMigrations(store, MIGRATIONS);
    for (const [index, entry] of rides.entries()) {
      const key = sessionKey(index + 1);
      const start = Date.parse(`${entry.localDate}T07:00:00Z`) / 1_000;
      await store.run(
        "INSERT INTO workout (workout_key, start_utc, tz_offset_s, name, dedup_cluster_id) VALUES (?, ?, 0, NULL, ?)",
        [key, start, key],
      );
      await store.run(
        `INSERT INTO session (session_key, workout_key, session_seq, sport, sub_sport, start_utc, tz_offset_s,
          local_date_key, moving_s, elapsed_s, distance_m, is_transition)
         VALUES (?, ?, 0, 'cycling', 'road', ?, 0, ?, ?, ?, 24100, 0)`,
        [
          key,
          key,
          start,
          Number(entry.localDate.replaceAll("-", "")),
          entry.movingSeconds,
          entry.elapsedSeconds,
        ],
      );
    }
    return store;
  }

  async function commitCoverage(
    store: Awaited<ReturnType<typeof storeWith>>,
    fields: CommitFields,
  ): Promise<void> {
    await createTrainingCoverageRepository().appendCommitInTransaction(store, {
      ...fields,
      source: "intervals-icu",
      lane: "activities",
      authorityKind: "reference-capture",
      authorityId: `capture-${fields.coveredOldest}`,
    });
  }

  async function savePreference(
    store: Awaited<ReturnType<typeof storeWith>>,
    valueJson: string,
  ): Promise<void> {
    await store.run(
      `INSERT INTO athlete_preference (id,preference_key,value_json,status,version,created_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
VALUES (?,'usual-week',?,'active',1,1,1,'fixture-device',1,0)`,
      [PREFERENCE_ID, valueJson],
    );
  }

  const boardWithElapsedOnly = (): UsualWeekRide[] =>
    boardRides().map((entry, index) =>
      index === 0 ? ride(entry.localDate, null, entry.movingSeconds) : entry,
    );

  const source = (store: Awaited<ReturnType<typeof storeWith>>) =>
    createUsualWeekSource(store, { today: () => TODAY, timezone: () => "UTC" });

  it("derives the board's Usual Week from covered rides", async () => {
    const store = await storeWith([
      ...boardWithElapsedOnly(),
      ride("1998-10-18", 36_000),
      ride("1998-11-30", 36_000),
    ]);
    await store.run(
      `INSERT INTO workout (workout_key, start_utc, tz_offset_s, name, dedup_cluster_id)
       VALUES (?, ?, 0, NULL, ?)`,
      [RUN_KEY, middayEpoch("1998-11-03"), RUN_KEY],
    );
    await store.run(
      `INSERT INTO session (session_key, workout_key, session_seq, sport, sub_sport, start_utc, tz_offset_s,
        local_date_key, moving_s, distance_m, is_transition)
       VALUES (?, ?, 0, 'running', NULL, ?, 0, 19981103, 36000, 9000, 0)`,
      [RUN_KEY, RUN_KEY, middayEpoch("1998-11-03")],
    );
    await commitCoverage(store, coverage("1998-09-01", "1998-12-01"));
    expect(await source(store).read(1)).toEqual(derive());
    expect((await source(store).read(1)).prefill).toEqual(BOARD_WEEK);
  });

  it("offers nothing when no coverage commit proves the window", async () => {
    const store = await storeWith(boardRides());
    expect(await source(store).read(1)).toEqual({ window: WINDOW, prefill: null, history: null });
    await commitCoverage(store, coverage("1998-11-01", "1998-12-01"));
    expect(await source(store).read(1)).toEqual({ window: WINDOW, prefill: null, history: null });
  });

  it("prefers the active saved Usual Week and falls through an invalid one", async () => {
    const store = await storeWith(boardRides());
    await commitCoverage(store, coverage("1998-09-01", "1998-12-01"));
    await savePreference(
      store,
      JSON.stringify({
        mode: "fixed",
        usableWeekdays: [1, 3],
        weeklyHoursLimit: 4,
        longestWorkoutHours: 2,
        baseline: "regular",
      }),
    );
    expect((await source(store).read(1)).prefill).toEqual({
      mode: "fixed",
      usableWeekdays: [1, 3],
      weeklyHoursLimit: 4,
      longestWorkoutHours: 2,
      baseline: "regular",
      source: { kind: "preference", preferenceId: PREFERENCE_ID },
    });
    const invalid = await storeWith(boardRides());
    await commitCoverage(invalid, coverage("1998-09-01", "1998-12-01"));
    await savePreference(invalid, '"eight hours"');
    expect((await source(invalid).read(1)).prefill).toEqual(BOARD_WEEK);
  });

  it("reads the window for the first day of the week it is given", async () => {
    const store = await storeWith(boardRides());
    await commitCoverage(store, coverage("1998-09-01", "1998-12-01"));
    const sundayStart = await source(store).read(7);
    expect(sundayStart.window).toEqual({ start: "1998-10-18", end: "1998-11-28" });
    expect(sundayStart.history?.weeks.map((week) => week.rides)).toEqual([3, 4, 4, 4, 4, 4]);
  });
});
