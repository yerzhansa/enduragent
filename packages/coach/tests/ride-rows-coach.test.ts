import { describe, expect, it, vi } from "vitest";
import type { AthleteDataReader } from "@enduragent/core";
import { coachRideRows, withRideRows } from "../src/ride-rows-coach.js";
import type { RideRowsRead } from "../src/ride-rows.js";

const START_S = 903_508_800;
const RIDE = "a".repeat(64);

const READ: RideRowsRead = {
  rideStartS: START_S,
  laps: {
    kind: "rows",
    source: "original-file",
    vocabulary: "fit",
    readAtMs: 1,
    rows: [
      {
        start_time: START_S,
        total_elapsed_time: 612,
        total_timer_time: 612,
        total_distance: 4_520.4,
        avg_power: 134,
        max_power: 508,
        normalized_power: 166,
        total_work: 82_022,
        avg_heart_rate: 134,
        max_heart_rate: 151,
        avg_cadence: 72,
        avg_speed: 7.386,
        total_ascent: 12,
        total_calories: 82,
        time_in_power_zone: [300, 312],
      },
      {
        start_time: START_S + 612,
        total_elapsed_time: 429,
        total_timer_time: 335,
        avg_power: 118,
        avg_heart_rate: 152,
      },
    ],
  },
  intervals: {
    kind: "rows",
    source: "intervals-icu",
    vocabulary: "intervals-icu",
    readAtMs: 1,
    rows: [
      {
        type: "WORK",
        label: "5m",
        start_time: 600,
        elapsed_time: 300,
        moving_time: 298,
        distance: 2_900,
        average_watts: 288.4,
        max_watts: 368,
        weighted_average_watts: 291,
        joules: 86_520,
        average_heartrate: 168,
        max_heartrate: 176,
        average_cadence: 92.6,
        average_speed: 9.72,
      },
    ],
  },
};

function reader(value: unknown): AthleteDataReader {
  return {
    getActivity: vi.fn(async () => ({ ok: true as const, value })),
  } as unknown as AthleteDataReader;
}

describe("the coach's laps and intervals", () => {
  it("shows each lap as one row, with only the columns the file recorded", () => {
    expect(coachRideRows(READ).laps).toEqual({
      source: "original ride file from the recording device",
      columns: [
        "n",
        "startOffsetS",
        "elapsedS",
        "timerS",
        "distanceM",
        "avgPowerW",
        "maxPowerW",
        "normalizedPowerW",
        "workKj",
        "avgHeartRateBpm",
        "maxHeartRateBpm",
        "avgCadenceRpm",
        "avgSpeedKph",
        "ascentM",
        "calories",
      ],
      rows: [
        [1, 0, 612, 612, 4_520, 134, 508, 166, 82, 134, 151, 72, 26.6, 12, 82],
        [2, 612, 429, 335, null, 118, null, null, null, 152, null, null, null, null, null],
      ],
    });
  });

  it("reads an interval's numbers under intervals.icu's own names", () => {
    expect(coachRideRows(READ).intervals).toEqual({
      source: "intervals.icu intervals",
      columns: [
        "n",
        "startOffsetS",
        "elapsedS",
        "movingS",
        "type",
        "label",
        "distanceM",
        "avgPowerW",
        "maxPowerW",
        "normalizedPowerW",
        "workKj",
        "avgHeartRateBpm",
        "maxHeartRateBpm",
        "avgCadenceRpm",
        "avgSpeedKph",
      ],
      rows: [[1, 600, 300, 298, "WORK", "5m", 2_900, 288, 368, 291, 86.5, 168, 176, 93, 35]],
    });
  });

  it("names the values of a row that were calculated from the ride's samples", () => {
    const table = coachRideRows({
      ...READ,
      laps: {
        kind: "rows",
        source: "original-file",
        vocabulary: "fit",
        readAtMs: 1,
        rows: [
          { start_time: START_S, total_elapsed_time: 60, avg_power: 200, avg_heart_rate: 140 },
          { start_time: START_S + 60, total_elapsed_time: 60, avg_power: 210, avg_heart_rate: 150 },
        ],
        calculated: [[], ["avg_power", "avg_heart_rate"]],
      },
    }).laps;

    expect(table).toEqual({
      source: "original ride file from the recording device",
      columns: ["n", "startOffsetS", "elapsedS", "avgPowerW", "avgHeartRateBpm", "calculated"],
      rows: [
        [1, 0, 60, 200, 140, null],
        [2, 60, 60, 210, 150, "avgPowerW,avgHeartRateBpm"],
      ],
      calculatedNote:
        "The source recorded no value for the columns a row's `calculated` cell names. " +
        "The app averaged them from the ride's samples.",
    });
  });

  it("says why a list is missing", () => {
    expect(
      coachRideRows({
        rideStartS: START_S,
        laps: { kind: "none", reason: "no-file" },
        intervals: { kind: "none", reason: "not-read" },
      }),
    ).toEqual({
      laps: { unavailable: "this ride has no original file" },
      intervals: { unavailable: "not read yet: offline or the download failed" },
    });
  });

  it("sends the coach at most 60 rows and says how many it left out", () => {
    const row = { start_time: START_S, total_elapsed_time: 60, avg_power: 200 };
    const table = coachRideRows({
      ...READ,
      laps: {
        kind: "rows",
        source: "original-file",
        vocabulary: "fit",
        readAtMs: 1,
        rows: Array.from({ length: 75 }, () => row),
      },
    }).laps;

    expect("rows" in table ? table.rows.length : null).toBe(60);
    expect(table).toMatchObject({ rowsLeftOut: 15 });
  });

  it("adds both lists to the activity the coach fetches", async () => {
    const read = vi.fn(async () => READ);
    const wrapped = withRideRows(reader({ id: RIDE, sport: "cycling", laps: [] }), { read });

    const result = await wrapped.getActivity({ id: RIDE });

    expect(read).toHaveBeenCalledWith(RIDE, { fetch: true });
    expect(result).toEqual({
      ok: true,
      value: { id: RIDE, sport: "cycling", ...coachRideRows(READ) },
    });
  });

  it("leaves the activity as it is when the ride has neither list or they cannot be read", async () => {
    const activity = { id: RIDE, sport: "cycling", laps: [{ lapSequence: 0 }] };
    const none = withRideRows(reader(activity), {
      read: async () => ({
        rideStartS: START_S,
        laps: { kind: "none", reason: "not-recorded" },
        intervals: { kind: "none", reason: "not-recorded" },
      }),
    });
    const warn = vi.fn();
    const failing = withRideRows(
      reader(activity),
      { read: () => Promise.reject(new Error("store closed")) },
      { warn },
    );
    const unknown = withRideRows(reader(activity), { read: async () => undefined });

    expect(await none.getActivity({ id: RIDE })).toEqual({ ok: true, value: activity });
    expect(await failing.getActivity({ id: RIDE })).toEqual({ ok: true, value: activity });
    expect(await unknown.getActivity({ id: RIDE })).toEqual({ ok: true, value: activity });
    expect(warn).toHaveBeenCalledWith("ride_rows_not_read");
  });

  it("passes a failed activity read through untouched", async () => {
    const failed = { ok: false as const, error: "not_found" as const, message: "Not found." };
    const read = vi.fn();
    const wrapped = withRideRows(
      { getActivity: async () => failed } as unknown as AthleteDataReader,
      { read },
    );

    expect(await wrapped.getActivity({ id: RIDE })).toBe(failed);
    expect(read).not.toHaveBeenCalled();
  });
});
