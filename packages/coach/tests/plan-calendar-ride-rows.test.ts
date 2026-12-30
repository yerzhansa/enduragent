import { PlanCalendarRideRowsReadSchema } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { readRidePageRows } from "../src/plan-calendar-ride-rows.js";
import type { RideRowsRead } from "../src/ride-rows.js";

const RIDE = "a".repeat(64);
const START_S = 903_508_800;
const NOT_RECORDED = { kind: "none", reason: "not-recorded" } as const;
const NOT_READ = { kind: "none", reason: "not-read" } as const;

function reader(read: RideRowsRead | undefined | Error) {
  const asked: { readonly activityId: string; readonly fetch: boolean }[] = [];
  return {
    asked,
    rideRows: {
      read: async (activityId: string, mode: { readonly fetch: boolean }) => {
        asked.push({ activityId, fetch: mode.fetch });
        if (read instanceof Error) throw read;
        return read;
      },
    },
  };
}

describe("the ride page's laps and intervals", () => {
  it("gives every number a head unit's lap holds, in the page's units", async () => {
    const test = reader({
      rideStartS: START_S,
      laps: {
        kind: "rows",
        source: "original-file",
        vocabulary: "fit",
        readAtMs: 1,
        rows: [
          {
            start_time: START_S + 600,
            total_elapsed_time: 429,
            total_timer_time: 335,
            total_distance: 2_910,
            avg_power: 142,
            max_power: 576,
            normalized_power: 150,
            total_work: 299_400,
            avg_heart_rate: 142,
            min_heart_rate: 126,
            max_heart_rate: 159,
            avg_cadence: 80,
            max_cadence: 96,
            avg_speed: 7.9,
            enhanced_avg_speed: 8.1,
            max_speed: 12.4,
            total_calories: 299,
            total_ascent: 0,
            total_descent: 1,
            avg_altitude: 330,
            min_altitude: 327,
            max_altitude: 336,
            avg_grade: 0,
            max_pos_grade: 0,
            max_neg_grade: -0.69,
            left_right_balance: 53,
            left_right_balance_right: false,
            avg_temperature: 16,
            max_temperature: 17,
            time_in_power_zone: [100, 200, 35, 0, 0, 0, 0, 0, 0, 0],
            time_in_hr_zone: [0, 335, 0, 0, 0, 0, 0, 0, 0, 0],
            event: "lap",
            intensity: "active",
          },
          {
            start_time: START_S + 1_029,
            total_elapsed_time: 60,
            total_timer_time: 60,
            left_right_balance: 47,
            left_right_balance_right: true,
            time_in_power_zone: [0, 0, 0, 60, 0, 0, 0, 0, 0, 0],
            time_in_hr_zone: [60, 0, 0, 0, 0, 0, 0, 0, 0, 0],
          },
        ],
      },
      intervals: NOT_RECORDED,
    });

    const read = await readRidePageRows(test, RIDE);

    expect(PlanCalendarRideRowsReadSchema.parse(read)).toEqual(read);
    expect(test.asked).toEqual([{ activityId: RIDE, fetch: true }]);
    expect(read.intervals).toEqual(NOT_RECORDED);
    expect(read.laps).toEqual({
      kind: "rows",
      rows: [
        {
          numbers: {
            startS: 600,
            timeS: 335,
            elapsedS: 429,
            distanceM: 2_910,
            avgPowerW: 142,
            maxPowerW: 576,
            weightedPowerW: 150,
            workKj: 299.40000000000003,
            avgHeartRateBpm: 142,
            minHeartRateBpm: 126,
            maxHeartRateBpm: 159,
            avgCadenceRpm: 80,
            maxCadenceRpm: 96,
            avgSpeedMps: 8.1,
            maxSpeedMps: 12.4,
            calories: 299,
            ascentM: 0,
            descentM: 1,
            avgAltitudeM: 330,
            minAltitudeM: 327,
            maxAltitudeM: 336,
            avgGradePct: 0,
            maxUpGradePct: 0,
            maxDownGradePct: -0.69,
            leftBalancePct: 53,
            avgTemperatureC: 16,
            maxTemperatureC: 17,
          },
          type: null,
          name: null,
          powerZoneS: [100, 200, 35, 0],
          heartRateZoneS: [0, 335],
          calculated: [],
        },
        {
          numbers: { startS: 1_029, timeS: 60, elapsedS: 60, leftBalancePct: 53 },
          type: null,
          name: null,
          powerZoneS: [0, 0, 0, 60],
          heartRateZoneS: [60, 0],
          calculated: [],
        },
      ],
    });
  });

  it("names the lap numbers the app calculated", async () => {
    const test = reader({
      rideStartS: START_S,
      laps: {
        kind: "rows",
        source: "times-only",
        vocabulary: "fit",
        readAtMs: null,
        rows: [
          { start_time: START_S, total_elapsed_time: 60, total_timer_time: 60, avg_power: 200 },
          { start_time: START_S + 60, total_elapsed_time: 60, total_timer_time: 60 },
        ],
        calculated: [["avg_power", "max_heart_rate"], []],
      },
      intervals: NOT_READ,
    });

    const read = await readRidePageRows(test, RIDE);

    expect(read.laps.kind === "rows" ? read.laps.rows.map((row) => row.calculated) : null).toEqual([
      ["avgPowerW", "maxHeartRateBpm"],
      [],
    ]);
    expect(read.intervals).toEqual(NOT_READ);
  });

  it("gives every number an intervals.icu interval holds, with its type and name", async () => {
    const test = reader({
      rideStartS: START_S,
      laps: { kind: "none", reason: "no-file" },
      intervals: {
        kind: "rows",
        source: "intervals-icu",
        vocabulary: "intervals-icu",
        readAtMs: 1,
        rows: [
          {
            type: "WORK",
            label: "  Sweet spot 1  ",
            start_time: 592,
            elapsed_time: 310,
            moving_time: 304,
            distance: 3_000,
            average_watts: 242,
            weighted_average_watts: 244,
            max_watts: 281,
            min_watts: 196,
            intensity: 90,
            average_watts_kg: 3.4,
            zone: 4,
            average_heartrate: 149,
            max_heartrate: 156,
            min_heartrate: 131,
            average_cadence: 91,
            max_cadence: 99,
            min_cadence: 78,
            average_speed: 9.67,
            max_speed: 10.56,
            min_speed: 8.39,
            joules: 75_020,
            joules_above_ftp: 1_000,
            training_load: 7,
            total_elevation_gain: 6,
            min_altitude: 330,
            max_altitude: 336,
            average_torque: 25.4,
            max_torque: 32.1,
            min_torque: 19,
            wbal_start: 19_600,
            wbal_end: 17_900,
            average_temp: 16,
            max_watts_kg: 3.9,
            zone_min_watts: 226,
            zone_max_watts: 262,
            w5s_variability: 0.025,
            decoupling: 3.003,
            strain_score: 110.483,
            ss_cp: 100.52,
            ss_w_prime: 9.558,
            ss_p_max: 0.405,
            average_gradient: 0.05,
            avg_lr_balance: 60,
            average_stride: 3.677,
            average_step_length: 3_677.5,
            time_in_power_zone: [1, 2, 3],
          },
          { type: "RECOVERY", label: "", start_time: 902, elapsed_time: 176, avg_lr_balance: 140 },
          { type: "SOMETHING_NEW", start_time: 1_078 },
        ],
      },
    });

    const read = await readRidePageRows(test, RIDE);

    expect(PlanCalendarRideRowsReadSchema.parse(read)).toEqual(read);
    expect(read.laps).toEqual({ kind: "none", reason: "no-file" });
    expect(read.intervals).toEqual({
      kind: "rows",
      source: "intervals-icu",
      rows: [
        {
          numbers: {
            startS: 592,
            timeS: 304,
            elapsedS: 310,
            distanceM: 3_000,
            avgPowerW: 242,
            weightedPowerW: 244,
            maxPowerW: 281,
            minPowerW: 196,
            intensityPct: 90,
            powerToWeightWkg: 3.4,
            powerZone: 4,
            avgHeartRateBpm: 149,
            maxHeartRateBpm: 156,
            minHeartRateBpm: 131,
            avgCadenceRpm: 91,
            maxCadenceRpm: 99,
            minCadenceRpm: 78,
            avgSpeedMps: 9.67,
            maxSpeedMps: 10.56,
            minSpeedMps: 8.39,
            workKj: 75.02,
            workAboveFtpKj: 1,
            load: 7,
            ascentM: 6,
            minAltitudeM: 330,
            maxAltitudeM: 336,
            avgTorqueNm: 25.4,
            maxTorqueNm: 32.1,
            minTorqueNm: 19,
            wbalStartKj: 19.6,
            wbalEndKj: 17.900000000000002,
            avgTemperatureC: 16,
            maxPowerToWeightWkg: 3.9,
            powerZoneFromW: 226,
            powerZoneToW: 262,
            powerVariabilityPct: 2.5,
            decouplingPct: 3.003,
            strainScore: 110.483,
            strainFromCp: 100.52,
            strainFromWPrime: 9.558,
            strainFromPMax: 0.405,
            avgGradePct: 5,
            leftBalancePct: 40,
            avgStrideM: 3.677,
            avgStepLengthM: 3.6775,
          },
          type: "work",
          name: "Sweet spot 1",
          powerZoneS: [],
          heartRateZoneS: [],
          calculated: [],
        },
        {
          numbers: { startS: 902, elapsedS: 176 },
          type: "recovery",
          name: null,
          powerZoneS: [],
          heartRateZoneS: [],
          calculated: [],
        },
        {
          numbers: { startS: 1_078 },
          type: null,
          name: null,
          powerZoneS: [],
          heartRateZoneS: [],
          calculated: [],
        },
      ],
    });
  });

  it("reads the synced file's intervals with their moving time and type, and says they are the synced copy", async () => {
    const test = reader({
      rideStartS: START_S,
      laps: NOT_READ,
      intervals: {
        kind: "rows",
        source: "intervals-icu-file",
        vocabulary: "fit",
        readAtMs: null,
        rows: [
          {
            start_time: START_S + 30,
            total_elapsed_time: 217,
            total_timer_time: 217,
            total_moving_time: 210,
            avg_power: 142,
            intensity: "recovery",
            repetition_num: 2,
          },
          {
            start_time: START_S + 247,
            total_elapsed_time: 60,
            total_timer_time: 58,
            intensity: "active",
          },
          { start_time: START_S + 307, total_elapsed_time: 60, intensity: "warmup" },
          { start_time: START_S + 367, total_elapsed_time: 60, intensity: "cooldown" },
        ],
      },
    });

    const read = await readRidePageRows(test, RIDE);

    expect(read.laps).toEqual(NOT_READ);
    expect(read.intervals.kind === "rows" ? read.intervals.source : null).toBe(
      "intervals-icu-synced",
    );
    expect(
      read.intervals.kind === "rows"
        ? read.intervals.rows.map((row) => [row.type, row.numbers.startS, row.numbers.timeS])
        : null,
    ).toEqual([
      ["recovery", 30, 210],
      ["work", 247, 58],
      ["warm-up", 307, undefined],
      ["cool-down", 367, undefined],
    ]);
  });

  it("reads leg balance and grade from the synced file as intervals.icu writes them there", async () => {
    const test = reader({
      rideStartS: START_S,
      laps: {
        kind: "rows",
        source: "original-file",
        vocabulary: "fit",
        readAtMs: 1,
        rows: [
          {
            start_time: START_S,
            total_elapsed_time: 600,
            left_right_balance: 60,
            left_right_balance_right: false,
            avg_grade: 5,
          },
        ],
      },
      intervals: {
        kind: "rows",
        source: "intervals-icu-file",
        vocabulary: "fit",
        readAtMs: null,
        rows: [
          {
            start_time: START_S,
            total_elapsed_time: 600,
            left_right_balance: 60,
            left_right_balance_right: false,
            avg_grade: 0.05,
            total_work: 149_752,
          },
          {
            start_time: START_S + 600,
            total_elapsed_time: 600,
            left_right_balance: 55,
            left_right_balance_right: true,
            avg_grade: -0.02,
          },
        ],
      },
    });

    const read = await readRidePageRows(test, RIDE);

    const shown = (part: typeof read.laps | typeof read.intervals) =>
      part.kind === "rows"
        ? part.rows.map((row) => [
            row.numbers.leftBalancePct,
            row.numbers.avgGradePct,
            row.numbers.workKj,
          ])
        : null;
    expect(shown(read.laps)).toEqual([[60, 5, undefined]]);
    expect(shown(read.intervals)).toEqual([
      [40, 5, 149.752],
      [45, -2, undefined],
    ]);
  });

  it.each([
    ["the ride is not known", undefined],
    ["the read fails", new Error("store closed")],
  ])("says nothing was read when %s", async (_, answer) => {
    const warned: string[] = [];
    const test = reader(answer);

    const read = await readRidePageRows(
      { ...test, logger: { warn: (event) => warned.push(event) } },
      RIDE,
    );

    expect(read).toEqual({
      status: "ride-rows",
      activityId: RIDE,
      laps: NOT_READ,
      intervals: NOT_READ,
    });
    expect(warned).toEqual(answer === undefined ? [] : ["ride_page_rows_not_read"]);
  });

  it("says nothing was read when the app has no reader for it", async () => {
    expect(await readRidePageRows({}, RIDE)).toEqual({
      status: "ride-rows",
      activityId: RIDE,
      laps: NOT_READ,
      intervals: NOT_READ,
    });
  });
});
