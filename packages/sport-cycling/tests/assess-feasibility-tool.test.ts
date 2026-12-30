import { zodSchema } from "ai";
import type { MemoryStorePort } from "@enduragent/engine/sport";
import { describe, expect, it } from "vitest";
import { createCyclingTools } from "../src/tools.js";

const ACHIEVABLE = "Goal appears achievable within one plan cycle.";
const { assess_feasibility: assess } = createCyclingTools({} as MemoryStorePort, null);

interface Answer {
  readonly message?: string;
  readonly notChecked?: string;
  readonly severity?: string;
  readonly gapPercentage?: number;
}

async function check(input: Record<string, unknown>): Promise<Answer> {
  const parsed = await zodSchemaOf(assess).validate?.({ experienceLevel: "beginner", ...input });
  if (parsed?.success !== true) throw new Error("the form of the goal check refused this call");
  return (await assess.execute!(parsed.value as never, {
    toolCallId: "call-1",
    messages: [],
  })) as Answer;
}

function zodSchemaOf(tool: typeof assess): ReturnType<typeof zodSchema> {
  return tool.inputSchema as ReturnType<typeof zodSchema>;
}

describe("assess_feasibility without what the check needs", () => {
  it("names the weight when a W/kg goal comes without one", async () => {
    const answer = await check({ currentFtp: 200, targetWkg: 6.5 });

    expect(answer.message).toMatch(/not checked/u);
    expect(answer.message).toContain("currentWeightKg");
    expect(answer.message).toMatch(/weight/u);
    expect(JSON.stringify(answer)).not.toMatch(/achievable/iu);
  });

  it("names the goal when none is given", async () => {
    const answer = await check({ currentFtp: 200, currentWeightKg: 75 });

    expect(answer.message).toMatch(/not checked/u);
    expect(answer.message).toContain("targetFtp");
    expect(answer.message).toContain("targetWkg");
    expect(JSON.stringify(answer)).not.toMatch(/achievable/iu);
  });

  it.each([
    { goal: "watts", input: { targetFtp: 260 }, missing: ["currentFtp"] },
    {
      goal: "W/kg",
      input: { targetWkg: 4, currentWeightKg: 75 },
      missing: ["currentFtp"],
    },
    {
      goal: "W/kg without a weight",
      input: { targetWkg: 4 },
      missing: ["currentFtp", "currentWeightKg"],
    },
    {
      goal: "watts and W/kg without a weight",
      input: { targetFtp: 260, targetWkg: 4 },
      missing: ["currentFtp", "currentWeightKg"],
    },
  ])("names the current FTP when a goal in $goal comes without one", async ({ input, missing }) => {
    const answer = await check(input);

    expect(answer.message).toMatch(/not checked/u);
    for (const name of missing) expect(answer.message).toContain(name);
    expect(JSON.stringify(answer)).not.toMatch(/achievable/iu);
  });

  it("takes a goal of 0 as no goal", async () => {
    const answer = await check({ currentFtp: 200, targetFtp: 0, targetWkg: 0 });

    expect(answer.message).toMatch(/not checked/u);
    expect(JSON.stringify(answer)).not.toMatch(/achievable/iu);
  });

  it("does not call a check that it could not do an error, which would cancel a workout card", async () => {
    expect(await check({ currentFtp: 200, targetWkg: 6.5 })).not.toHaveProperty("error");
  });
});

