import { addCivilDays, dateKeyFromText, weekdayForDateKey } from "@enduragent/kernel/planning";
import { describe, expect, it } from "vitest";
import type { CreationLimitRule } from "../src/creation-limits.js";
import { buildCreationDraft, type CreationDraft } from "../src/creation-draft-builder.js";
import { allWorkouts, built, v2Input, weekMinutes } from "./helpers/creation-build-input.js";

const WEDNESDAY = 3;

function withRules(rules: CreationLimitRule[], changes: Parameters<typeof v2Input>[0] = {}) {
  return built(v2Input({ ...changes, limits: { rules } }));
}

function weekday(date: string | null): number {
  return date === null ? 0 : weekdayForDateKey(dateKeyFromText(date)) || 7;
}

function on(draft: CreationDraft, date: string) {
  return allWorkouts(draft).filter((workout) => workout.date === date);
}

function hardCount(week: CreationDraft["weeks"][number], name?: string): number {
  return week.workouts.filter(
    (workout) =>
      (workout.kind === "hard" || workout.kind === "ftp-test") &&
      (name === undefined || workout.name === name),
  ).length;
}

describe("fixed-ride Athlete Rule", () => {
  const plain = built(v2Input());

  it.each(["easy", "hard"] as const)(
    "pins a %s group ride on its weekday every week inside the weekly cap",
    (effort) => {
      const draft = withRules([{ kind: "fixed-ride", day: WEDNESDAY, minutes: 90, effort }]);
      draft.weeks.forEach((week, index) => {
        const rides = week.workouts.filter((workout) => workout.name === "Group ride");
        expect(rides).toEqual([
          expect.objectContaining({
            kind: effort === "easy" ? "endurance" : "hard",
            minutes: 90,
            pinned: true,
          }),
        ]);
        expect(weekday(rides[0].date)).toBe(WEDNESDAY);
        expect(weekMinutes(week)).toBeLessThanOrEqual(weekMinutes(plain.weeks[index]));
      });
    },
  );

  it("counts a hard group ride as one of the week's hard sessions", () => {
    const draft = withRules([{ kind: "fixed-ride", day: WEDNESDAY, minutes: 90, effort: "hard" }]);
    draft.weeks.forEach((week, index) => {
      const planned = hardCount(plain.weeks[index]);
      expect(hardCount(week, "Controlled effort")).toBe(Math.max(0, planned - 1));
      expect(hardCount(week, "Group ride")).toBe(1);
    });
  });

  it("dates the group ride in a Flexible week and keeps it in the pool", () => {
    const draft = withRules([{ kind: "fixed-ride", day: WEDNESDAY, minutes: 90, effort: "easy" }], {
      week: { mode: "flexible", weeklyHoursLimit: 7, longestWorkoutHours: 3, baseline: "regular" },
    });
    for (const week of draft.weeks) {
      expect(week.workouts).toHaveLength(4);
      expect(week.workouts.filter((workout) => workout.date !== null)).toEqual([
        expect.objectContaining({ name: "Group ride", pinned: true }),
      ]);
    }
  });

  it("lets the strictest Athlete Rule shape the group ride", () => {
    const draft = withRules([
      { kind: "fixed-ride", day: WEDNESDAY, minutes: 90, effort: "hard" },
      { kind: "time-off", start: "1998-12-09", end: "1998-12-09" },
      { kind: "date-duration", date: "1998-12-16", minutes: 45 },
      { kind: "no-hard-training", start: "1998-12-23", end: "1998-12-23" },
    ]);
    expect(on(draft, "1998-12-09")).toEqual([]);
    expect(draft.weeks[0].notes).toContain("Group ride skipped under your confirmed limits.");
    expect(on(draft, "1998-12-16")).toEqual([
      expect.objectContaining({ name: "Group ride", kind: "hard", minutes: 45 }),
    ]);
    expect(on(draft, "1998-12-23")).toEqual([
      expect.objectContaining({ name: "Group ride", kind: "easy", minutes: 90 }),
    ]);
  });

  it("places one group ride per weekday, up to seven workouts a week", () => {
    const rules = [1, 2, 3, 4, 5, 6, 7, 3].map((day): CreationLimitRule => ({
      kind: "fixed-ride",
      day,
      minutes: 30,
      effort: "easy",
    }));
    const draft = withRules(rules, {
      week: { ...v2Input().week, weeklyHoursLimit: 10, longestWorkoutHours: 3 },
    });
    expect(Math.max(...draft.weeks.map((week) => week.workouts.length))).toBe(7);
    for (const week of draft.weeks) {
      expect(new Set(week.workouts.map((workout) => workout.date)).size).toBe(week.workouts.length);
    }
  });

  it("keeps an FTP test off the days next to a hard group ride", () => {
    for (const day of [1, 2, 3, 4, 5, 6, 7]) {
      const draft = withRules([{ kind: "fixed-ride", day, minutes: 60, effort: "hard" }], {
        overrides: { ftp: { kind: "test-first" } },
      });
      const test = allWorkouts(draft).find((workout) => workout.kind === "ftp-test");
      const rides = allWorkouts(draft).flatMap((workout) =>
        workout.name === "Group ride" && workout.date !== null
          ? [dateKeyFromText(workout.date)]
          : [],
      );
      const testKey = dateKeyFromText(test?.date ?? "");
      expect(rides).not.toContain(addCivilDays(testKey, -1));
      expect(rides).not.toContain(addCivilDays(testKey, 1));
    }
  });
});

