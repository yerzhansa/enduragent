import { describe, expect, it } from "vitest";
import {
  CoachOperationProgressNotificationEnvelopeSchema,
  COACH_RPC_METHOD_REGISTRY,
  NoRpcEventSchema,
  PlanChangeCheckResultSchema,
} from "../src/index.js";

const prose = { title: "Did I understand?", body: "Confirm this answer before it is saved." };
describe("typed answer checks", () => {
  it("validates understood values and keeps ask and skip values empty", () => {
    for (const outcome of ["ask", "skip"] as const) {
      expect(PlanChangeCheckResultSchema.parse({ ...prose, outcome, value: null })).toEqual({
        ...prose,
        outcome,
        value: null,
      });
      expect(
        PlanChangeCheckResultSchema.safeParse({ ...prose, outcome, value: "invented value" })
          .success,
      ).toBe(false);
    }
    expect(
      PlanChangeCheckResultSchema.safeParse({
        ...prose,
        outcome: "understood",
        value: { kind: "longest-workout", minutes: 30 },
      }).success,
    ).toBe(true);
    expect(
      PlanChangeCheckResultSchema.safeParse({
        ...prose,
        outcome: "understood",
        value: [{ kind: "weekday-duration", day: 3, minutes: 30 }],
      }).success,
    ).toBe(false);
  });

  it("requires short nonempty titles and one paragraph of coach prose", () => {
    const result = { ...prose, outcome: "ask", value: null };
    for (const override of [
      { title: "" },
      { title: "x".repeat(161) },
      { body: "" },
      { body: "x".repeat(2001) },
      { body: "One paragraph.\nAnother paragraph." },
      { body: "One paragraph.\rAnother paragraph." },
      { extra: true },
    ]) {
      expect(PlanChangeCheckResultSchema.safeParse({ ...result, ...override }).success).toBe(false);
    }
    expect(
      PlanChangeCheckResultSchema.safeParse({
        ...result,
        title: "x".repeat(160),
        body: "x".repeat(2000),
      }).success,
    ).toBe(true);
  });

  it("sends progress for sync and none for a Plan Change preview or Plan creation", () => {
    const sync = { phase: "started", completed: 0, total: 1 };
    expect(COACH_RPC_METHOD_REGISTRY["plan_change.preview"].eventSchema).toBe(NoRpcEventSchema);
    const envelope = {
      jsonrpc: "2.0",
      method: "coach.operationProgress",
      params: { requestId: 1, requestMethod: "sync", event: sync },
    };
    expect(CoachOperationProgressNotificationEnvelopeSchema.parse(envelope)).toEqual(envelope);
    for (const requestMethod of [
      "plan_change.preview",
      "plan_creation.answer",
      "plan_creation.set",
    ])
      expect(
        CoachOperationProgressNotificationEnvelopeSchema.safeParse({
          ...envelope,
          params: { ...envelope.params, requestMethod },
        }).success,
      ).toBe(false);
  });
});
