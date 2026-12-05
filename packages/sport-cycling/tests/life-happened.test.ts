import { describe, expect, it } from "vitest";
import type { CreationDraft } from "../src/creation-draft-builder.js";
import {
  applyTodayChange,
  keepEasyWindow,
  restoreAfterKeepEasy,
  shortensToday,
} from "../src/life-happened.js";
import { applyScheduleIntent, type SupportingEventRules } from "../src/plan-change.js";
import {
  workoutContent,
  workoutLoad,
  type WorkoutBlock,
  type WorkoutContent,
  type WorkoutStep,
} from "../src/workout-steps.js";

type Workout = CreationDraft["weeks"][number]["workouts"][number];

const todayDateKey = 19980824;

function ride(id: string, kind: Workout["kind"], date: string | null, minutes: number): Workout {
  return {
    id,
    name: kind === "hard" ? "Controlled effort" : "Endurance ride",
    kind,
    date,
    minutes,
    pinned: false,
    guidance: "Use perceived effort",
    power: null,
  };
}

function fixture(mode: "fixed" | "flexible" = "fixed"): CreationDraft {
  return {
    kind: "draft",
    goal: { kind: "event", name: "Autumn ride", date: "1998-09-13" },
    mode,
    start: "1998-08-17",
    end: "1998-09-13",
    spanKind: "Event preparation",
    computedWeeks: 4,
    weeks: [
      {
        number: 1,
        start: "1998-08-17",
        end: "1998-08-23",
        notes: [],
        workouts: [ride("w1-hard", "hard", "1998-08-18", 60)],
      },
      {
        number: 2,
        start: "1998-08-24",
        end: "1998-08-30",
        notes: [],
        workouts: [
          ride("today", "hard", "1998-08-24", 90),
          ride("w2-hard", "hard", "1998-08-26", 60),
          ride("w2-long", "long", "1998-08-29", 120),
        ],
      },
      {
        number: 3,
        start: "1998-08-31",
        end: "1998-09-06",
        notes: [],
        workouts: [
          ride("w3-hard", "hard", "1998-08-31", 60),
          ride("w3-late-hard", "hard", "1998-09-02", 60),
        ],
      },
      {
        number: 4,
        start: "1998-09-07",
        end: "1998-09-13",
        notes: [],
        workouts: [ride("w4-hard", "hard", "1998-09-08", 60)],
      },
    ],
    notes: [],
    guidance: "Use perceived effort",
    ftp: null,
    builderId: "cycling-creation-draft",
    builderVersion: "1",
    inputFingerprint: "0".repeat(64),
    outputFingerprint: "0".repeat(64),
  };
}

function find(draft: CreationDraft, id: string): Workout | undefined {
  return draft.weeks.flatMap((week) => week.workouts).find((workout) => workout.id === id);
}

const rules: SupportingEventRules = {
  availability: {
    mode: "fixed",
    usableWeekdays: [1, 2, 3, 4, 5, 6, 7],
    longestWorkoutHours: 3,
    weeklyHoursLimit: 10,
  },
  restriction: { kind: "none" },
  commitments: { kind: "none" },
};