describe("date and restriction Athlete Rules", () => {
  it("caps one date with date-duration", () => {
    const draft = withRules([{ kind: "date-duration", date: "1998-12-13", minutes: 60 }]);
    expect(on(draft, "1998-12-13")).toEqual([expect.objectContaining({ minutes: 60 })]);
    expect(draft.weeks[0].workouts.some((workout) => workout.minutes > 60)).toBe(true);
    expect(on(draft, "1998-12-20")).toEqual([
      expect.objectContaining({ name: "Long ride", minutes: 155 }),
    ]);
  });

  it("applies the strictest of overlapping restrictions", () => {
    const draft = withRules([
      { kind: "max-duration", minutes: 90, start: "1998-12-07", end: "1998-12-27" },
      { kind: "max-duration", minutes: 45, start: "1998-12-14", end: "1998-12-20" },
      { kind: "no-training", start: "1998-12-14", end: "1998-12-16" },
      { kind: "hard-weekday", day: 2 },
      { kind: "no-hard-training", start: "1998-12-21", end: "1998-12-27" },
    ]);
    const [first, second, third] = draft.weeks;
    expect(first.workouts.every((workout) => workout.minutes <= 90)).toBe(true);
    expect(first.workouts.some((workout) => workout.minutes > 45)).toBe(true);
    expect(on(draft, "1998-12-15")).toEqual([]);
    expect(second.workouts.length).toBeGreaterThan(0);
    expect(second.workouts.every((workout) => workout.minutes <= 45)).toBe(true);
    expect(on(draft, "1998-12-08")).toEqual([
      expect.objectContaining({ name: "Endurance ride", kind: "endurance" }),
    ]);
    expect(on(draft, "1998-12-22")).toEqual([
      expect.objectContaining({ name: "Easy ride", kind: "easy" }),
    ]);
    expect(third.workouts.every((workout) => workout.kind !== "hard")).toBe(true);
  });
});

