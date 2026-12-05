import { describe, expect, it } from "vitest";
import type { PlanningReadModel } from "@enduragent/coach-contract";
import type { WellnessDay } from "@enduragent/kernel/reference/schemas";
import {
  TRAINING_CONTEXT_MAX_CHARS,
  TrainingContextTimeoutError,
  createTrainingContextCache,
  loadTrainingContextBlock,
  loadTrainingContextFacts,
  type TrainingContextInput,
} from "../src/agent/training-context.js";
import type {
  AthleteDataReaderPort,
  PlannedWorkoutRow,
  PlanningReadPort,
} from "../src/host-ports.js";

const TODAY = "1998-07-06";
const CYCLING_TYPES = ["Ride", "VirtualRide"];
const GUIDANCE =
  "Fetch activities, wellness or the calendar only for dates or detail not shown here. " +
  "Treat a single HRV or resting-HR value as one signal, not a verdict; weigh the athlete's reported feel at least as much.";

const athlete = {
  id: "a1",
  name: "Synthetic Athlete",
  icuFtp: 250,
  icuLthr: 152,
  icuMaxHr: 185,
  icuRestingHr: 47,
  icuWeight: 70,
  sportSettings: [{ types: ["Ride"], ftp: 250, lthr: 152, maxHr: 185 }],
};

const day = (values: Partial<WellnessDay> & { id: string }): WellnessDay => ({
  weight: null,
  restingHR: null,
  hrv: null,
  sleepSecs: null,
  sleepQuality: null,
  ...values,
});

const wellness: WellnessDay[] = [
  day({ id: "1998-06-29", fitness: 50, fatigue: 48 }),
  day({ id: "1998-07-01", hrv: 60, sleepSecs: 28_800, restingHR: 50 }),
  day({ id: "1998-07-02", hrv: 60, sleepSecs: 28_800, restingHR: 50 }),
  day({ id: "1998-07-03", hrv: 60, sleepSecs: 28_800, restingHR: 50 }),
  day({ id: "1998-07-04", hrv: 66, sleepSecs: 28_800, restingHR: 45 }),
  day({ id: "1998-07-05", hrv: 66, sleepSecs: 29_000, restingHR: 45 }),
  day({ id: "1998-07-06", fitness: 52, fatigue: 60, hrv: 66, sleepSecs: 28_600, restingHR: 45 }),
];

const epoch = (iso: string): number => Date.parse(iso) / 1_000;

const storeActivity = (values: {
  id: string;
  localDate: string;
  start: string;
  sport: string;
  subSport: string | null;
  movingSeconds: number | null;
  isTransition?: boolean;
}) => ({
  id: values.id,
  workoutId: `w-${values.id}`,
  sessionSequence: 0,
  isMultisport: false,
  sport: values.sport,
  subSport: values.subSport,
  isTransition: values.isTransition ?? false,
  startEpochSeconds: epoch(values.start),
  timezoneOffsetSeconds: 0,
  localDate: values.localDate,
  elapsedSeconds: values.movingSeconds,
  timerSeconds: values.movingSeconds,
  movingSeconds: values.movingSeconds,
  distanceMeters: null,
});

const activities = [
  storeActivity({
    id: "s2",
    localDate: "1998-07-04",
    start: "1998-07-04T17:00:00Z",
    sport: "running",
    subSport: "generic",
    movingSeconds: 2_700,
  }),
  storeActivity({
    id: "s1",
    localDate: "1998-06-23",
    start: "1998-06-23T07:00:00Z",
    sport: "cycling",
    subSport: "road",
    movingSeconds: 5_400,
  }),
  storeActivity({
    id: "s4",
    localDate: "1998-07-04",
    start: "1998-07-04T16:00:00Z",
    sport: "transition",
    subSport: null,
    movingSeconds: 120,
    isTransition: true,
  }),
  storeActivity({
    id: "s3",
    localDate: "1998-07-04",
    start: "1998-07-04T07:00:00Z",
    sport: "cycling",
    subSport: "indoor_cycling",
    movingSeconds: 3_600,
  }),
  storeActivity({
    id: "s0",
    localDate: "1998-06-22",
    start: "1998-06-22T07:00:00Z",
    sport: "cycling",
    subSport: "road",
    movingSeconds: 3_600,
  }),
];

const activityLoads = new Map([
  ["s1", 72.6],
  ["s3", 48],
  ["s0", 60],
]);

