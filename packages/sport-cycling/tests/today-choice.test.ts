import { describe, expect, it } from "vitest";
import type { CreationLimitRule } from "../src/creation-limits.js";
import { readTodayChoice } from "../src/today-choice.js";
import { built, v2Input } from "./helpers/creation-build-input.js";

const availability = { mode: "flexible", weeklyHoursLimit: 6, longestWorkoutHours: 2 } as const;

function draftUnder(rules: CreationLimitRule[]) {
  return built(
    v2Input({
      today: "1998-08-24",
      goal: { kind: "focus", focus: "general", weeks: 4 },
      week: { ...availability, baseline: "regular" },
      limits: { rules },
    }),
  );
}

function choice(rules: CreationLimitRule[], date: number) {
  return readTodayChoice({
    draft: draftUnder(rules),
    answers: { availability, rules },
    todayDateKey: date,
  });
}

describe("confirmed commitments in daily choice", () => {
  it.each([
    { kind: "weekday-unavailable", day: 3 },
    { kind: "time-off", start: "1998-08-25", end: "1998-08-27" },
  ] satisfies CreationLimitRule[])("blocks all choices on an unavailable $kind day", (rule) => {
    expect(choice([rule], 19980826)).toMatchObject({
      eligible: [],
      reason: "Today is unavailable under your confirmed limits.",
    });
    expect(choice([rule], 19980828)?.eligible.length).toBeGreaterThan(0);
  });

  it("respects both inclusive time-off boundaries within a partly available week", () => {
    const rules: CreationLimitRule[] = [
      { kind: "time-off", start: "1998-08-25", end: "1998-08-27" },
    ];
    for (const date of [19980825, 19980826, 19980827]) {
      expect(choice(rules, date)?.eligible).toEqual([]);
    }
    for (const date of [19980824, 19980828]) {
      expect(choice(rules, date)?.eligible.length).toBeGreaterThan(0);
    }
  });

  it("filters hard Workouts and duration using confirmed weekday limits", () => {
    expect(
      choice([{ kind: "hard-weekday", day: 3 }], 19980826)?.eligible.every(
        (workout) => workout.kind !== "hard",
      ),
    ).toBe(true);
    const limited = choice([{ kind: "weekday-duration", day: 3, minutes: 45 }], 19980826);
    expect(limited?.eligible.length).toBeGreaterThan(0);
    expect(limited?.eligible.every((workout) => workout.minutes <= 45)).toBe(true);
    const draft = draftUnder([]);
    expect(draft.weeks[0]?.workouts.map((workout) => [workout.kind, workout.minutes])).toEqual([
      ["hard", 90],
      ["endurance", 100],
      ["long", 100],
    ]);
    const result = readTodayChoice({
      draft,
      todayDateKey: 19980826,
      answers: {
        availability,
        rules: [
          { kind: "weekday-duration", day: 3, minutes: 90 },
          { kind: "hard-weekday", day: 3 },
        ],
      },
    });
    expect(
      result?.blocked.some((workout) => workout.reason === "Today is limited to 90 minutes."),
    ).toBe(true);
    expect(result?.blocked.some((workout) => workout.reason === "No hard training today.")).toBe(
      true,
    );
  });
});