describe("overrides", () => {
  it("caps hard sessions with maxHardSessionsPerWeek", () => {
    const plain = built(v2Input());
    expect(Math.max(...plain.weeks.map((week) => hardCount(week)))).toBe(2);
    const capped = built(v2Input({ overrides: { maxHardSessionsPerWeek: 1 } }));
    expect(capped.weeks.map((week) => hardCount(week))).toEqual(
      plain.weeks.map((week) => Math.min(1, hardCount(week))),
    );
    const withRide = withRules(
      [{ kind: "fixed-ride", day: WEDNESDAY, minutes: 60, effort: "hard" }],
      {
        overrides: { maxHardSessionsPerWeek: 1 },
      },
    );
    expect(withRide.weeks.map((week) => hardCount(week, "Controlled effort"))).toEqual(
      withRide.weeks.map(() => 0),
    );
  });

  it.each([
    [undefined, 248],
    [{ kind: "intervals-ftp" }, 248],
    [{ kind: "typed", watts: 260 }, 260],
    [{ kind: "eftp", watts: 231 }, 231],
    [{ kind: "by-feel" }, null],
    [{ kind: "test-first" }, null],
  ] as const)("resolves the FTP override %j to %s", (ftp, watts) => {
    const draft = built(v2Input({ overrides: ftp === undefined ? {} : { ftp } }));
    expect(draft.ftp).toBe(watts);
    expect(allWorkouts(draft).some((workout) => workout.kind === "ftp-test")).toBe(
      ftp?.kind === "test-first",
    );
  });

  it("starts on overrides.start, moving a past date forward by whole weeks", () => {
    expect(built(v2Input({ overrides: { start: "1998-12-10" } })).start).toBe("1998-12-10");
    expect(built(v2Input({ overrides: { start: "1998-11-30" } })).start).toBe("1998-12-07");
  });
});

describe("ADR-0092 start default", () => {
  it.each([
    ["a Saturday, Monday region", "1998-12-05", 1, "1998-12-07"],
    ["the first day itself", "1998-12-07", 1, "1998-12-07"],
    ["a Wednesday, Sunday region", "1998-12-09", 7, "1998-12-13"],
    ["a Sunday, Sunday region", "1998-12-13", 7, "1998-12-13"],
  ] as const)("starts on the next first day from %s", (_name, today, firstDay, start) => {
    const draft = built(v2Input({ today, firstDay }));
    expect(draft.start).toBe(start);
    for (const week of draft.weeks) {
      expect(weekday(week.start)).toBe(firstDay);
      expect(week.end).toBe(
        `${addCivilDays(dateKeyFromText(week.start), 6)}`.replace(
          /(\d{4})(\d{2})(\d{2})/u,
          "$1-$2-$3",
        ),
      );
      for (const workout of week.workouts) {
        expect(
          workout.date !== null && workout.date >= week.start && workout.date <= week.end,
        ).toBe(true);
      }
    }
  });

  it("starts today when the event comes before the next first day", () => {
    const draft = built(
      v2Input({ goal: { kind: "event", name: "Club race", date: "1998-12-06" } }),
    );
    expect(draft.start).toBe("1998-12-05");
    expect(allWorkouts(draft).at(-1)).toMatchObject({ kind: "event", date: "1998-12-06" });
  });

  it("moves the start a whole week when the first week has no usable day", () => {
    const draft = withRules([{ kind: "no-training", end: "1998-12-13" }]);
    expect(draft.start).toBe("1998-12-14");
  });
});

describe("v2 fingerprints", () => {
  it("hash the canonical input, the builder and today", () => {
    const base = built(v2Input());
    expect(built(v2Input()).inputFingerprint).toBe(base.inputFingerprint);
    expect(built({ ...v2Input(), fingerprintSource: { other: true } }).inputFingerprint).not.toBe(
      base.inputFingerprint,
    );
    expect(built(v2Input({ today: "1998-12-06" })).inputFingerprint).not.toBe(
      base.inputFingerprint,
    );
  });

  it("reports no-workouts when the rules leave nothing to ride", () => {
    expect(buildCreationDraft(v2Input({ limits: { rules: [{ kind: "no-training" }] } }))).toEqual({
      kind: "no-workouts",
      explanation:
        "No Workouts fit anywhere in this Plan under your confirmed limits. Edit those limits to continue.",
    });
  });
});
