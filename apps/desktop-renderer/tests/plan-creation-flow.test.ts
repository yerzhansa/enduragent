import type {
  PlanCreationCardModel,
  PlanCreationLimitRule,
  PlanCreationWeek,
} from "@enduragent/coach-contract";
import { describe, expect, it, vi } from "vitest";
import { CHAT_PLAN_CREATION_FAILURE_COPY } from "../src/chat/controller-helpers";
import {
  createPlanCreationFlow,
  PLAN_CREATION_ACTIVATED_COPY,
  type PlanCreationFlow,
} from "../src/chat/plan-creation-flow";
import type { DesktopCoachClient } from "../src/coach-client";
import { CANDIDATE_ID, HISTORY_WEEK, planCreationCard } from "./plan-creation-fixtures";

type Handler = (params: Record<string, unknown>) => unknown;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function harness(handlers: Record<string, Handler> = {}) {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const client = {
    handshake: {} as DesktopCoachClient["handshake"],
    call: vi.fn(async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      const handler = handlers[method];
      if (handler === undefined) throw new TypeError(`No handler for ${method}`);
      return handler(params);
    }),
  } as unknown as DesktopCoachClient;
  const render = vi.fn();
  const refreshPlan = vi.fn(async () => undefined);
  const flow = createPlanCreationFlow({
    getClient: async () => client,
    render,
    disposed: () => false,
    latestMessageId: () => null,
    readPlanLibrary: () => ({
      calendarConnected: false,
      legacy: null,
      creation: null,
      active: null,
      closed: [],
      changes: [],
      pendingChangeCheck: null,
      changesPaused: null,
    }),
    refreshPlanLibrary: async () => undefined,
    refreshPlan,
    openChat: () => undefined,
  });
  const methods = (): string[] => calls.map((call) => call.method);
  const sent = (method: string) => calls.filter((call) => call.method === method);
  return { flow, calls, methods, sent, render, refreshPlan };
}

async function settle(flow: PlanCreationFlow): Promise<void> {
  await vi.waitFor(() => expect(flow.busy()).toBe(false));
}

const TIME_OFF: PlanCreationLimitRule = {
  kind: "time-off",
  start: "1998-12-24",
  end: "1998-12-27",
};
const HARD_SATURDAY: PlanCreationLimitRule = { kind: "hard-weekday", day: 6 };
const FLEXIBLE_WEEK: PlanCreationWeek = {
  mode: "flexible",
  weeklyHoursLimit: 6,
  longestWorkoutHours: 2,
  baseline: "regular",
  source: { kind: "athlete" },
};

