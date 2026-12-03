import { describe, it, expect } from "vitest";
import { buildPlanSkeleton, periodizedWeeks } from "../src/plan-builder.js";
import type { AthleteProfile } from "../src/schemas.js";

function makeProfile(overrides: Partial<AthleteProfile> = {}): AthleteProfile {
  return {
    experienceLevel: "intermediate",
    ftpWatts: 250,
    volumeTier: "medium",
    scheduleType: "flexible",
    sessionsPerWeek: 4,
    needsExtraRecovery: false,
    goalType: "general",
    ...overrides,
  };
}

describe("buildPlanSkeleton", () => {
  it("builds a valid plan for a general fitness goal", () => {
    const plan = buildPlanSkeleton(makeProfile());

    expect(plan.totalWeeks).toBe(12);
    expect(plan.phases.length).toBeGreaterThanOrEqual(3);
    expect(plan.zoneTables).toHaveLength(1);
    expect(plan.zoneTables[0].sport).toBe("cycling");
    expect(plan.zoneTables[0].zones).toHaveLength(6);
    expect(plan.testingProtocols).toHaveLength(1);
    expect(plan.testingProtocols[0].method).toBe("20-minute FTP test");
    expect(plan.status).toBe("draft");
  });

  it("adds taper phase for race goals", () => {
    const plan = buildPlanSkeleton(makeProfile({ goalType: "race", raceType: "gran_fondo" }));

    const lastPhase = plan.phases[plan.phases.length - 1];
    expect(lastPhase.focus).toBe("taper");
    expect(lastPhase.durationWeeks).toBe(2);
  });

  it("phase weeks sum to totalWeeks", () => {
    const plan = buildPlanSkeleton(makeProfile());
    const phaseWeeks = plan.phases.reduce((sum, p) => sum + p.durationWeeks, 0);
    expect(phaseWeeks).toBe(plan.totalWeeks);
  });

  it("respects fixed schedule session limits", () => {
    const plan = buildPlanSkeleton(
      makeProfile({
        scheduleType: "fixed",
        availableDays: ["mon", "wed", "sat"],
      }),
    );

    for (const phase of plan.phases) {
      expect(phase.volumeTargets["cycling"].sessionsPerCycle).toBeLessThanOrEqual(3);
    }
  });

  it("generates zone table from FTP", () => {
    const plan = buildPlanSkeleton(makeProfile({ ftpWatts: 300 }));
    const zones = plan.zoneTables[0].zones;

    expect(zones[0].name).toBe("Z1 Active Recovery");
    expect(zones[0].range).toContain("165W");
  });

  it("includes volume summary", () => {
    const plan = buildPlanSkeleton(makeProfile());

    expect(plan.volumeSummary.byPhase.length).toBe(plan.phases.length);
    expect(plan.volumeSummary.totalPlanHours).toBeGreaterThan(0);
    expect(plan.volumeSummary.intensityDistribution).toContain("easy");
  });

  it("sets schedule preferences", () => {
    const plan = buildPlanSkeleton(
      makeProfile({
        scheduleType: "fixed",
        availableDays: ["tue", "thu", "sat", "sun"],
        keySessionDay: "sat",
      }),
    );

    expect(plan.schedulePreferences?.scheduleType).toBe("fixed");
    expect(plan.schedulePreferences?.availableDays).toContain("sat");
    expect(plan.schedulePreferences?.keySessionDay).toBe("sat");
  });
});

describe("periodizedWeeks", () => {
  it("lays out the skeleton's phases week by week with recovery weeks and a taper", () => {
    const weeks = periodizedWeeks(
      makeProfile({ goalType: "race", raceType: "other", experienceLevel: "intermediate" }),
      7,
    );
    expect(weeks.map((week) => week.focus)).toEqual([
      "vo2max",
      "vo2max",
      "vo2max",
      "recovery",
      "aerobic_development",
      "race_prep",
      "taper",
    ]);
    expect(weeks.map((week) => Math.round(week.load * 100))).toEqual([87, 87, 87, 61, 96, 100, 52]);
  });

  it("puts a recovery week after every two build weeks for a beginner and never right before the taper", () => {
    const weeks = periodizedWeeks(
      makeProfile({ goalType: "race", raceType: "gran_fondo", experienceLevel: "beginner" }),
      9,
    );
    expect(weeks.map((week) => week.focus === "recovery")).toEqual([
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      false,
    ]);
    expect(weeks.slice(-2).map((week) => week.focus)).toEqual(["taper", "taper"]);
  });

  it("keeps the week right before a one-week taper a build week for a beginner", () => {
    const weeks = periodizedWeeks(
      makeProfile({ goalType: "race", raceType: "other", experienceLevel: "beginner" }),
      4,
    );
    expect(weeks.map((week) => week.focus === "recovery")).toEqual([false, false, false, false]);
    expect(weeks.at(-1)?.focus).toBe("taper");
    expect(weeks[2]?.load).toBe(1);
  });

  it("has no taper without a race and peaks at a load of 1", () => {
    const weeks = periodizedWeeks(makeProfile(), 12);
    expect(weeks).toHaveLength(12);
    expect(weeks.some((week) => week.focus === "taper")).toBe(false);
    expect(Math.max(...weeks.map((week) => week.load))).toBe(1);
    for (const week of weeks) expect(week.load).toBeGreaterThan(0);
  });
});
