import { describe, expect, expectTypeOf, it } from "vitest";
import {
  AnswerCheckActionSchema,
  CoachOperationProgressNotificationEnvelopeSchema,
  COACH_RPC_METHOD_REGISTRY,
  ListPlansResultSchema,
  PlanChangeCheckProgressSchema,
  PlanChangeCheckResultSchema,
  PlanChangePendingCheckSchema,
  type CoachRpcEvent,
  type PlanChangeCheckProgress,
} from "../src/index.js";

const prose = { title: "Did I understand?", body: "Confirm this answer before it is saved." };
const metadata = {
  schemaVersion: 1,
  checkId: "check-1",
  commandId: "answer-1",
  sourceVersion: 2,
  attempt: 1,
};
const planId = "00000000000000000000000001";
const busyChange = {
  ...metadata,
  state: "busy",
  submission: { field: "change", text: "Shorten my longest ride to 30 minutes" },
};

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

  it("separates busy, ready, and error states of a pending Plan Change check", () => {
    for (const state of [
      { state: "busy" },
      { state: "error", message: "Try again." },
      { state: "ready", result: { ...prose, outcome: "ask", value: null } },
    ]) {
      expect(PlanChangePendingCheckSchema.safeParse({ ...busyChange, ...state }).success).toBe(
        true,
      );
    }
    for (const override of [
      { state: "ready" },
      { state: "error" },
      { state: "busy", result: { ...prose, outcome: "ask", value: null } },
      { sourceVersion: 0 },
      { attempt: 0 },
      { schemaVersion: 2 },
      { checkId: "" },
      { submission: { field: "commitments", text: "Wednesdays at most 30 minutes" } },
    ])
      expect(PlanChangePendingCheckSchema.safeParse({ ...busyChange, ...override }).success).toBe(
        false,
      );
  });

  it("defaults missing persisted projections to null and accepts only check actions", () => {
    expect(
      ListPlansResultSchema.parse({
        calendarConnected: false,
        legacy: null,
        creation: null,
        active: null,
        closed: [],
        changes: [],
        decided: [],
        changesPaused: null,
      }).pendingChangeCheck,
    ).toBeNull();
    for (const action of ["confirm", "retry", "cancel", "skip"])
      expect(
        AnswerCheckActionSchema.safeParse({ kind: "check-action", checkId: "check-1", action })
          .success,
      ).toBe(true);
    expect(
      AnswerCheckActionSchema.safeParse({
        kind: "check-action",
        checkId: "check-1",
        action: "confirm",
        value: [],
      }).success,
    ).toBe(false);
  });

  it("discriminates progress payloads by request method and has none for Plan creation", () => {
    const change = { type: "answer-check", planId, pendingCheck: busyChange };
    const sync = { phase: "started", completed: 0, total: 1 };
    expect(COACH_RPC_METHOD_REGISTRY["plan_change.preview"].eventSchema).toBe(
      PlanChangeCheckProgressSchema,
    );
    expectTypeOf<CoachRpcEvent<"plan_change.preview">>().toEqualTypeOf<PlanChangeCheckProgress>();
    for (const [requestMethod, event, other] of [
      ["plan_change.preview", change, sync],
      ["sync", sync, change],
    ] as const) {
      const envelope = {
        jsonrpc: "2.0",
        method: "coach.operationProgress",
        params: { requestId: 1, requestMethod, event },
      };
      expect(CoachOperationProgressNotificationEnvelopeSchema.parse(envelope)).toEqual(envelope);
      expect(
        CoachOperationProgressNotificationEnvelopeSchema.safeParse({
          ...envelope,
          params: { ...envelope.params, event: other },
        }).success,
      ).toBe(false);
    }
    for (const requestMethod of ["plan_creation.answer", "plan_creation.set"])
      expect(
        CoachOperationProgressNotificationEnvelopeSchema.safeParse({
          jsonrpc: "2.0",
          method: "coach.operationProgress",
          params: { requestId: 1, requestMethod, event: change },
        }).success,
      ).toBe(false);
  });
});
