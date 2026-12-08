import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { workoutSeconds } from "@enduragent/kernel/trainer";
import {
  hasCanonicalWorkoutIdentities,
  parseNormalizedWorkoutSet,
  parseWorkoutBytes,
  type NormalizedWorkout,
  type WorkoutParserLimits,
  type WorkoutSourceFormat,
} from "../src/workout-import/index.js";
import { normalizedWorkoutToExecutable } from "../src/trainer/normalized-workout.js";

const limits: WorkoutParserLimits = {
  candidates: 50,
  segmentsPerWorkout: 5_000,
  durationSeconds: 86_400,
  diagnostics: 100,
  diagnosticChars: 240,
  titleChars: 200,
  purposeChars: 500,
};

function sha(text: string): string {
  return createHash("sha256").update(new TextEncoder().encode(text)).digest("hex");
}

function parse(sourceFormat: WorkoutSourceFormat, text: string) {
  return parseWorkoutBytes({
    bytes: new TextEncoder().encode(text),
    sourceFormat,
    sourceSha256: sha(text),
    limits,
  });
}

function zwo(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<workout_file>
  <name>Cue builder</name>
  <sportType>bike</sportType>
  <workout>
${body}
  </workout>
</workout_file>`;
}

function onlyWorkout(text: string): NormalizedWorkout {
  const [workout] = parse("zwo", text).workouts;
  if (workout === undefined) throw new Error("expected one workout");
  return workout;
}

const cued = zwo(`
    <textevent timeoffset="620" message="Top-level cue in the steady block"/>
    <Warmup Duration="300" PowerLow="0.4" PowerHigh="0.7">
      <textevent timeoffset="0" message="Easy   spin to start"/>
      <gameplayevent timeoffset="10" type="tutorial"/>
    </Warmup>
    <SteadyState Duration="600" Power="0.8">
      <TextEvent TimeOffset="30" message="Settle into tempo"/>
      <textevent distoffset="400" message="Distance only"/>
      <textevent timeoffset="600" message="Past the block end"/>
    </SteadyState>
    <IntervalsT Repeat="3" OnDuration="60" OffDuration="30" OnPower="1.2" OffPower="0.5">
      <textevent timeoffset="0" message="First rep"/>
      <textevent timeoffset="100" message="Second rep, ten seconds in"/>
    </IntervalsT>
    <FreeRide Duration="120" FlatRoad="1"/>
    <FreeRide Duration="60" FlatRoad="0"/>
    <Cooldown Duration="300" PowerLow="0.6" PowerHigh="0.4"/>`);

describe("ZWO parsing for the trainer", () => {
  it("keeps text events in the segment and second they belong to", () => {
    const workout = onlyWorkout(cued);
    const cues = workout.segments.map((segment) => segment.cues ?? []);

    expect(cues[0]).toEqual([{ offsetSeconds: 0, text: "Easy spin to start" }]);
    expect(cues[1]).toEqual([
      { offsetSeconds: 30, text: "Settle into tempo" },
      { offsetSeconds: 320, text: "Top-level cue in the steady block" },
    ]);
    expect(cues.slice(2, 8)).toEqual([
      [{ offsetSeconds: 0, text: "First rep" }],
      [],
      [{ offsetSeconds: 10, text: "Second rep, ten seconds in" }],
      [],
      [],
      [],
    ]);
    expect(workout.segments.slice(8).every((segment) => segment.cues === undefined)).toBe(true);
    expect(parse("zwo", cued).diagnostics).toEqual(["Ignored text events: 2"]);
  });

  it("marks warmup, cooldown, interval reps, descending ramps and flat-road free rides", () => {
    const segments = onlyWorkout(cued).segments;

    expect(segments.map((segment) => [segment.kind, segment.intent, segment.repeat])).toEqual([
      ["ramp", "warmup", undefined],
      ["steady", undefined, undefined],
      ["steady", "work", { group: 1, rep: 1, reps: 3 }],
      ["steady", "recovery", { group: 1, rep: 1, reps: 3 }],
      ["steady", "work", { group: 1, rep: 2, reps: 3 }],
      ["steady", "recovery", { group: 1, rep: 2, reps: 3 }],
      ["steady", "work", { group: 1, rep: 3, reps: 3 }],
      ["steady", "recovery", { group: 1, rep: 3, reps: 3 }],
      ["free_ride", undefined, undefined],
      ["free_ride", undefined, undefined],
      ["ramp", "cooldown", undefined],
    ]);
    expect(segments[0]?.descending).toBeUndefined();
    expect(segments[10]).toMatchObject({
      descending: true,
      power: { kind: "ftp_fraction_range", low: 0.4, high: 0.6 },
    });
    expect(segments[8]?.slopePercent).toBe(0);
    expect(segments[9]).not.toHaveProperty("slopePercent");
  });

  it("keeps canonical ids and leaves cue-free files unchanged in shape", () => {
    const text = zwo(`<SteadyState Duration="600" Power="0.8"/>`);
    const set = parse("zwo", text);

    expect(hasCanonicalWorkoutIdentities(set, sha(text))).toBe(true);
    expect(hasCanonicalWorkoutIdentities(parse("zwo", cued), sha(cued))).toBe(true);
    expect(Object.keys(set.workouts[0]?.segments[0] ?? {}).sort()).toEqual([
      "kind",
      "power",
      "seconds",
      "segmentId",
    ]);
    expect(set.diagnostics).toEqual([]);
  });

  it("bounds the number and length of kept cues", () => {
    const many = Array.from(
      { length: 520 },
      (_, index) => `<textevent timeoffset="${index}" message="Cue ${index}"/>`,
    ).join("");
    const long = `<textevent timeoffset="0" message="${"x".repeat(400)}"/>`;
    const set = parse(
      "zwo",
      zwo(`<SteadyState Duration="600" Power="0.8">${long}${many}</SteadyState>`),
    );
    const cues = set.workouts[0]?.segments[0]?.cues ?? [];

    expect(cues).toHaveLength(500);
    expect(cues[0]?.text).toBe("x".repeat(200));
    expect(set.diagnostics).toEqual(["Ignored text events: 21"]);
  });

  it("records the direction of a falling MRC ramp", () => {
    const mrc = [
      "[COURSE HEADER]",
      "MINUTES PERCENT",
      "[END COURSE HEADER]",
      "[COURSE DATA]",
      "0 80",
      "10 50",
      "10 60",
      "20 60",
      "[END COURSE DATA]",
    ].join("\n");
    const segments = parse("mrc", mrc).workouts[0]?.segments ?? [];

    expect(segments.map((segment) => [segment.kind, segment.descending])).toEqual([
      ["ramp", true],
      ["steady", undefined],
    ]);
  });
});

describe("normalized workout schema", () => {
  const base = {
    schemaVersion: 1,
    setId: "set",
    sourceFormat: "zwo",
    parserVersion: "cycling-workout-v1",
    selectedWorkoutId: null,
    diagnostics: [],
  } as const;
  const workout = (segment: Record<string, unknown>) => ({
    ...base,
    workouts: [
      {
        workoutId: "w",
        title: "Stored",
        sport: "cycling",
        durationSeconds: 600,
        purpose: null,
        segments: [{ segmentId: "s", seconds: 600, ...segment }],
      },
    ],
  });
  const steady = { kind: "steady", power: { kind: "ftp_fraction_range", low: 0.8, high: 0.8 } };

  it("still accepts a set stored before the trainer fields existed", () => {
    expect(() => parseNormalizedWorkoutSet(workout(steady), limits)).not.toThrow();
  });

  it("rejects trainer fields on the wrong segment kind or outside the segment", () => {
    expect(() =>
      parseNormalizedWorkoutSet(workout({ ...steady, descending: true }), limits),
    ).toThrow();
    expect(() =>
      parseNormalizedWorkoutSet(workout({ ...steady, slopePercent: 0 }), limits),
    ).toThrow();
    expect(() =>
      parseNormalizedWorkoutSet(
        workout({ ...steady, cues: [{ offsetSeconds: 600, text: "late" }] }),
        limits,
      ),
    ).toThrow();
    expect(() =>
      parseNormalizedWorkoutSet(
        workout({ ...steady, repeat: { group: 1, rep: 3, reps: 2 } }),
        limits,
      ),
    ).toThrow();
  });
});

describe("normalizedWorkoutToExecutable", () => {
  it("runs a ZWO file with its cues, reps, descending cooldown and flat-road free ride", () => {
    const executable = normalizedWorkoutToExecutable(onlyWorkout(cued));

    expect(executable.title).toBe("Cue builder");
    expect(workoutSeconds(executable)).toBe(300 + 600 + 270 + 120 + 60 + 300);
    expect(executable.steps[0]).toEqual({
      seconds: 300,
      intent: "warmup",
      target: { kind: "ramp", unit: "ftp_fraction", from: 0.4, to: 0.7 },
      cadenceRpm: null,
      label: null,
      cues: [{ offsetSeconds: 0, text: "Easy spin to start" }],
      repeat: null,
    });
    expect(executable.steps[2]).toMatchObject({
      intent: "work",
      target: { kind: "steady", unit: "ftp_fraction", low: 1.2, high: 1.2 },
      repeat: { group: 1, rep: 1, reps: 3 },
    });
    expect(executable.steps.slice(8).map((step) => [step.intent, step.target])).toEqual([
      ["steady", { kind: "free_ride", slopePercent: 0 }],
      ["steady", { kind: "free_ride", slopePercent: null }],
      ["cooldown", { kind: "ramp", unit: "ftp_fraction", from: 0.6, to: 0.4 }],
    ]);
  });

  it("maps MRC percent and ERG watt ranges with cadence", () => {
    const mrc = [
      "[COURSE HEADER]",
      "MINUTES PERCENT",
      "[END COURSE HEADER]",
      "[COURSE DATA]",
      "0 80",
      "10 50",
      "[END COURSE DATA]",
    ].join("\n");
    const erg = [
      "[COURSE HEADER]",
      "MINUTES WATTS",
      "[END COURSE HEADER]",
      "[COURSE DATA]",
      "0 240 90",
      "5 240 90",
      "[END COURSE DATA]",
    ].join("\n");
    const [mrcWorkout] = parse("mrc", mrc).workouts;
    const [ergWorkout] = parse("erg", erg).workouts;
    if (mrcWorkout === undefined || ergWorkout === undefined) throw new Error("expected workouts");

    expect(normalizedWorkoutToExecutable(mrcWorkout).steps[0]?.target).toEqual({
      kind: "ramp",
      unit: "ftp_fraction",
      from: 0.8,
      to: 0.5,
    });
    expect(normalizedWorkoutToExecutable(ergWorkout).steps[0]).toMatchObject({
      target: { kind: "steady", unit: "watts", low: 240, high: 240 },
      cadenceRpm: { low: 90, high: 90 },
    });
  });
});