const planWorkouts: PlannedWorkoutRow[] = [
  { id: "pw-2", dateKey: 19_980_707, name: "Endurance ride", durationSeconds: 7_200 },
  { id: "pw-1", dateKey: 19_980_706, name: "Sweet spot 3x15", durationSeconds: 4_500 },
  { id: "pw-3", dateKey: 19_980_710, name: "Club race", durationSeconds: null },
];

const readyPlan = (overrides: { name?: string; goal?: string } = {}): PlanningReadModel => ({
  schemaVersion: 1,
  status: "ready",
  asOfDateKey: 19_980_706,
  plan: {
    id: "plan-1",
    name: overrides.name ?? "Base build",
    goal: overrides.goal ?? "Finish a hilly century",
    lifecycle: "active",
    startDateKey: 19_980_615,
    targetDateKey: 19_980_920,
    currentWeek: 4,
    totalWeeks: 14,
    phase: "Base",
    weekStartDateKey: 19_980_706,
    weekEndDateKey: 19_980_712,
    workouts: [],
    todayWorkout: null,
    navigation: { destination: "plan", focus: "active-plan", entityId: null },
  },
});

const noPlan: PlanningReadModel = {
  schemaVersion: 1,
  status: "no-plan",
  asOfDateKey: 19_980_706,
  plan: null,
};

const unavailable = async () => ({
  ok: false as const,
  error: "store_read_unavailable" as const,
  message: "no snapshot",
});

function reader(overrides: Partial<AthleteDataReaderPort> = {}): AthleteDataReaderPort {
  return {
    getAthlete: unavailable,
    listWellness: unavailable,
    listActivities: unavailable,
    getActivity: unavailable,
    getStreams: unavailable,
    listCalendar: unavailable,
    freshness: () => undefined,
    ...overrides,
  };
}

function fullReader(overrides: Partial<AthleteDataReaderPort> = {}): AthleteDataReaderPort {
  return reader({
    getAthlete: async () => ({ ok: true, value: structuredClone(athlete) }),
    listWellness: async () => ({ ok: true, value: structuredClone(wellness) }),
    listActivities: async () => ({ ok: true, value: structuredClone(activities) }),
    listActivityLoads: async () => new Map(activityLoads),
    ...overrides,
  });
}

const planning = (
  model: PlanningReadModel = readyPlan(),
  workouts: readonly PlannedWorkoutRow[] = planWorkouts,
): PlanningReadPort => ({
  getPlanningReadModel: async () => structuredClone(model),
  listPlanWorkouts: async () => structuredClone(workouts),
});

function input(overrides: Partial<TrainingContextInput> = {}): TrainingContextInput {
  return {
    reader: fullReader(),
    planning: planning(),
    today: TODAY,
    sportTypes: CYCLING_TYPES,
    ...overrides,
  };
}

const FULL_BLOCK = [
  "# Training context (last 14 days, as of 1998-07-06)",
  "",
  "Plan: Base build · Training Week 4 of 14 (1998-07-06 to 1998-07-12) · phase Base",
  "Goal: Finish a hilly century · target day 1998-09-20",
  "Profile: FTP 250 W · LTHR 152 bpm · max HR 185 bpm · resting HR 47 bpm · weight 70 kg",
  "Today (1998-07-06): Fitness 52 · Fatigue 60 · Form -8",
  "7 days ago (1998-06-29): Fitness 50 · Fatigue 48 · Form +2",
  "Wellness 1998-07-06: Fitness 52 · Fatigue 60 · Form -8 · resting HR 45 bpm · HRV 66 · sleep 7h57",
  "Wellness direction (newest 3 days vs the 3 before): HRV up · sleep steady · resting HR down",
  "Completed activities (oldest first):",
  "- 1998-06-23 · cycling · 1h30 · load 73 · road",
  "- 1998-07-04 · cycling · 1h00 · load 48 · indoor_cycling",
  "- 1998-07-04 · running · 0h45",
  "Planned workouts (next 7 days):",
  "- 1998-07-06 · Sweet spot 3x15 · 1h15",
  "- 1998-07-07 · Endurance ride · 2h00",
  "- 1998-07-10 · Club race",
  GUIDANCE,
].join("\n");

