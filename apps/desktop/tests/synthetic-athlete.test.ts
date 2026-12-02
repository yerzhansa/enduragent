import { createFitDecoder } from "@enduragent/kernel-node/ingest";
import { describe, expect, it } from "vitest";
import { planDeletion } from "../scripts/synthetic-athlete/cleanup.js";
import { encodeFitActivity } from "../scripts/synthetic-athlete/fit-writer.js";
import { daemonSocketPathProblem } from "../scripts/synthetic-athlete/live-app.js";
import {
  addDays,
  localDateOf,
  localTimeToEpochSeconds,
} from "../scripts/synthetic-athlete/local-time.js";
import {
  rideTrace,
  workoutDescription,
  workoutSeconds,
  type WorkoutBlock,
} from "../scripts/synthetic-athlete/ride-profiles.js";
import { SCENARIO_DAYS } from "../scripts/synthetic-athlete/scenario.js";
import { placeScenarioDays } from "../scripts/synthetic-athlete/seed.js";
import { testAthleteCredentials } from "../scripts/synthetic-athlete/test-athlete.js";

const THRESHOLD: readonly WorkoutBlock[] = [
  { label: "Warmup", steps: [{ minutes: 15, percent: 50, rampToPercent: 75 }] },
  {
    label: "Main set",
    repeat: 4,
    steps: [
      { minutes: 8, percent: 98 },
      { minutes: 4, percent: 55 },
    ],
  },
  { label: "Cooldown", steps: [{ minutes: 10, percent: 50 }] },
];
const START = 903_751_200;

function fit(variant: Parameters<typeof rideTrace>[0]["variant"], power: boolean) {
  const trace = rideTrace({
    blocks: THRESHOLD,
    ftpWatts: 250,
    variant,
    power,
    outdoor: !power,
    seed: 7,
  });
  return {
    trace,
    bytes: encodeFitActivity({
      startEpochS: START,
      createdEpochS: START + 9_000,
      serialNumber: 90_405,
      timezoneOffsetS: 18_000,
      subSport: "road",
      samples: trace.samples,
      laps: trace.laps,
    }),
  };
}

describe("synthetic athlete FIT rides", () => {
  it("decodes with the app's FIT reader, one lap per planned step and a power record every second", async () => {
    const { trace, bytes } = fit({ kind: "as-planned" }, true);
    const decoded = await createFitDecoder().decode(bytes);
    expect(decoded.sessions).toHaveLength(1);
    expect(decoded.laps).toHaveLength(10);
    expect(decoded.records).toHaveLength(workoutSeconds(THRESHOLD) + 1);
    expect(trace.laps.map((lap) => lap.durationS)).toEqual([
      900, 480, 240, 480, 240, 480, 240, 480, 240, 600,
    ]);
    const work = trace.samples.slice(900 + 60, 900 + 420).flatMap((sample) => sample.watts ?? []);
    const mean = work.reduce((sum, watts) => sum + watts, 0) / work.length;
    expect(mean).toBeGreaterThan(235);
    expect(mean).toBeLessThan(255);
  });

  it("cuts rep three in half and skips rep four for the done-differently ride", () => {
    const { trace } = fit({ kind: "cut-short", repeatBlock: 1, cutRep: 2 }, true);
    expect(trace.laps.map((lap) => lap.durationS)).toEqual([
      900, 480, 240, 480, 240, 240, 240, 600,
    ]);
  });

  it("writes no power for the heart-rate-only ride", async () => {
    const { trace, bytes } = fit({ kind: "as-planned" }, false);
    expect(
      trace.samples.every((sample) => sample.watts === null && sample.heartRate !== null),
    ).toBe(true);
    const decoded = await createFitDecoder().decode(bytes);
    expect(decoded.records.length).toBe(trace.samples.length);
    const latitudes = trace.samples.flatMap((sample) =>
      sample.position === null ? [] : [sample.position.latitude],
    );
    expect(latitudes).toHaveLength(trace.samples.length);
    expect(Math.min(...latitudes)).toBeGreaterThan(-48);
    expect(Math.max(...latitudes)).toBeLessThan(-44);
  });

  it("writes intervals.icu workout text with repeats", () => {
    expect(workoutDescription(THRESHOLD)).toBe(
      "Warmup\n- 15m ramp 50-75%\n\nMain set 4x\n- 8m 98%\n- 4m 55%\n\nCooldown\n- 10m 50%",
    );
  });
});

