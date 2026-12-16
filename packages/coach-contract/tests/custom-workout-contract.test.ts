import { describe, expect, it } from "vitest";
import {
  ChatActionSchema,
  COACH_RPC_METHOD_NAMES,
  COACH_RPC_METHOD_REGISTRY,
  CoachRpcRequestEnvelopeSchema,
  CustomWorkoutsParamsSchema,
  CustomWorkoutsResultSchema,
  WorkoutCardViewSchema,
  type CustomWorkout,
  type WorkoutCardView,
} from "../src/index.js";

const FACTS = {
  name: "Group ride sim",
  date: "1998-03-07",
  durationSeconds: 7_200,
  trainingLoad: null,
  description: null,
  power: null,
  steps: [],
};

const WORKOUT: CustomWorkout = {
  eventId: 901,
  sport: "cycling",
  facts: FACTS,
  changed: { yours: { ...FACTS, durationSeconds: 3_000 }, seen: "a".repeat(64) },
  replaces: { planWorkoutId: "01BX5ZZKBKACTAV9WEVGEMMVRZ", name: "Long ride" },
};

describe("the custom_workouts call", () => {
  it("is one RPC method with its own schemas", () => {
    expect(COACH_RPC_METHOD_NAMES).toContain("custom_workouts");
    expect(COACH_RPC_METHOD_REGISTRY.custom_workouts).toMatchObject({
      wireName: "custom_workouts",
      requestSchema: CustomWorkoutsParamsSchema,
      responseSchema: CustomWorkoutsResultSchema,
    });
    const envelope = {
      jsonrpc: "2.0",
      id: 1,
      method: "custom_workouts",
      params: { action: "open", eventId: 901 },
    };
    expect(CoachRpcRequestEnvelopeSchema.parse(envelope)).toEqual(envelope);
  });

  it("reads a range of days, and acts on one workout", () => {
    const read = { action: "read", oldest: "1998-03-02", newest: "1998-03-08" };
    expect(CustomWorkoutsParamsSchema.parse(read)).toEqual(read);
    for (const action of ["open", "remove"])
      expect(CustomWorkoutsParamsSchema.parse({ action, eventId: 901 })).toEqual({
        action,
        eventId: 901,
      });
    for (const action of ["keep", "restore"]) {
      const seen = { action, eventId: 901, seen: "a".repeat(64) };
      expect(CustomWorkoutsParamsSchema.parse(seen)).toEqual(seen);
      expect(() => CustomWorkoutsParamsSchema.parse({ action, eventId: 901 })).toThrow();
    }
    expect(() => CustomWorkoutsParamsSchema.parse({ ...read, oldest: "1998-03-09" })).toThrow();
    expect(() => CustomWorkoutsParamsSchema.parse({ action: "remove", eventId: 0 })).toThrow();
    expect(() => CustomWorkoutsParamsSchema.parse({ action: "change", eventId: 901 })).toThrow();
  });

  it("answers with the workouts, one workout, a done step or a refusal", () => {
    const answers = [
      { status: "read", workouts: [WORKOUT] },
      { status: "opened", workout: WORKOUT },
      { status: "kept", workout: { ...WORKOUT, changed: null } },
      { status: "restored", workout: { ...WORKOUT, changed: null } },
      { status: "changed", workout: WORKOUT },
      { status: "removed" },
      { status: "refused", reason: "not-connected" },
      { status: "refused", reason: "unreachable" },
      { status: "refused", reason: "gone" },
    ];
    for (const answer of answers) expect(CustomWorkoutsResultSchema.parse(answer)).toEqual(answer);
    expect(() =>
      CustomWorkoutsResultSchema.parse({ status: "read", workouts: [{ ...WORKOUT, extra: 1 }] }),
    ).toThrow();
    expect(() => CustomWorkoutsResultSchema.parse({ status: "kept" })).toThrow();
  });
});

describe("the same-day choice on the workout card", () => {
  const card: WorkoutCardView = {
    setId: "set-1",
    revision: 1,
    entrySeq: null,
    workouts: [
      {
        id: "change-1",
        change: "create",
        sport: "cycling",
        before: null,
        after: FACTS,
        mismatch: null,
        delivery: "not-tried",
      },
    ],
    state: { kind: "ready", note: "none" },
  };

  it("is there only on a day with a Plan ride", () => {
    expect(WorkoutCardViewSchema.parse(card)).toEqual(card);
    const sameDay = {
      planRides: [{ date: "1998-03-07", name: "Long ride", durationSeconds: 6_600 }],
      choice: "alongside",
    };
    expect(WorkoutCardViewSchema.parse({ ...card, sameDay })).toEqual({ ...card, sameDay });
    expect(() =>
      WorkoutCardViewSchema.parse({ ...card, sameDay: { ...sameDay, planRides: [] } }),
    ).toThrow();
  });

  it("goes with Send, and older windows can leave it out", () => {
    const send = { kind: "workout", setId: "set-1", revision: 1, press: "send" };
    expect(ChatActionSchema.parse(send)).toEqual(send);
    expect(ChatActionSchema.parse({ ...send, sameDay: "replace" })).toEqual({
      ...send,
      sameDay: "replace",
    });
    expect(() => ChatActionSchema.parse({ ...send, sameDay: "delete" })).toThrow();
  });
});
