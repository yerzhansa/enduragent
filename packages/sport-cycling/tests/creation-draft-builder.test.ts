import { createHash } from "node:crypto";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  addCivilDays,
  dateKeyFromText,
  inclusiveCivilDays,
  weekdayForDateKey,
} from "@enduragent/kernel/planning";
import { describe, expect, it } from "vitest";
import type { CreationBuildInput, CreationWeek } from "../src/creation-build-input.js";
import { buildCreationDraft, pickedStart } from "../src/creation-draft-builder.js";
import type { CreationLimitRule } from "../src/creation-limits.js";
import { workoutContent } from "../src/workout-steps.js";
import { allWorkouts, built, v2Input } from "./helpers/creation-build-input.js";

const FLEXIBLE: CreationWeek = {
  mode: "flexible",
  weeklyHoursLimit: 6,
  longestWorkoutHours: 2,
  baseline: "regular",
};

function fixedWeek(usableWeekdays: number[], weeklyHoursLimit = 6, longestWorkoutHours = 2) {
  return {
    mode: "fixed",
    weeklyHoursLimit,
    longestWorkoutHours,
    usableWeekdays,
    baseline: "regular",
  } satisfies CreationWeek;
}

function input(changes: Partial<CreationBuildInput> = {}): CreationBuildInput {
  return v2Input({
    today: "1998-08-24",
    goal: { kind: "focus", focus: "general", weeks: 4 },
    week: FLEXIBLE,
    ...changes,
  });
}

function withRules(rules: CreationLimitRule[], changes: Partial<CreationBuildInput> = {}) {
  return input({ ...changes, limits: { rules } });
}