describe("loadTrainingContextBlock", () => {
  it("renders the plan, profile, load, wellness, activities and planned workouts in order", async () => {
    expect(await loadTrainingContextBlock(input())).toBe(FULL_BLOCK);
  });

  it("asks for the last 14 days of history and the Plan's next 7 days", async () => {
    const requested: Record<string, object> = {};
    await loadTrainingContextBlock(
      input({
        reader: fullReader({
          listWellness: async (range) => {
            requested.wellness = range;
            return { ok: true, value: [] };
          },
          listActivities: async (range) => {
            requested.activities = range;
            return { ok: true, value: [] };
          },
          listActivityLoads: async (range) => {
            requested.loads = range;
            return new Map();
          },
        }),
        planning: {
          getPlanningReadModel: async () => readyPlan(),
          listPlanWorkouts: async (range) => {
            requested.planned = range;
            return [];
          },
        },
      }),
    );
    expect(requested).toEqual({
      wellness: { start: "1998-06-23", end: "1998-07-06" },
      activities: { start: "1998-06-23", end: "1998-07-06" },
      loads: { start: "1998-06-23", end: "1998-07-06" },
      planned: { startDateKey: 19_980_706, endDateKey: 19_980_712 },
    });
  });

  it("keeps the activity lines without load when the load read fails", async () => {
    const errors: unknown[] = [];
    const failure = new Error("load read failed");
    const block = await loadTrainingContextBlock(
      input({
        reader: fullReader({
          listActivityLoads: async () => {
            throw failure;
          },
        }),
        onError: (error) => errors.push(error),
      }),
    );
    expect(errors).toEqual([failure]);
    expect(block).toContain(
      "Completed activities (oldest first):\n- 1998-06-23 · cycling · 1h30 · road\n",
    );
  });

  it("renders platform activity rows with their load and race type", async () => {
    const block = await loadTrainingContextBlock(
      input({
        reader: fullReader({
          listActivities: async () => ({
            ok: true,
            value: [
              {
                id: "p2",
                startDateLocal: "1998-07-05T07:30:00",
                type: "Ride",
                movingTime: 5_400,
                icuTrainingLoad: 88.4,
                subType: "RACE",
              },
              {
                id: "p1",
                startDateLocal: "1998-07-05T06:00:00",
                type: "Run",
                movingTime: 1_800,
                icuTrainingLoad: 30,
                subType: "NONE",
              },
            ],
          }),
        }),
      }),
    );
    expect(block).toContain(
      "Completed activities (oldest first):\n- 1998-07-05 · Run · 0h30 · load 30\n- 1998-07-05 · Ride · 1h30 · load 88 · RACE\n",
    );
  });

  it("says there is no Plan when the athlete has none", async () => {
    const block = await loadTrainingContextBlock(input({ planning: planning(noPlan) }));
    expect(block).toContain("\n\nPlan: none\nProfile:");
    expect(block).not.toContain("Goal:");
  });

  it("leaves out each part whose read is missing", async () => {
    const withoutPlanning = await loadTrainingContextBlock(input({ planning: undefined }));
    expect(withoutPlanning).not.toContain("Plan:");
    expect(withoutPlanning).toContain("Profile:");

    const planOnly = await loadTrainingContextBlock(input({ reader: undefined }));
    expect(planOnly).toBe(
      [
        "# Training context (last 14 days, as of 1998-07-06)",
        "",
        "Plan: Base build · Training Week 4 of 14 (1998-07-06 to 1998-07-12) · phase Base",
        "Goal: Finish a hilly century · target day 1998-09-20",
        "Planned workouts (next 7 days):",
        "- 1998-07-06 · Sweet spot 3x15 · 1h15",
        "- 1998-07-07 · Endurance ride · 2h00",
        "- 1998-07-10 · Club race",
        GUIDANCE,
      ].join("\n"),
    );

    const storeOnly = await loadTrainingContextBlock(
      input({
        reader: fullReader({ getAthlete: unavailable }),
        planning: { getPlanningReadModel: async () => readyPlan() },
      }),
    );
    expect(storeOnly).not.toContain("Planned workouts");
    expect(storeOnly).not.toContain("Profile:");
    expect(storeOnly).toContain("Completed activities (oldest first):");

    const noHistory = await loadTrainingContextBlock(
      input({ reader: fullReader({ listActivities: unavailable, listWellness: unavailable }) }),
    );
    expect(noHistory).not.toContain("Completed activities");
    expect(noHistory).not.toContain("Fitness");
    expect(noHistory).not.toContain("Wellness");
    expect(noHistory).toContain("Planned workouts (next 7 days):");
  });

  it("says none when the reads succeed with no activities or planned workouts", async () => {
    const block = await loadTrainingContextBlock(
      input({
        planning: planning(noPlan, []),
        reader: reader({ listActivities: async () => ({ ok: true, value: [] }) }),
      }),
    );
    expect(block).toBe(
      [
        "# Training context (last 14 days, as of 1998-07-06)",
        "",
        "Plan: none",
        "Completed activities (oldest first): none",
        "Planned workouts (next 7 days): none",
        GUIDANCE,
      ].join("\n"),
    );
  });

  it("returns undefined when every read is missing", async () => {
    expect(
      await loadTrainingContextBlock(input({ reader: undefined, planning: undefined })),
    ).toBeUndefined();
    expect(
      await loadTrainingContextBlock(input({ reader: reader(), planning: undefined })),
    ).toBeUndefined();
    expect(
      await loadTrainingContextBlock(
        input({
          reader: reader({ listWellness: async () => ({ ok: true, value: [] }) }),
          planning: undefined,
        }),
      ),
    ).toBeUndefined();
  });

  it("reports a thrown read and still renders the other parts", async () => {
    const errors: unknown[] = [];
    const failure = new Error("profile read failed");
    const block = await loadTrainingContextBlock(
      input({
        reader: fullReader({
          getAthlete: async () => {
            throw failure;
          },
        }),
        planning: {
          getPlanningReadModel: async () => {
            throw failure;
          },
        },
        onError: (error) => errors.push(error),
      }),
    );
    expect(errors).toEqual([failure, failure]);
    expect(block).not.toContain("Profile:");
    expect(block).not.toContain("Plan:");
    expect(block).toContain("Completed activities (oldest first):");
  });

  it("prints the reader's wellness fault sentence", async () => {
    const message =
      "Wellness data could not be read. This is a fault in reading it, not missing athlete data.";
    const block = await loadTrainingContextBlock(
      input({
        reader: fullReader({
          listWellness: async () => ({ ok: false, error: "wellness_unreadable", message }),
        }),
      }),
    );
    expect(block).toContain(`weight 70 kg\n${message}\nCompleted activities`);
  });

  it("names the day used when Fitness is missing on the exact day", async () => {
    const block = await loadTrainingContextBlock(
      input({
        reader: fullReader({
          listWellness: async () => ({
            ok: true,
            value: [
              day({ id: "1998-06-27", fitness: 40.25, fatigue: 30 }),
              day({ id: "1998-07-05", fitness: 45, fatigue: 50.5 }),
              day({ id: "1998-07-06", fitness: 46 }),
            ],
          }),
        }),
      }),
    );
    expect(block).toContain(
      "Today (1998-07-05, newest before 1998-07-06): Fitness 45 · Fatigue 50.5 · Form -5.5\n" +
        "7 days ago (1998-06-27, newest before 1998-06-29): Fitness 40.3 · Fatigue 30 · Form +10.3\n",
    );
  });

  it("shows one load line when both dates fall back to the same day", async () => {
    const block = await loadTrainingContextBlock(
      input({
        reader: fullReader({
          listWellness: async () => ({
            ok: true,
            value: [day({ id: "1998-06-25", fitness: 40, fatigue: 30 })],
          }),
        }),
      }),
    );
    expect(block).toContain(
      "Today (1998-06-25, newest before 1998-07-06): Fitness 40 · Fatigue 30 · Form +10\n",
    );
    expect(block).not.toContain("7 days ago");
  });

  it.each([
    { label: "steady under a 3% change", recent: [61, 61, 61], expected: "steady" },
    { label: "up at a 5% rise", recent: [63, 63, 63], expected: "up" },
    { label: "down at a 5% drop", recent: [57, 57, 57], expected: "down" },
    { label: "unknown with one recent point", recent: [66], expected: "unknown" },
  ])("marks HRV $label", async ({ recent, expected }) => {
    const earlier = ["1998-07-01", "1998-07-02", "1998-07-03"].map((id) => day({ id, hrv: 60 }));
    const newest = recent.map((hrv, index) => day({ id: `1998-07-0${6 - index}`, hrv }));
    const block = await loadTrainingContextBlock(
      input({
        reader: fullReader({
          listWellness: async () => ({ ok: true, value: [...earlier, ...newest] }),
        }),
      }),
    );
    expect(block).toContain(`HRV ${expected} · sleep unknown · resting HR unknown\n`);
  });

  it("ignores wellness from the seventh day back when judging direction", async () => {
    const values = [
      day({ id: "1998-06-30", restingHR: 80 }),
      day({ id: "1998-07-02", restingHR: 50 }),
      day({ id: "1998-07-03", restingHR: 50 }),
      day({ id: "1998-07-05", restingHR: 50 }),
      day({ id: "1998-07-06", restingHR: 50 }),
    ];
    const block = await loadTrainingContextBlock(
      input({ reader: fullReader({ listWellness: async () => ({ ok: true, value: values }) }) }),
    );
    expect(block).toContain("resting HR steady\n");
  });

  it("keeps free text on one line and clips it so the block stays under the cap", async () => {
    const goal = "Ride\nfar ".repeat(3_000);
    const block = await loadTrainingContextBlock(
      input({ planning: planning(readyPlan({ name: "Base\nbuild", goal })) }),
    );
    expect(block?.length).toBeLessThanOrEqual(TRAINING_CONTEXT_MAX_CHARS);
    expect(block).toContain("Plan: Base build · Training Week 4");
    const goalLine = block?.split("\n").find((line) => line.startsWith("Goal: "));
    expect(goalLine).toMatch(/^Goal: Ride far Ride far .*… · target day 1998-09-20$/u);
    expect(goalLine?.length).toBeLessThan(200);
  });

  it("drops the oldest activity lines first to fit the cap and says how many", async () => {
    const calendarDays = [
      "1998-06-23",
      "1998-06-24",
      "1998-06-25",
      "1998-06-26",
      "1998-06-27",
      "1998-06-28",
      "1998-06-29",
      "1998-06-30",
      "1998-07-01",
      "1998-07-02",
      "1998-07-03",
      "1998-07-04",
      "1998-07-05",
      "1998-07-06",
    ];
    const rows = calendarDays.flatMap((date, dayIndex) =>
      Array.from({ length: 20 }, (_, hour) => ({
        id: `r${dayIndex}-${hour}`,
        startDateLocal: `${date}T${String(hour).padStart(2, "0")}:00:00`,
        type: "VirtualRide",
        movingTime: 3_600,
        icuTrainingLoad: dayIndex * 20 + hour,
      })),
    );
    const expectedLines = calendarDays.flatMap((date, dayIndex) =>
      Array.from(
        { length: 20 },
        (_, hour) => `- ${date} · VirtualRide · 1h00 · load ${dayIndex * 20 + hour}`,
      ),
    );
    const block = await loadTrainingContextBlock(
      input({
        reader: fullReader({
          listActivities: async () => ({ ok: true, value: [...rows].reverse() }),
        }),
      }),
    );
    const text = block ?? "";
    expect(text.length).toBeLessThanOrEqual(TRAINING_CONTEXT_MAX_CHARS);
    expect(text.length).toBeGreaterThan(TRAINING_CONTEXT_MAX_CHARS - 60);
    const kept = text.split("\n").filter((line) => line.includes("VirtualRide"));
    const dropped = expectedLines.length - kept.length;
    expect(dropped).toBeGreaterThan(0);
    expect(kept).toEqual(expectedLines.slice(dropped));
    expect(text).toContain(
      `- 1998-07-10 · Club race\n${dropped} lines left out to fit: oldest activities first, then furthest planned workouts.\n${GUIDANCE}`,
    );
  });

  it("drops the furthest planned workouts only after every activity line is gone", async () => {
    const planned: PlannedWorkoutRow[] = Array.from({ length: 7 * 30 }, (_, index) => ({
      id: `pw-${String(index).padStart(3, "0")}`,
      dateKey: 19_980_706 + Math.floor(index / 30),
      name: `Planned workout ${String(index).padStart(3, "0")} ${"steady aerobic riding ".repeat(5)}`,
      durationSeconds: 3_600,
    }));
    const block = await loadTrainingContextBlock(
      input({ planning: planning(readyPlan(), [...planned].reverse()) }),
    );
    const text = block ?? "";
    expect(text.length).toBeLessThanOrEqual(TRAINING_CONTEXT_MAX_CHARS);
    expect(text).not.toContain("Completed activities");
    const kept = text.split("\n").filter((line) => line.startsWith("- 1998-07-"));
    expect(kept.length).toBeGreaterThan(0);
    expect(kept[0]).toMatch(/^- 1998-07-06 · Planned workout 000 /u);
    const numbers = kept.map((line) => Number(/Planned workout (\d{3})/u.exec(line)?.[1]));
    expect(numbers).toEqual(planned.slice(0, kept.length).map((_, index) => index));
    expect(text).toContain(`\n${3 + planned.length - kept.length} lines left out to fit:`);
  });

  it("builds byte-identical blocks from the same data in any read order", async () => {
    const first = await loadTrainingContextBlock(input());
    const second = await loadTrainingContextBlock(
      input({
        reader: fullReader({
          listActivities: async () => ({ ok: true, value: structuredClone(activities).reverse() }),
          listActivityLoads: async () => new Map([...activityLoads].reverse()),
          listWellness: async () => ({ ok: true, value: structuredClone(wellness).reverse() }),
        }),
        planning: planning(readyPlan(), [...planWorkouts].reverse()),
      }),
    );
    expect(second).toBe(first);
  });

  it("changes the block when a synced activity changes", async () => {
    const edited = structuredClone(activities).map((row) =>
      row.id === "s1" ? { ...row, movingSeconds: 7_200 } : row,
    );
    const block = await loadTrainingContextBlock(
      input({ reader: fullReader({ listActivities: async () => ({ ok: true, value: edited }) }) }),
    );
    expect(block).not.toBe(FULL_BLOCK);
    expect(block).toContain("- 1998-06-23 · cycling · 2h00 · load 73 · road\n");
  });

  it("gives up on a slow read at the deadline and keeps the parts that arrived", async () => {
    const errors: unknown[] = [];
    const block = await loadTrainingContextBlock(
      input({
        reader: fullReader({ getAthlete: () => new Promise(() => undefined) }),
        planning: {
          getPlanningReadModel: async () => readyPlan(),
          listPlanWorkouts: () => new Promise(() => undefined),
        },
        timeoutMs: 20,
        onError: (error) => errors.push(error),
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(TrainingContextTimeoutError);
    expect(block).not.toContain("Planned workouts");
    expect(block).not.toContain("Profile:");
    expect(block).toContain("Plan: Base build");
    expect(block).toContain("Completed activities (oldest first):");
  });
});

describe("createTrainingContextCache", () => {
  it("returns the stored block unchanged for equal data and re-renders when an activity changes", async () => {
    let ageMs = 0;
    const freshReader = (rows: unknown[]) =>
      fullReader({
        listActivities: async () => {
          ageMs += 60_000;
          return {
            ok: true,
            value: structuredClone(rows),
            freshness: {
              capturedAt: "1998-07-06T06:00:00",
              ageMs,
              label: `${ageMs / 60_000} minutes`,
            },
          };
        },
      });
    const cache = createTrainingContextCache();
    const first = cache.render(
      await loadTrainingContextFacts(input({ reader: freshReader(activities) })),
    );
    const second = cache.render(
      await loadTrainingContextFacts(input({ reader: freshReader(activities) })),
    );
    const edited = activities.map((row) =>
      row.id === "s3" ? { ...row, subSport: "virtual_activity" } : row,
    );
    const third = cache.render(
      await loadTrainingContextFacts(input({ reader: freshReader(edited) })),
    );

    expect(first).toEqual({ text: FULL_BLOCK, changed: true });
    expect(second).toEqual({ text: FULL_BLOCK, changed: false });
    expect(third.changed).toBe(true);
    expect(third.text).toContain("- 1998-07-04 · cycling · 1h00 · load 48 · virtual_activity\n");
  });

  it("treats a wellness row whose only change is an unused field as unchanged", async () => {
    const stamped = (stamp: string) =>
      fullReader({
        listWellness: async () => ({
          ok: true,
          value: wellness.map((row) => ({ ...row, updated: stamp })),
        }),
      });
    const cache = createTrainingContextCache();
    const first = cache.render(
      await loadTrainingContextFacts(input({ reader: stamped("1998-07-06T05:00:00") })),
    );
    const second = cache.render(
      await loadTrainingContextFacts(input({ reader: stamped("1998-07-06T06:00:00") })),
    );
    expect(first).toEqual({ text: FULL_BLOCK, changed: true });
    expect(second).toEqual({ text: FULL_BLOCK, changed: false });
  });

  it("serves the same block through loadTrainingContextBlock", async () => {
    const cache = createTrainingContextCache();
    expect(await loadTrainingContextBlock({ ...input(), cache })).toBe(FULL_BLOCK);
    expect(await loadTrainingContextBlock({ ...input(), cache })).toBe(FULL_BLOCK);
  });
});
