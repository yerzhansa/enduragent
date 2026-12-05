import { canonicalJson } from "@enduragent/kernel/archive";
import { describe, expect, it } from "vitest";
import type { CreationFocus } from "../src/creation-build-input.js";
import {
  buildCreationDraft,
  type CreationDraft,
  type CreationDraftInput,
} from "../src/creation-draft-builder.js";
import {
  BOARD_WEEK,
  allWorkouts,
  built,
  intervalMinutes,
  v2Input,
  weekMinutes,
} from "./helpers/creation-build-input.js";

const FOCUSES: readonly CreationFocus[] = ["raise-ftp", "endurance", "climbing", "general"];
const BOARD_EVENT = { kind: "event", name: "Valley Gran Fondo", date: "1999-03-27" } as const;

function focusDraft(focus: CreationFocus, baseline = BOARD_WEEK.baseline) {
  return built(
    v2Input({ goal: { kind: "focus", focus, weeks: 8 }, week: { ...BOARD_WEEK, baseline } }),
  );
}

function phaseMix(draft: CreationDraft) {
  return draft.weeks.map((week) => ({
    phase: week.phase?.emphasis,
    easier: week.phase?.easier,
    kinds: week.workouts.map((workout) => workout.kind),
    intervals: week.workouts.flatMap(intervalMinutes),
  }));
}

function longRides(draft: CreationDraft): number[] {
  return draft.weeks.flatMap((week) =>
    week.phase?.easier === true
      ? []
      : week.workouts.flatMap((workout) => (workout.kind === "long" ? [workout.minutes] : [])),
  );
}

describe("v2 creation Draft goldens", () => {
  it.each(FOCUSES)("builds the %s focus Draft for the board's usual week", async (focus) => {
    await expect(`${canonicalJson(focusDraft(focus))}\n`).toMatchFileSnapshot(
      `goldens/creation-draft-focus-${focus}.json`,
    );
  });

  it("builds board 4's Draft", async () => {
    await expect(`${canonicalJson(built(v2Input({ goal: BOARD_EVENT })))}\n`).toMatchFileSnapshot(
      "goldens/creation-draft-board-4.json",
    );
  });
});

describe("board 4 parity", () => {
  const draft = built(v2Input({ goal: BOARD_EVENT }));
  const weekNumbers = (wanted: (week: CreationDraft["weeks"][number]) => boolean) =>
    draft.weeks.filter(wanted).map((week) => week.number);

  it("spans 16 weeks from the next Monday with 63 workouts and 94 h", () => {
    expect(draft.start).toBe("1998-12-07");
    expect(draft.weeks).toHaveLength(16);
    expect(allWorkouts(draft)).toHaveLength(63);
    expect(Math.round(allWorkouts(draft).reduce((sum, w) => sum + w.minutes, 0) / 60)).toBe(94);
    expect(draft.ftp).toBe(248);
  });

  it("draws Base, Build, Peak and the race week with easier weeks 4, 8 and 12", () => {
    expect(weekNumbers((week) => week.phase?.block === "base")).toEqual([1, 2, 3, 4]);
    expect(weekNumbers((week) => week.phase?.block === "build")).toEqual([
      5, 6, 7, 8, 9, 10, 11, 12, 13,
    ]);
    expect(weekNumbers((week) => week.phase?.block === "peak")).toEqual([14, 15]);
    expect(weekNumbers((week) => week.phase?.block === "taper")).toEqual([16]);
    expect(weekNumbers((week) => week.phase?.emphasis === "threshold")).toEqual([5, 6, 7, 8, 9]);
    expect(weekNumbers((week) => week.phase?.emphasis === "vo2max")).toEqual([10, 11, 12, 13]);
    expect(weekNumbers((week) => week.phase?.easier === true)).toEqual([4, 8, 12]);
    expect(draft.weeks.at(-1)?.workouts.at(-1)).toMatchObject({
      kind: "event",
      date: "1999-03-27",
    });
  });

  it("sizes the 16 bars like the board, tallest week at 56 px", () => {
    const minutes = draft.weeks.map(weekMinutes);
    const tallest = Math.max(...minutes);
    expect(minutes.map((value) => Math.round((value * 56) / tallest))).toEqual([
      49, 49, 49, 34, 53, 53, 53, 34, 53, 53, 53, 34, 53, 56, 54, 20,
    ]);
  });

  it.each([
    [0, ["1998-12-08", "1998-12-10", "1998-12-12", "1998-12-13"]],
    [1, ["1998-12-15", "1998-12-17", "1998-12-19", "1998-12-20"]],
  ] as const)("lays out week %i's workouts as the board does", (index, dates) => {
    const week = draft.weeks[index];
    expect(weekMinutes(week)).toBe(365);
    expect(week.workouts.map((workout) => [workout.date, workout.name, workout.minutes])).toEqual([
      [dates[0], "Controlled effort", 70],
      [dates[1], "Endurance ride", 70],
      [dates[2], "Endurance ride", 70],
      [dates[3], "Long ride", 155],
    ]);
    expect(intervalMinutes(week.workouts[0])).toEqual([13]);
    const watts = (percent: number) => Math.round((percent * 248) / 100);
    const sets = week.workouts[0].content?.blocks.find((block) => block.kind === "repeat");
    expect(sets?.kind === "repeat" && sets.times).toBe(3);
    const target = sets?.kind === "repeat" ? sets.steps[0].target : null;
    expect(target?.kind === "range" && [watts(target.low), watts(target.high)]).toEqual([218, 233]);
    const main = week.workouts[3].content?.blocks.find(
      (block) => block.kind === "step" && block.step.part === "main",
    );
    expect(main?.kind === "step" && main.step.seconds).toBe(135 * 60);
    const range = main?.kind === "step" ? main.step.target : null;
    expect(range?.kind === "range" && [watts(range.low), watts(range.high)]).toEqual([139, 186]);
  });
});