function eventDate(weeks: number) {
  const digits = String(addCivilDays(dateKeyFromText("1998-08-24"), weeks * 7 - 1));
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

describe("creation draft builder", () => {
  it("applies weekday caps alongside the tighter duration restriction", () => {
    const week = fixedWeek([1, 3, 5]);
    const after = built(withRules([{ kind: "weekday-duration", day: 3, minutes: 20 }], { week }));
    expect(after.weeks[0]?.workouts.map(({ date, minutes }) => [date, minutes])).toEqual([
      ["1998-08-24", 90],
      ["1998-08-26", 20],
      ["1998-08-28", 100],
    ]);
    expect(after.weeks[0]?.notes).toEqual([
      "Endurance ride limited to 20 minutes by your confirmed limits.",
    ]);
    const capped = withRules(
      [
        { kind: "weekday-duration", day: 3, minutes: 20 },
        { kind: "max-duration", minutes: 15 },
      ],
      { week },
    );
    expect(built(capped).weeks[0]?.workouts.map(({ minutes }) => minutes)).toEqual([15, 15, 15]);
  });

  it("removes unavailable weekdays and includes both time-off boundaries", () => {
    const workouts = allWorkouts(
      built(
        withRules(
          [
            { kind: "weekday-unavailable", day: 3 },
            { kind: "time-off", start: "1998-08-28", end: "1998-08-31" },
          ],
          { week: fixedWeek([1, 3, 5]) },
        ),
      ),
    );
    expect(workouts.map(({ date }) => date)).toContain("1998-08-24");
    expect(workouts.map(({ date }) => date)).toContain("1998-09-04");
    for (const workout of workouts) {
      expect(weekdayForDateKey(dateKeyFromText(workout.date ?? ""))).not.toBe(3);
      const date = workout.date ?? "";
      expect(date < "1998-08-28" || date > "1998-08-31").toBe(true);
    }
  });

  it("softens hard training to endurance only on the confirmed weekday", () => {
    const week = fixedWeek([1, 3, 5]);
    expect(
      built(withRules([{ kind: "hard-weekday", day: 1 }], { week })).weeks[0]?.workouts[0],
    ).toMatchObject({ kind: "endurance", name: "Endurance ride" });
    expect(
      built(withRules([{ kind: "hard-weekday", day: 3 }], { week })).weeks[0]?.workouts[0],
    ).toMatchObject({ kind: "hard" });
    expect(
      built(withRules([{ kind: "hard-weekday", day: 3 }, { kind: "no-hard-training" }], { week }))
        .weeks[0]?.workouts[0],
    ).toMatchObject({ kind: "easy" });
  });

  it("respects commitments in a flexible pool and retains a full week off", () => {
    const draft = built(
      withRules([
        { kind: "weekday-duration", day: 1, minutes: 20 },
        { kind: "hard-weekday", day: 2 },
        { kind: "time-off", start: "1998-08-31", end: "1998-09-06" },
      ]),
    );
    expect(draft.weeks[0]?.workouts.map(({ minutes }) => minutes)).toEqual([20, 20, 20]);
    expect(draft.weeks[0]?.workouts[0]).toMatchObject({ kind: "endurance", date: null });
    expect(draft.weeks[1]?.workouts).toEqual([]);
    expect(draft.weeks[2]?.workouts).toHaveLength(3);
  });

  it.each([1, 4, 5, 24, 25])(
    "builds the %i-week Event boundary and retains the Goal date",
    (weeks) => {
      const goal = { kind: "event", name: "Autumn ride", date: eventDate(weeks) } as const;
      const draft = built(input({ goal }));
      expect(draft.computedWeeks).toBe(weeks);
      expect(draft.weeks).toHaveLength(weeks > 24 ? 12 : weeks);
      expect(draft.spanKind).toBe(
        weeks <= 4 ? "Short block" : weeks > 24 ? "Base Plan" : "Event preparation",
      );
      expect(draft.goal).toEqual(goal);
      expect(allWorkouts(draft).filter((workout) => workout.pinned)).toEqual(
        weeks > 24 ? [] : [expect.objectContaining({ kind: "event", date: eventDate(weeks) })],
      );
    },
  );

  it.each([4, 8, 12, 16] as const)("builds %i seven-day Fitness weeks", (weeks) => {
    const draft = built(input({ goal: { kind: "focus", focus: "general", weeks } }));
    expect(draft.spanKind).toBe("Fitness Plan");
    expect(draft.weeks).toHaveLength(weeks);
    for (const week of draft.weeks)
      expect(inclusiveCivilDays(dateKeyFromText(week.start), dateKeyFromText(week.end))).toBe(7);
  });

  it.each([
    [6, 3],
    [6.01, 4],
    [8, 4],
    [8.01, 5],
  ])(
    "uses %i hours for a flexible pool of %i, hard first and the long ride third",
    (hours, count) => {
      const draft = built(input({ week: { ...FLEXIBLE, weeklyHoursLimit: hours } }));
      expect(draft.weeks[0]?.workouts.slice(0, 3).map((workout) => workout.name)).toEqual([
        "Controlled effort",
        "Endurance ride",
        "Long ride",
      ]);
      expect(
        draft.weeks.every(
          (week) =>
            week.workouts.length === count &&
            week.workouts.every((workout) => workout.date === null),
        ),
      ).toBe(true);
      for (const week of draft.weeks)
        expect(
          week.workouts.reduce((sum, workout) => sum + workout.minutes, 0),
        ).toBeLessThanOrEqual(hours * 60);
    },
  );

  it("keeps a fixed week to its usable weekdays from the first day of the week or a picked start", () => {
    const week = fixedWeek([2, 4, 7], 10);
    const draft = built(input({ week }));
    expect(draft.start).toBe("1998-08-24");
    expect(draft.weeks.every((plan) => plan.workouts.length === 3)).toBe(true);
    for (const workout of allWorkouts(draft)) {
      expect(workout.date).not.toBeNull();
      expect([2, 4, 7]).toContain(weekdayForDateKey(dateKeyFromText(workout.date ?? "")) || 7);
    }
    expect(built(input({ week, overrides: { start: "1998-09-01" } })).start).toBe("1998-09-01");
    expect(built(input({ week, overrides: { start: "1998-08-01" } })).start).toBe("1998-08-29");
  });

  it("keeps a picked weekday when the Draft is built after the picked day", () => {
    const draft = built(input({ today: "1998-09-08", overrides: { start: "1998-09-07" } }));
    expect(draft.start).toBe("1998-09-14");
    expect(draft.weeks.map((week) => week.start)).toEqual([
      "1998-09-14",
      "1998-09-21",
      "1998-09-28",
      "1998-10-05",
    ]);
    expect(pickedStart("1998-09-07", "1998-09-07", null)).toBe("1998-09-07");
    expect(pickedStart("1998-09-07", "1998-09-14", null)).toBe("1998-09-14");
    expect(pickedStart("1998-09-07", "1998-09-15", null)).toBe("1998-09-21");
    expect(pickedStart("1998-09-07", "1998-09-08", "1998-09-20")).toBe("1998-09-14");
  });

  it("starts today when a passed pick moved by whole weeks would land after the event", () => {
    expect(pickedStart("1998-09-07", "1998-09-08", "1998-09-10")).toBe("1998-09-08");
    const draft = built(
      input({
        today: "1998-09-08",
        goal: { kind: "event", name: "Synthetic Gran Fondo", date: "1998-09-10" },
        overrides: { start: "1998-09-07" },
      }),
    );
    expect(draft.start).toBe("1998-09-08");
    expect(draft.weeks[0]?.workouts.some((workout) => workout.date === "1998-09-10")).toBe(true);
  });

  it.each([
    ["Monday", "1998-08-31", [2, 4, 6]],
    ["Sunday", "1998-08-30", [2, 4, 6]],
    ["Saturday", "1998-08-29", [1, 3, 5]],
  ] as const)(
    "starts a picked %s exactly, so each Training Week begins on that day",
    (_weekday, date, usableWeekdays) => {
      const draft = built(
        input({ week: fixedWeek([...usableWeekdays], 10), overrides: { start: date } }),
      );
      expect(draft.start).toBe(date);
      expect(draft.weeks.map((week) => week.start)).toEqual(
        [0, 7, 14, 21].map((days) => {
          const digits = String(addCivilDays(dateKeyFromText(date), days));
          return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
        }),
      );
      expect(draft.weeks[0]?.workouts.map((workout) => workout.date)).not.toContain(date);
      expect(draft.weeks[0]?.workouts).toHaveLength(3);
    },
  );

  it("moves a picked start by whole weeks past weeks with no day to train", () => {
    const overrides = { start: "1998-08-31" };
    expect(
      built(
        withRules([{ kind: "time-off", start: "1998-08-31", end: "1998-09-06" }], { overrides }),
      ).start,
    ).toBe("1998-09-07");
    const draft = built(
      withRules([{ kind: "time-off", start: "1998-08-31", end: "1998-09-02" }], { overrides }),
    );
    expect(draft.start).toBe("1998-08-31");
    expect(draft.weeks[0]?.workouts.map((workout) => workout.date)).toEqual([null, null, null]);
  });

  it("caps each Workout and weekly totals", () => {
    const draft = built(
      input({ week: { ...FLEXIBLE, weeklyHoursLimit: 1, longestWorkoutHours: 0.5 } }),
    );
    for (const week of draft.weeks) {
      expect(week.workouts.length).toBeGreaterThan(0);
      expect(week.workouts.every((workout) => workout.minutes <= 30)).toBe(true);
      expect(week.workouts.reduce((sum, workout) => sum + workout.minutes, 0)).toBeLessThanOrEqual(
        60,
      );
    }
    expect(
      built(input({ week: fixedWeek([1]) })).weeks.every((week) => week.workouts.length === 1),
    ).toBe(true);
  });

  it("applies no-hard and duration restrictions through their inclusive end date", () => {
    const draft = built(withRules([{ kind: "no-hard-training", end: "1998-08-30" }]));
    expect(draft.weeks[0]?.workouts[0]).toMatchObject({ name: "Easy ride", kind: "easy" });
    expect(draft.weeks[0]?.notes).toContain(
      "Hard training replaced with an easy ride under the confirmed restriction.",
    );
    expect(draft.weeks[1]?.workouts[0]).toMatchObject({ name: "Controlled effort", kind: "hard" });
    const capped = built(withRules([{ kind: "max-duration", minutes: 15, end: "1998-08-30" }]));
    expect(capped.weeks[0]?.workouts.map((workout) => workout.minutes)).toEqual([15, 15, 15]);
    expect(capped.weeks[1]?.workouts.map((workout) => workout.minutes)).toEqual(
      built(input()).weeks[1]?.workouts.map((workout) => workout.minutes),
    );
  });

  it("keeps a first week that has a day after no-training ends, and rides only after it, in each mode", () => {
    const value = withRules([{ kind: "no-training", end: "1998-08-26" }]);
    expect(built(value).start).toBe("1998-08-24");
    const fixed = { ...value, week: fixedWeek([1, 3, 5]) };
    const draft = built(fixed);
    expect(draft.start).toBe("1998-08-24");
    expect(draft.weeks[0]?.workouts.map((workout) => workout.date)).toEqual(["1998-08-28"]);
    expect(built({ ...fixed, overrides: { start: "1998-08-25" } }).start).toBe("1998-08-25");
    expect(built({ ...fixed, overrides: { start: "1998-08-31" } }).start).toBe("1998-08-31");
  });

  it("searches exactly 370 dates from the earliest start", () => {
    const overrides = { start: "1998-08-31" };
    expect(
      built(withRules([{ kind: "no-training", end: "1999-09-03" }], { overrides })).start,
    ).toBe("1999-08-30");
    expect(
      buildCreationDraft(withRules([{ kind: "no-training", end: "1999-09-04" }], { overrides })),
    ).toEqual({
      kind: "no-workouts",
      explanation:
        "No Workouts fit anywhere in this Plan under your confirmed limits. Edit those limits to continue.",
    });
    expect(buildCreationDraft(input({ week: fixedWeek([]) })).kind).toBe("no-workouts");
  });

  it.each(["fixed", "flexible"] as const)(
    "retains empty %s weeks until the duration restriction ends mid-Plan",
    (mode) => {
      const draft = built(
        withRules([{ kind: "max-duration", minutes: 0, end: "1998-09-06" }], {
          week: mode === "fixed" ? fixedWeek([1, 3, 5]) : FLEXIBLE,
        }),
      );
      expect(draft.start).toBe("1998-08-24");
      expect(draft.weeks.map((week) => week.workouts.length)).toEqual([0, 0, 3, 3]);
      for (const week of draft.weeks.slice(0, 2))
        expect(week.notes).toContain("Confirmed limits leave no Workouts in this week.");
    },
  );

  it("rejects an entirely empty Plan without constructing a Draft", () => {
    expect(buildCreationDraft(withRules([{ kind: "no-training" }]))).toEqual({
      kind: "no-workouts",
      explanation:
        "No Workouts fit anywhere in this Plan under your confirmed limits. Edit those limits to continue.",
    });
    expect(
      buildCreationDraft(
        input({ goal: { kind: "event", name: "Autumn ride", date: "1998-08-23" } }),
      ),
    ).toEqual({
      kind: "no-workouts",
      explanation: "Choose an event date on or after the Plan start.",
    });
  });

  it.each(["fixed", "flexible"] as const)(
    "pins the Event before %s templates even on an unusable weekday",
    (mode) => {
      const draft = built(
        input({
          goal: { kind: "event", name: "Autumn ride", date: "1998-08-25" },
          week:
            mode === "fixed"
              ? fixedWeek([1], 1.5)
              : { ...FLEXIBLE, weeklyHoursLimit: 1.5, longestWorkoutHours: 2 },
        }),
      );
      const event = { date: "1998-08-25", kind: "event", minutes: 60, pinned: true };
      expect(draft.weeks[0]?.workouts).toMatchObject(
        mode === "fixed"
          ? [{ date: "1998-08-24", minutes: 30 }, event]
          : [event, { date: null, minutes: 30 }],
      );
    },
  );

  it("lists a week's fixed-day rows in date order up to the pinned Event, and none after it", () => {
    const draft = built(
      input({
        goal: { kind: "event", name: "Autumn ride", date: "1998-08-28" },
        week: fixedWeek([1, 3, 5, 6], 6, 3),
      }),
    );
    expect(draft.weeks[0]?.workouts.map(({ date, kind }) => [date, kind])).toEqual([
      ["1998-08-24", "hard"],
      ["1998-08-26", "easy"],
      ["1998-08-28", "event"],
    ]);
  });

  it("lists a flexible week's dated rows first and keeps undated rows in pool order", () => {
    const draft = built(
      input({ goal: { kind: "event", name: "Autumn ride", date: "1998-08-28" } }),
    );
    expect(draft.weeks[0]?.workouts.map(({ date, kind }) => [date, kind])).toEqual([
      ["1998-08-28", "event"],
      [null, "hard"],
      [null, "easy"],
    ]);
  });

  it("uses civil weeks across leap day and rejects sub-minute capacity", () => {
    expect(built(input({ today: "2000-02-28" })).weeks[0]).toMatchObject({
      start: "2000-02-28",
      end: "2000-03-05",
    });
    expect(
      buildCreationDraft(
        input({
          today: "2000-02-28",
          week: { ...FLEXIBLE, weeklyHoursLimit: 0.01, longestWorkoutHours: 0.01 },
        }),
      ).kind,
    ).toBe("no-workouts");
  });

  it("is deterministic, keeps input unchanged, hashes canonical snapshots and invents no power", () => {
    const value = withRules([{ kind: "weekday-unavailable", day: 7 }]);
    const original = structuredClone(value);
    const first = built(value);
    const second = built(value);
    expect(first).toEqual(second);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(value).toEqual(original);
    const { inputFingerprint: _input, outputFingerprint, ...snapshot } = first;
    expect(outputFingerprint).toBe(
      createHash("sha256").update(canonicalJson(snapshot)).digest("hex"),
    );
    expect(first.notes.join(" ")).not.toContain("not been applied");
    for (const workout of allWorkouts(first))
      expect(workout).toMatchObject({
        power: null,
        guidance: "Use comfortable perceived effort or your known heart-rate guidance",
      });
    expect(JSON.stringify(first)).not.toMatch(/"(watts?|powerWatts|ftpWatts|cadence)"/u);
  });

  it("gives every non-event workout its steps as % of FTP", () => {
    const draft = built(
      input({
        week: { ...FLEXIBLE, weeklyHoursLimit: 10 },
        goal: { kind: "event", name: "Local ride", date: eventDate(4) },
      }),
    );
    const workouts = allWorkouts(draft);
    expect(new Set(workouts.map((workout) => workout.kind))).toEqual(
      new Set(["hard", "endurance", "long", "easy", "event"]),
    );
    for (const workout of workouts) {
      if (workout.kind === "event") expect(workout).not.toHaveProperty("content");
      else expect(workout.content).toEqual(workoutContent(workout.kind, workout.minutes));
    }
    expect(workouts.find((workout) => workout.kind === "hard")?.content).toMatchObject({
      zone: "sweet-spot",
      why: "sustained-power",
    });
  });

  it("keeps content in step with minutes shortened by confirmed limits", () => {
    const workouts = allWorkouts(built(input({ week: { ...FLEXIBLE, longestWorkoutHours: 0.5 } })));
    expect(workouts.every((workout) => workout.minutes <= 30)).toBe(true);
    for (const workout of workouts) {
      expect(workout.content).toEqual(workoutContent(workout.kind, workout.minutes));
    }
  });
});