describe("Life happened today", () => {
  it("offers a shorter ride only when today's ride is longer than 45 minutes and not an FTP test", () => {
    expect(shortensToday({ kind: "hard", minutes: 46 })).toBe(true);
    expect(shortensToday({ kind: "hard", minutes: 45 })).toBe(false);
    expect(shortensToday({ kind: "endurance", minutes: 30 })).toBe(false);
    expect(shortensToday({ kind: "ftp-test", minutes: 60 })).toBe(false);
  });

  it("shortens only today's ride to 45 minutes", () => {
    const draft = fixture();
    const original = find(draft, "today")!;
    const result = applyTodayChange({
      draft,
      original,
      change: { kind: "date-duration", minutes: 45 },
      todayDateKey,
    });
    expect(result.diff.map((row) => row.workoutId)).toEqual(["today"]);
    expect(result.diff[0].after).toMatchObject({ date: "1998-08-24", minutes: 45, kind: "hard" });
    expect(find(result.after, "w2-hard")).toEqual(find(draft, "w2-hard"));
  });

  it("turns today into a rest day in a Fixed Plan and moves nothing", () => {
    const draft = fixture("fixed");
    const result = applyTodayChange({
      draft,
      original: find(draft, "today")!,
      change: { kind: "time-off" },
      todayDateKey,
    });
    expect(result.diff).toEqual([expect.objectContaining({ workoutId: "today", after: null })]);
    expect(find(result.after, "today")).toBeUndefined();
  });

  it("sends today's ride back to the pool in a Flexible Plan", () => {
    const draft = fixture("flexible");
    const result = applyTodayChange({
      draft,
      original: find(draft, "today")!,
      change: { kind: "time-off" },
      todayDateKey,
    });
    expect(result.diff.map((row) => row.workoutId)).toEqual(["today"]);
    expect(find(result.after, "today")).toMatchObject({ date: null, pinned: false, minutes: 90 });
  });

  it("puts the original ride back after a rest day", () => {
    const draft = fixture("fixed");
    const original = find(draft, "today")!;
    const rested = applyTodayChange({
      draft,
      original,
      change: { kind: "time-off" },
      todayDateKey,
    }).after;
    const restored = applyTodayChange({
      draft: rested,
      original,
      change: { kind: "original" },
      todayDateKey,
    });
    expect(restored.diff).toEqual([
      expect.objectContaining({ workoutId: "today", before: null, after: original }),
    ]);
    expect(restored.after.weeks[1].workouts.map((workout) => workout.id)).toEqual([
      "today",
      "w2-hard",
      "w2-long",
    ]);
  });

  it("puts the original ride back after a later option replaced an earlier one", () => {
    const draft = fixture("flexible");
    const original = find(draft, "today")!;
    const shortened = applyTodayChange({
      draft,
      original,
      change: { kind: "date-duration", minutes: 45 },
      todayDateKey,
    }).after;
    const pooled = applyTodayChange({
      draft: shortened,
      original: find(shortened, "today")!,
      change: { kind: "time-off" },
      todayDateKey,
    }).after;
    const restored = applyTodayChange({
      draft: pooled,
      original,
      change: { kind: "original" },
      todayDateKey,
    }).after;
    expect(find(restored, "today")).toEqual(original);
  });
});

function minutes(part: WorkoutStep["part"], length: number, percent: number): WorkoutStep {
  return { part, seconds: length * 60, target: { kind: "steady", percent } };
}

function content(blocks: WorkoutBlock[]): WorkoutContent {
  return {
    version: 1,
    zone: "sweet-spot",
    load: workoutLoad(blocks),
    why: "sustained-power",
    blocks,
  };
}

function withContent(draft: CreationDraft, id: string, steps: WorkoutContent): Workout {
  const workout = find(draft, id)!;
  workout.minutes = steps.blocks.reduce(
    (sum, block) =>
      sum +
      (block.kind === "step"
        ? block.step.seconds
        : block.times * (block.steps[0].seconds + block.steps[1].seconds)) /
        60,
    0,
  );
  workout.content = steps;
  return workout;
}

function shortened(draft: CreationDraft, original: Workout) {
  return applyTodayChange({
    draft,
    original,
    change: { kind: "date-duration", minutes: 45 },
    todayDateKey,
  });
}

const CLIMBING = content([
  { kind: "step", step: minutes("warm-up", 10, 55) },
  { kind: "repeat", times: 2, steps: [minutes("interval", 30, 91), minutes("recovery", 3, 50)] },
  { kind: "step", step: minutes("cool-down", 14, 45) },
]);

