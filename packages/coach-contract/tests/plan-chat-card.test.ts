import { describe, expect, it } from "vitest";
import {
  PlanHandoffSuggestionSchema,
  PlanReferenceSelectionSchema,
  TranscriptPageTurnSchema,
  TurnEventSchema,
} from "../src/index.js";

const selection = { kind: "workout_detail" as const, planId: "plan-1", workoutId: "workout-1" };
const handoff = {
  kind: "plan_change" as const,
  title: "Review a lighter Friday",
  intent: "Move Friday's endurance Workout to Saturday and keep Friday easy.",
};

describe("Plan reference in Chat", () => {
  it("accepts strict persisted selections and rejects extra fields", () => {
    expect(PlanReferenceSelectionSchema.parse(selection)).toEqual(selection);
    expect(
      PlanReferenceSelectionSchema.safeParse({ ...selection, markup: "<button>Apply</button>" })
        .success,
    ).toBe(false);
  });

  it("carries the same selection through live events and transcript pages", () => {
    expect(
      TurnEventSchema.parse({ type: "plan-reference", turnId: "turn-1", selection }),
    ).toMatchObject({ selection });
    expect(
      TranscriptPageTurnSchema.parse({
        turnId: "turn-1",
        completedAt: "2026-08-26T00:00:00.000Z",
        athleteText: "What is tomorrow?",
        coachText: "Tempo builder.",
        planReference: selection,
      }),
    ).toMatchObject({ planReference: selection });
  });

  it("reads an old strict Plan handoff from transcript pages, and no live event carries one", () => {
    expect(PlanHandoffSuggestionSchema.parse(handoff)).toEqual(handoff);
    expect(
      PlanHandoffSuggestionSchema.safeParse({ ...handoff, markup: "<button>Apply</button>" })
        .success,
    ).toBe(false);
    expect(
      TurnEventSchema.safeParse({ type: "plan-handoff", turnId: "turn-1", suggestion: handoff })
        .success,
    ).toBe(false);
    expect(
      TranscriptPageTurnSchema.parse({
        turnId: "turn-1",
        completedAt: "2026-08-26T00:00:00.000Z",
        athleteText: "Can we move Friday?",
        coachText: "Review this change in Plan.",
        planHandoff: handoff,
      }),
    ).toMatchObject({ planHandoff: handoff });
  });
});