describe("assess_feasibility with a goal in watts and a goal in W/kg", () => {
  it.each([
    { harder: "watts", targetFtp: 400, targetWkg: 2.7, gapPercentage: 100, unit: "400W" },
    { harder: "W/kg", targetFtp: 205, targetWkg: 6.5, gapPercentage: 144, unit: "6.5 W/kg" },
    { harder: "W/kg", targetFtp: 330, targetWkg: 5, gapPercentage: 88, unit: "5 W/kg" },
  ])(
    "reports the harder one: $harder, $targetFtp W and $targetWkg W/kg",
    async ({ targetFtp, targetWkg, gapPercentage, unit }) => {
      const answer = await check({ currentFtp: 200, currentWeightKg: 75, targetFtp, targetWkg });

      expect(answer).toMatchObject({ severity: "ambitious", gapPercentage });
      expect(JSON.stringify(answer)).toContain(unit);
    },
  );

  it("is achievable only when both are", async () => {
    const both = { currentFtp: 200, currentWeightKg: 75, targetFtp: 220, targetWkg: 2.9 };

    expect(await check(both)).toEqual({ message: ACHIEVABLE });
  });

  it("says which goal it could not check beside the warning for the other", async () => {
    const alone = await check({ currentFtp: 200, targetFtp: 400 });
    const answer = await check({ currentFtp: 200, targetFtp: 400, targetWkg: 5 });

    expect(answer).toMatchObject(alone);
    expect(answer.notChecked).toContain("5 W/kg");
    expect(answer.notChecked).toContain("currentWeightKg");
  });

  it("says which goal it could not check when the other is within reach", async () => {
    const answer = await check({ currentFtp: 200, targetFtp: 220, targetWkg: 6.5 });

    expect(answer.message).toMatch(/220 ?W\b.*achievable/u);
    expect(answer.notChecked).toContain("6.5 W/kg");
    expect(answer.notChecked).toContain("currentWeightKg");
    expect(answer.message).not.toBe(ACHIEVABLE);
  });
});

describe("assess_feasibility with all that the check needs", () => {
  it.each([
    { currentFtp: 200, targetFtp: 240 },
    { currentFtp: 200, targetFtp: 190 },
    { currentFtp: 200, targetWkg: 3, currentWeightKg: 75 },
  ])("says achievable for a small gap: %o", async (input) => {
    expect(await check(input)).toEqual({ message: ACHIEVABLE });
  });

  it("gives the same warning as before for a large gap in watts", async () => {
    expect(await check({ currentFtp: 200, targetFtp: 280 })).toEqual({
      severity: "warning",
      gapPercentage: 40,
      realisticMilestone: "250W",
      estimatedCycles: 2,
      coachMessage:
        "Your target of 280W is a big jump from 200W. A realistic goal for this plan is around 250W — think of this as the first step toward 280W.",
      enricherHint:
        "The athlete targets 280W but currently benchmarks at 200W. This is a warning gap (40% improvement needed). Frame this plan as the first phase of a multi-plan journey. Realistic milestone for this plan: 250W. Use the milestone (not the ultimate target) in the plan's primaryGoal. Acknowledge the athlete's long-term 280W target in the rationale. Estimated 2 plan cycles to reach their ultimate target.",
    });
  });

  it("gives the same warning as before for a large gap in W/kg", async () => {
    expect(await check({ currentFtp: 200, targetWkg: 6.5, currentWeightKg: 75 })).toMatchObject({
      severity: "ambitious",
      gapPercentage: 144,
      realisticMilestone: "3.3 W/kg",
      estimatedCycles: 4,
      coachMessage:
        "Going from 2.7 W/kg to 6.5 W/kg typically takes 4 plan cycles (~1.3 years of consistent training). This plan will focus on building to 3.3 W/kg, setting you up for continued growth.",
    });
  });
});

describe("the form of assess_feasibility", () => {
  it("is one object without a choice at its top, and tells the coach when the weight is needed", () => {
    const { jsonSchema } = zodSchemaOf(assess);
    const { type, properties, anyOf, oneOf, allOf } = jsonSchema as {
      readonly type?: string;
      readonly properties: Record<string, { readonly description?: string }>;
      readonly anyOf?: unknown;
      readonly oneOf?: unknown;
      readonly allOf?: unknown;
    };

    expect(type).toBe("object");
    expect([anyOf, oneOf, allOf]).toEqual([undefined, undefined, undefined]);
    expect(properties.currentWeightKg?.description).toContain("W/kg");
  });
});