describe("Focus changes the build", () => {
  it("gives each focus a different phase mix for the same week", () => {
    const mixes = FOCUSES.map((focus) => canonicalJson(phaseMix(focusDraft(focus))));
    expect(new Set(mixes).size).toBe(FOCUSES.length);
    const climbing = phaseMix(focusDraft("climbing"));
    const general = phaseMix(focusDraft("general"));
    expect(climbing.map(({ phase, kinds }) => ({ phase, kinds }))).toEqual(
      general.map(({ phase, kinds }) => ({ phase, kinds })),
    );
    expect(climbing.map((week) => week.intervals)).not.toEqual(
      general.map((week) => week.intervals),
    );
  });

  it("opens no 8-week fitness Plan with VO2max", () => {
    for (const focus of FOCUSES) {
      expect(
        focusDraft(focus)
          .weeks.slice(0, 2)
          .map((week) => week.phase?.emphasis),
      ).not.toContain("vo2max");
    }
  });

  it("keeps beginners on the linear model for every focus", () => {
    const phases = FOCUSES.map((focus) =>
      focusDraft(focus, "occasional").weeks.map((week) => week.phase?.emphasis),
    );
    for (const sequence of phases) {
      expect([...new Set(sequence)]).toEqual(["base-building", "threshold", "race-prep"]);
    }
  });

  it("grows the Endurance long ride inside its cap", () => {
    const endurance = longRides(focusDraft("endurance"));
    const general = longRides(focusDraft("general"));
    expect(endurance.slice(0, 3)).toEqual([155, 160, 165]);
    expect(general.slice(0, 3)).toEqual([155, 155, 155]);
    expect(endurance).toEqual([...endurance].sort((left, right) => left - right));
    expect(Math.max(...endurance)).toBe(BOARD_WEEK.longestWorkoutHours * 60);
  });

  it("gives Climbing longer intervals at the same target", () => {
    const hard = (focus: CreationFocus) =>
      allWorkouts(focusDraft(focus)).filter((workout) => workout.kind === "hard");
    const climbing = hard("climbing");
    const general = hard("general");
    expect(climbing.map((workout) => workout.minutes)).toEqual(
      general.map((workout) => workout.minutes),
    );
    climbing.forEach((workout, index) => {
      expect(intervalMinutes(workout)[0]).toBeGreaterThan(intervalMinutes(general[index])[0]);
      expect(workout.content?.zone).toBe(general[index].content?.zone);
    });
  });

  it("keeps today's model and layout for an event Plan", () => {
    const legacy: CreationDraftInput = {
      today: "1998-12-05",
      ftp: null,
      answers: {
        goal: BOARD_EVENT,
        availability: {
          mode: "fixed",
          weeklyHoursLimit: 7,
          longestWorkoutHours: 3,
          usableWeekdays: [2, 4, 6, 7],
        },
        startTiming: { kind: "earliest", date: "1998-12-07" },
        restriction: { kind: "none" },
        commitments: { kind: "none" },
        baseline: "regular",
        success: { kind: "event-finish", choice: "finish-comfortably" },
      },
    };
    const v1 = buildCreationDraft(legacy);
    const v2 = built(v2Input({ goal: BOARD_EVENT }));
    expect(v1.kind === "draft" && v1.weeks).toEqual(
      v2.weeks.map(({ phase: _phase, ...week }) => week),
    );
    expect(v1.kind === "draft" && v1.builderVersion).toBe("5");
    expect(v2.builderVersion).toBe("6");
  });
});