describe("synthetic athlete safety", () => {
  it("refuses a missing test athlete or one that equals the real athlete", () => {
    expect(() => testAthleteCredentials(new Map())).toThrow(/required/u);
    expect(() =>
      testAthleteCredentials(
        new Map([
          ["INTERVALS_ATHLETE_ID", "i1"],
          ["INTERVALS_ATHLETE_ID_2", "i1"],
          ["INTERVALS_API_KEY_2", "k2"],
        ]),
      ),
    ).toThrow(/real athlete/u);
    expect(() =>
      testAthleteCredentials(
        new Map([
          ["INTERVALS_API_KEY", "same"],
          ["INTERVALS_ATHLETE_ID_2", "i2"],
          ["INTERVALS_API_KEY_2", "same"],
        ]),
      ),
    ).toThrow(/real athlete/u);
  });

  it("deletes only manifest items with the synthetic prefix that the snapshot does not hold", () => {
    const event = (id: number, external_id: string | null) => ({
      id,
      start_date_local: "1998-08-01T00:00:00",
      category: "WORKOUT",
      type: "Ride",
      name: "x",
      external_id,
    });
    const activity = (id: string, external_id: string | null) => ({
      id,
      start_date_local: "1998-08-01T07:00:00",
      type: "Ride",
      name: "x",
      external_id,
    });
    const plan = planDeletion({
      snapshot: {
        events: [event(1, "enduragent-synth-old")],
        activities: [activity("a1", "enduragent-seed-1")],
      },
      manifest: {
        events: [
          {
            key: "k",
            id: 2,
            externalId: "enduragent-synth-k",
            date: "",
            category: "",
            name: "",
            purpose: "",
          },
          { key: "j", id: 3, externalId: "x", date: "", category: "", name: "", purpose: "" },
        ],
        activities: [
          {
            key: "r",
            id: "a2",
            externalId: "enduragent-synth-r",
            date: "",
            name: "",
            source: "fit-upload",
            pairedEventKey: null,
            purpose: "",
          },
        ],
      },
      current: {
        events: [
          event(1, "enduragent-synth-old"),
          event(2, "enduragent-synth-k"),
          event(3, "enduragent-seed-calendar"),
          event(4, "enduragent-synth-orphan"),
        ],
        activities: [activity("a1", "enduragent-seed-1"), activity("a2", "enduragent-synth-r")],
      },
      includeOrphans: false,
    });
    expect(plan.events.map((entry) => entry.id)).toEqual([2]);
    expect(plan.activities.map((entry) => entry.id)).toEqual(["a2"]);
    expect(plan.orphanEvents.map((entry) => entry.id)).toEqual([4]);
  });

  it("moves a scenario day off a day that already holds the athlete's own items", () => {
    const anchor = "1998-08-22";
    const occupied = new Set([addDays(anchor, -20), addDays(anchor, 1)]);
    const placed = placeScenarioDays(SCENARIO_DAYS, anchor, occupied);
    const dates = [...placed.values()];
    expect(new Set(dates).size).toBe(dates.length);
    expect(dates.some((date) => occupied.has(date))).toBe(false);
  });

  it("starts rides at the athlete's local wall-clock time", () => {
    const epoch = localTimeToEpochSeconds("1998-08-22", 7 * 60, "Etc/GMT-5");
    expect(new Date(epoch * 1_000).toISOString()).toBe("1998-08-22T02:00:00.000Z");
    expect(localDateOf(epoch * 1_000, "Etc/GMT-5")).toBe("1998-08-22");
    const late = localTimeToEpochSeconds("1998-08-22", 23 * 60 + 30, "America/Los_Angeles");
    expect(new Date(late * 1_000).toISOString()).toBe("1998-08-23T06:30:00.000Z");
  });

  it("refuses an app home too deep for the daemon's Unix socket", () => {
    expect(daemonSocketPathProblem("/tmp/home-live-0101-000000/h", "darwin")).toBeNull();
    const deep = `/tmp/${"d".repeat(90)}/h`;
    expect(daemonSocketPathProblem(deep, "darwin")).toContain("--home");
    expect(daemonSocketPathProblem(deep, "win32")).toBeNull();
  });
});
