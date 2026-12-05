import { describe, expect, it } from "vitest";
import { buildCreationDraft } from "../src/creation-draft-builder.js";
import { v2Input } from "./helpers/creation-build-input.js";

const WARM_UP_BUILDS = 20;
const TIMED_BUILDS = 200;
const P95_LIMIT_MS = 50;

const LONGEST_PLAN = v2Input({
  goal: { kind: "focus", focus: "endurance", weeks: 24 },
  week: {
    mode: "fixed",
    weeklyHoursLimit: 9,
    longestWorkoutHours: 4,
    usableWeekdays: [1, 2, 4, 6, 7],
    baseline: "regular",
  },
  limits: {
    rules: [
      { kind: "fixed-ride", day: 3, minutes: 90, effort: "hard" },
      { kind: "date-duration", date: "1999-01-10", minutes: 45 },
      { kind: "max-duration", minutes: 120, start: "1999-02-01", end: "1999-02-20" },
      { kind: "no-hard-training", start: "1999-03-01", end: "1999-03-07" },
      { kind: "hard-weekday", day: 1 },
      { kind: "time-off", start: "1999-04-05", end: "1999-04-11" },
    ],
  },
  overrides: { ftp: { kind: "test-first" }, maxHardSessionsPerWeek: 2 },
});

function timedBuild(): number {
  const started = performance.now();
  const draft = buildCreationDraft(LONGEST_PLAN);
  const elapsed = performance.now() - started;
  expect(draft.kind === "draft" && draft.weeks.length).toBe(24);
  return elapsed;
}

describe("creation Draft build time", () => {
  it(`rebuilds a 24-week Plan with p95 under ${P95_LIMIT_MS} ms`, () => {
    Array.from({ length: WARM_UP_BUILDS }, timedBuild);
    const times = Array.from({ length: TIMED_BUILDS }, timedBuild).sort((a, b) => a - b);
    expect(times[Math.floor(TIMED_BUILDS * 0.95)]).toBeLessThan(P95_LIMIT_MS);
  });
});