describe("Only 45 min today", () => {
  it("keeps a Climbing workout's two long sets and Undo restores it exactly", () => {
    const draft = fixture();
    const original = withContent(draft, "today", CLIMBING);
    const snapshot = JSON.stringify(original);
    const short = shortened(draft, original);
    const blocks: WorkoutBlock[] = [
      { kind: "step", step: minutes("warm-up", 5, 55) },
      {
        kind: "repeat",
        times: 2,
        steps: [minutes("interval", 14, 91), minutes("recovery", 3, 50)],
      },
      { kind: "step", step: minutes("cool-down", 6, 45) },
    ];
    expect(find(short.after, "today")).toEqual({
      ...original,
      minutes: 45,
      content: { ...CLIMBING, load: workoutLoad(blocks), blocks },
    });
    const undone = applyTodayChange({
      draft: short.after,
      original: JSON.parse(snapshot),
      change: { kind: "original" },
      todayDateKey,
    });
    expect(JSON.stringify(find(undone.after, "today"))).toBe(snapshot);
  });

  it("keeps the standard three sets of a 60-minute hard ride", () => {
    const draft = fixture();
    const original = withContent(draft, "today", workoutContent("hard", 60)!);
    const after = find(shortened(draft, original).after, "today")!;
    expect(after.content?.blocks).toEqual([
      {
        kind: "step",
        step: { ...minutes("warm-up", 7, 0), target: { kind: "range", low: 45, high: 65 } },
      },
      {
        kind: "repeat",
        times: 3,
        steps: [
          { ...minutes("interval", 7, 0), target: { kind: "range", low: 88, high: 94 } },
          minutes("recovery", 3, 50),
        ],
      },
      { kind: "step", step: minutes("cool-down", 8, 45) },
    ]);
  });

  it("drops sets when their recoveries alone would not fit in 45 minutes", () => {
    const draft = fixture();
    const original = withContent(
      draft,
      "today",
      content([
        { kind: "step", step: minutes("warm-up", 10, 55) },
        {
          kind: "repeat",
          times: 15,
          steps: [minutes("interval", 1, 120), minutes("recovery", 3, 50)],
        },
        { kind: "step", step: minutes("cool-down", 10, 45) },
      ]),
    );
    expect(find(shortened(draft, original).after, "today")?.content?.blocks).toEqual([
      { kind: "step", step: minutes("warm-up", 6, 55) },
      {
        kind: "repeat",
        times: 9,
        steps: [minutes("interval", 1, 120), minutes("recovery", 3, 50)],
      },
      { kind: "step", step: minutes("cool-down", 3, 45) },
    ]);
  });

  it("builds a standard 45-minute ride for a workout stored without steps", () => {
    const draft = fixture();
    const after = find(shortened(draft, find(draft, "today")!).after, "today");
    expect(after?.content).toEqual(workoutContent("hard", 45));
  });
});

describe("Keep it easy until I feel better", () => {
  it("covers tomorrow and the six days after it", () => {
    expect(keepEasyWindow(todayDateKey)).toEqual({ start: "1998-08-25", end: "1998-08-31" });
  });

  it("turns only hard rides inside the window into easy rides", () => {
    const result = applyScheduleIntent({
      draft: fixture(),
      intent: { kind: "no-hard-training", ...keepEasyWindow(todayDateKey) },
      todayDateKey,
      rules,
    });
    expect(result.diff.map((row) => row.workoutId)).toEqual(["w2-hard", "w3-hard"]);
    expect(result.diff.every((row) => row.after?.kind === "easy")).toBe(true);
    expect(find(result.after, "today")?.kind).toBe("hard");
    expect(find(result.after, "w3-late-hard")?.kind).toBe("hard");
    expect(find(result.after, "w2-long")?.kind).toBe("long");
  });

  it("brings back the untouched hard rides after the end day when the athlete feels better", () => {
    const draft = fixture();
    const keepEasy = applyScheduleIntent({
      draft,
      intent: { kind: "no-hard-training", ...keepEasyWindow(todayDateKey) },
      todayDateKey,
      rules,
    });
    const restored = restoreAfterKeepEasy({
      draft: keepEasy.after,
      keepEasy: keepEasy.diff,
      end: "1998-08-26",
      completedWorkoutIds: new Set(),
    });
    expect(restored.diff.map((row) => row.workoutId)).toEqual(["w3-hard"]);
    expect(find(restored.after, "w3-hard")).toEqual(find(draft, "w3-hard"));
    expect(find(restored.after, "w2-hard")?.kind).toBe("easy");
  });

  it("leaves a ride the athlete changed after Keep it easy started", () => {
    const keepEasy = applyScheduleIntent({
      draft: fixture(),
      intent: { kind: "no-hard-training", ...keepEasyWindow(todayDateKey) },
      todayDateKey,
      rules,
    });
    const edited = structuredClone(keepEasy.after);
    find(edited, "w3-hard")!.minutes = 30;
    const restored = restoreAfterKeepEasy({
      draft: edited,
      keepEasy: keepEasy.diff,
      end: "1998-08-24",
      completedWorkoutIds: new Set(),
    });
    expect(restored.diff.map((row) => row.workoutId)).toEqual(["w2-hard"]);
    expect(find(restored.after, "w3-hard")?.minutes).toBe(30);
  });
});