describe("plan creation flow", () => {
  it("starts a card, focuses its step and sends each answer against the latest version", async () => {
    const week = planCreationCard("week", { version: 4 });
    const test = harness({
      "plan_creation.start": () => ({
        status: "started",
        outcome: "created",
        planCreation: planCreationCard("goal"),
      }),
      "plan_creation.set": () => ({ status: "set", planCreation: week }),
    });
    test.flow.receive(null);
    await test.flow.start();
    expect(test.flow.surface()).toMatchObject({
      value: { step: "goal", version: 3 },
      focusRequest: { target: "step" },
    });

    await test.flow.set({
      key: "goal",
      value: { kind: "event-candidate", candidateId: CANDIDATE_ID },
    });

    expect(test.sent("plan_creation.set")[0]?.params).toEqual({
      commandId: expect.any(String),
      creationId: week.creationId,
      expectedVersion: 3,
      key: "goal",
      value: { kind: "event-candidate", candidateId: CANDIDATE_ID },
    });
    expect(test.flow.surface()).toMatchObject({
      value: { step: "week", version: 4 },
      error: null,
      focusRequest: { target: "step" },
    });
  });

  it("starts a fresh card after a discard when an earlier start lost its reply", async () => {
    const lost = planCreationCard("goal");
    const fresh = planCreationCard("goal", { creationId: "01J0000000000000000000000E" });
    const replies = new Map<unknown, PlanCreationCardModel>();
    const test = harness({
      "plan_creation.start": ({ commandId }) => {
        const replay = replies.get(commandId);
        if (replay !== undefined)
          return { status: "started", outcome: "resumed", planCreation: replay };
        if (replies.size === 0) {
          replies.set(commandId, lost);
          throw new TypeError("connection lost");
        }
        replies.set(commandId, fresh);
        return { status: "started", outcome: "created", planCreation: fresh };
      },
      "plan_creation.discard": () => ({ status: "discarded" }),
    });
    test.flow.receive(null);
    await test.flow.start();
    test.flow.receive(lost);
    test.flow.openDiscard();
    await test.flow.confirmDiscard();

    await test.flow.start();

    expect(test.flow.surface().value?.creationId).toBe(fresh.creationId);
  });

  it("keeps only the newest answer for a key while an earlier one is still saving", async () => {
    const first = deferred<unknown>();
    const replies = [
      () => first.promise,
      () => ({ status: "set", planCreation: planCreationCard("draft", { version: 6 }) }),
    ];
    const test = harness({ "plan_creation.set": () => replies.shift()?.() });
    test.flow.receive(planCreationCard("draft", { version: 4 }));

    const saving = test.flow.set({ key: "week", value: HISTORY_WEEK });
    await vi.waitFor(() => expect(test.sent("plan_creation.set")).toHaveLength(1));
    void test.flow.set({ key: "week", value: { ...HISTORY_WEEK, weeklyHoursLimit: 8 } });
    void test.flow.set({ key: "week", value: FLEXIBLE_WEEK });
    expect(test.flow.busy()).toBe(true);
    first.resolve({ status: "set", planCreation: planCreationCard("draft", { version: 5 }) });
    await saving;

    const sets = test.sent("plan_creation.set");
    expect(sets).toHaveLength(2);
    expect(sets[1]?.params).toMatchObject({ expectedVersion: 5, value: FLEXIBLE_WEEK });
    expect(test.flow.surface().value?.version).toBe(6);
  });

  it("shows the returned card and a failure when an answer is rejected", async () => {
    const returned = planCreationCard("week", { version: 9 });
    const test = harness({
      "plan_creation.set": () => ({
        status: "rejected",
        reason: "stale-version",
        planCreation: returned,
      }),
    });
    test.flow.receive(planCreationCard("week"));
    await test.flow.set({ key: "week", value: HISTORY_WEEK });
    expect(test.flow.surface()).toMatchObject({
      value: returned,
      error: CHAT_PLAN_CREATION_FAILURE_COPY,
    });
  });

  it("drops queued answers once the coach rejects an earlier one and keeps its failure", async () => {
    const first = deferred<unknown>();
    const test = harness({
      "plan_creation.set": () => first.promise,
      "plan_creation.quick_change": () => ({
        status: "set",
        planCreation: planCreationCard("draft", { version: 10 }),
      }),
    });
    test.flow.receive(planCreationCard("draft", { version: 4 }));
    const saving = test.flow.set({ key: "week", value: HISTORY_WEEK });
    await vi.waitFor(() => expect(test.sent("plan_creation.set")).toHaveLength(1));
    void test.flow.quickChange("one-less-hard-day");

    first.resolve({
      status: "rejected",
      reason: "stale-version",
      planCreation: planCreationCard("draft", { version: 9 }),
    });
    await saving;

    expect(test.sent("plan_creation.quick_change")).toEqual([]);
    expect(test.flow.surface()).toMatchObject({
      value: { version: 9 },
      busy: false,
      error: CHAT_PLAN_CREATION_FAILURE_COPY,
    });
  });

  it("sends a quick change against the Draft's version", async () => {
    const test = harness({
      "plan_creation.quick_change": () => ({
        status: "set",
        planCreation: planCreationCard("draft", { version: 8 }),
      }),
    });
    test.flow.receive(planCreationCard("draft", { version: 7 }));
    await test.flow.quickChange("one-less-hard-day");
    expect(test.sent("plan_creation.quick_change")[0]?.params).toEqual({
      commandId: expect.any(String),
      creationId: planCreationCard("draft").creationId,
      expectedVersion: 7,
      change: "one-less-hard-day",
    });
    expect(test.flow.surface().value?.version).toBe(8);
  });

  it("reads limits into chips, previews them unsaved, and saves them on Continue", async () => {
    const draft = planCreationCard("draft").draft;
    const test = harness({
      "plan_creation.preview": () => ({ status: "previewed", draft }),
      "plan_creation.read_limits": () => ({
        status: "read",
        rules: [TIME_OFF, HARD_SATURDAY],
        unmatched: ["only gravel"],
      }),
      "plan_creation.set": () => ({ status: "set", planCreation: planCreationCard("draft") }),
    });
    test.flow.receive(planCreationCard("limits"));
    await vi.waitFor(() => expect(test.flow.surface().limits?.preview?.kind).toBe("draft"));
    expect(test.sent("plan_creation.preview")[0]?.params).toMatchObject({ limits: { rules: [] } });

    await test.flow.readLimits("  Away 24 to 27 Dec, no hard Saturdays, only gravel  ");
    expect(test.sent("plan_creation.read_limits")[0]?.params).toEqual({
      text: "Away 24 to 27 Dec, no hard Saturdays, only gravel",
    });
    expect(test.flow.surface().limits).toMatchObject({
      rules: [TIME_OFF, HARD_SATURDAY],
      unmatched: ["only gravel"],
      reading: false,
      readFailed: false,
    });
    await vi.waitFor(() => expect(test.sent("plan_creation.preview")).toHaveLength(2));
    expect(test.sent("plan_creation.preview")[1]?.params).toMatchObject({
      limits: { rules: [TIME_OFF, HARD_SATURDAY] },
    });

    await test.flow.readLimits("no hard Saturdays");
    expect(test.flow.surface().limits?.rules).toEqual([TIME_OFF, HARD_SATURDAY]);

    test.flow.removeLimit(0);
    expect(test.flow.surface().limits?.rules).toEqual([HARD_SATURDAY]);
    await vi.waitFor(() =>
      expect(test.sent("plan_creation.preview").at(-1)?.params).toMatchObject({
        limits: { rules: [HARD_SATURDAY] },
      }),
    );

    await test.flow.confirmLimits();
    expect(test.sent("plan_creation.set")[0]?.params).toMatchObject({
      key: "limits",
      value: { rules: [HARD_SATURDAY] },
    });
    expect(test.flow.surface()).toMatchObject({ value: { step: "draft" }, limits: null });
  });

  it("keeps typed text failures visible without losing chips", async () => {
    const test = harness({
      "plan_creation.preview": () => ({ status: "no-workouts", explanation: "Too little time." }),
      "plan_creation.read_limits": () => ({ status: "failed" }),
    });
    test.flow.receive(planCreationCard("draft", { limits: { rules: [HARD_SATURDAY] } }));
    test.flow.edit("limits");
    await vi.waitFor(() =>
      expect(test.flow.surface().limits?.preview).toEqual({
        kind: "no-workouts",
        explanation: "Too little time.",
      }),
    );
    await test.flow.readLimits("something odd");
    expect(test.flow.surface().limits).toMatchObject({
      rules: [HARD_SATURDAY],
      readFailed: true,
      reading: false,
    });
  });

  it("drops typed limits that return after another card replaced the Limits editor", async () => {
    const read = deferred<unknown>();
    const test = harness({
      "plan_creation.preview": () => ({ status: "no-workouts", explanation: "Too little time." }),
      "plan_creation.read_limits": () => read.promise,
    });
    test.flow.receive(planCreationCard("limits"));
    const reading = test.flow.readLimits("Away 24 to 27 Dec, only gravel");
    await vi.waitFor(() => expect(test.sent("plan_creation.read_limits")).toHaveLength(1));

    test.flow.receive(planCreationCard("limits", { creationId: "01J0000000000000000000000D" }));
    read.resolve({ status: "read", rules: [TIME_OFF], unmatched: ["only gravel"] });
    await reading;

    expect(test.flow.surface().limits).toMatchObject({
      rules: [],
      unmatched: [],
      reading: false,
      readFailed: false,
    });
  });

  it("keeps typed limits when the unsaved preview returns while they are read", async () => {
    const preview = deferred<unknown>();
    const read = deferred<unknown>();
    const test = harness({
      "plan_creation.preview": () => preview.promise,
      "plan_creation.read_limits": () => read.promise,
    });
    test.flow.receive(planCreationCard("limits"));
    const reading = test.flow.readLimits("no hard Saturdays");
    await vi.waitFor(() => expect(test.sent("plan_creation.read_limits")).toHaveLength(1));

    preview.resolve({ status: "no-workouts", explanation: "Too little time." });
    await vi.waitFor(() => expect(test.flow.surface().limits?.preview).not.toBeNull());
    read.resolve({ status: "read", rules: [HARD_SATURDAY], unmatched: [] });
    await reading;

    expect(test.flow.surface().limits).toMatchObject({ rules: [HARD_SATURDAY], reading: false });
  });

  it("keeps the shown step while an answer saves", async () => {
    const saving = deferred<unknown>();
    const test = harness({ "plan_creation.set": () => saving.promise });
    test.flow.receive(planCreationCard("draft", { version: 4 }));
    const set = test.flow.set({ key: "week", value: HISTORY_WEEK });
    await vi.waitFor(() => expect(test.sent("plan_creation.set")).toHaveLength(1));

    test.flow.edit("goal");

    expect(test.flow.surface().editing).toBeNull();
    saving.resolve({ status: "set", planCreation: planCreationCard("draft", { version: 5 }) });
    await set;
  });

  it("keeps the Limits step and Discard closed while typed limits are read", async () => {
    const read = deferred<unknown>();
    const test = harness({
      "plan_creation.preview": () => ({ status: "no-workouts", explanation: "Too little time." }),
      "plan_creation.read_limits": () => read.promise,
    });
    test.flow.receive(planCreationCard("limits"));
    const reading = test.flow.readLimits("no hard Saturdays");
    await vi.waitFor(() => expect(test.sent("plan_creation.read_limits")).toHaveLength(1));

    test.flow.edit("goal");
    test.flow.openDiscard();

    expect(test.flow.surface()).toMatchObject({
      editing: null,
      discardConfirmationOpen: false,
      limits: { reading: true },
    });
    read.resolve({ status: "read", rules: [HARD_SATURDAY], unmatched: [] });
    await reading;
    expect(test.flow.surface().limits?.rules).toEqual([HARD_SATURDAY]);
  });

  it("opens an answered step from the Draft and returns to the Draft when it saves", async () => {
    const test = harness({
      "plan_creation.preview": () => ({
        status: "previewed",
        draft: planCreationCard("draft").draft,
      }),
      "plan_creation.set": () => ({
        status: "set",
        planCreation: planCreationCard("draft", { version: 4, limits: { rules: [TIME_OFF] } }),
      }),
    });
    test.flow.receive(planCreationCard("draft", { limits: { rules: [TIME_OFF] } }));

    test.flow.edit("week");
    expect(test.flow.surface()).toMatchObject({
      editing: "week",
      limits: null,
      focusRequest: { target: "step" },
    });
    await test.flow.set({ key: "week", value: FLEXIBLE_WEEK });
    expect(test.flow.surface()).toMatchObject({ editing: null, value: { version: 4 } });

    test.flow.edit("limits");
    expect(test.flow.surface().limits?.rules).toEqual([TIME_OFF]);
    test.flow.edit(null);
    expect(test.flow.surface()).toMatchObject({ editing: null, limits: null });
  });

  it("shows the new Draft with its changed line when the Draft changed before activation", async () => {
    const changed = planCreationCard("draft", { version: 5 });
    const test = harness({
      "plan.list": () => ({ active: null }),
      "plan_creation.activate": () => ({ status: "draft-changed", planCreation: changed }),
      "plan_creation.quick_change": () => ({
        status: "set",
        planCreation: planCreationCard("draft", { version: 6 }),
      }),
    });
    test.flow.receive(planCreationCard("draft", { version: 4 }));
    await test.flow.openActivate();
    expect(test.flow.surface()).toMatchObject({
      activateConfirmationOpen: true,
      activePlanKnowledge: { kind: "none" },
    });

    await test.flow.confirmActivate();
    expect(test.sent("plan_creation.activate")[0]?.params).toMatchObject({
      expectedVersion: 4,
      incumbent: null,
      outputFingerprint: "b".repeat(64),
    });
    expect(test.flow.surface()).toMatchObject({
      value: { version: 5 },
      draftChanged: true,
      activateConfirmationOpen: false,
      error: null,
      focusRequest: { target: "activate" },
    });

    await test.flow.quickChange("longer-weekend-ride");
    expect(test.flow.surface().draftChanged).toBe(false);
  });

  it("clears the card and refreshes the Plan once activation succeeds", async () => {
    const card = planCreationCard("draft");
    const test = harness({
      "plan.list": () => ({ active: { name: "Steady autumn" } }),
      "plan_creation.activate": () => ({
        status: "activated",
        creationId: card.creationId,
        planId: "01J0000000000000000000000C",
        closedPlanId: null,
        activatedAt: "1998-12-07",
      }),
    });
    test.flow.receive(card);
    await test.flow.openActivate();
    expect(test.flow.surface().activePlanKnowledge).toEqual({
      kind: "active",
      name: "Steady autumn",
    });
    await test.flow.confirmActivate();
    await settle(test.flow);
    expect(test.flow.surface()).toMatchObject({
      value: null,
      notice: PLAN_CREATION_ACTIVATED_COPY,
      focusRequest: { target: "start" },
    });
    expect(test.refreshPlan).toHaveBeenCalledOnce();
  });

  it.each([
    ["is cleared", null],
    [
      "loses its workouts",
      planCreationCard("draft", {
        version: 4,
        draft: null,
        draftProblem: { reason: "no-workouts", explanation: "Your limits leave no room." },
        quickChanges: [],
      }),
    ],
  ])(
    "does not open activation when the card %s while the Plan library is read",
    async (_, next) => {
      const list = deferred<unknown>();
      const test = harness({ "plan.list": () => list.promise });
      test.flow.receive(planCreationCard("draft"));
      const opening = test.flow.openActivate();
      await vi.waitFor(() => expect(test.sent("plan.list")).toHaveLength(1));

      test.flow.receive(next);
      list.resolve({ active: null });
      await opening;

      expect(test.flow.surface()).toMatchObject({ activateConfirmationOpen: false, busy: false });
      expect(test.flow.blocksWork()).toBe(false);
    },
  );

  it("does not open activation for a Draft with no workouts", async () => {
    const card = planCreationCard("draft", {
      draft: null,
      draftProblem: { reason: "no-workouts", explanation: "Your limits leave no room." },
      quickChanges: [],
    });
    const test = harness();
    test.flow.receive(card);
    await test.flow.openActivate();
    expect(test.methods()).toEqual([]);
    expect(test.flow.surface().activateConfirmationOpen).toBe(false);
  });
});
