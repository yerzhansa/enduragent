import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopCoachClient, DesktopCoachClientProvider } from "../src/coach-client";
import { READY_ONBOARDING, CLOSED_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import {
  USAGE_SURFACE_START,
  usageNoticeCardVisible,
  usageNoticeHoldsComposerSlot,
  type UsageSurfaceState,
} from "../src/state/usage-slice";
import { RIDE_REVIEW_NONE } from "../src/activity-review/review-controller";
import { createUsageEventsController, USAGE_UNDO_MS } from "../src/usage-events/controller";
import { tapUsageEvents } from "../src/usage-events/rpc-tap";
import type {
  RendererUsageEvent,
  UsageEventsBridge,
  UsageEventsChange,
  UsageEventsView,
} from "../src/usage-events/types";
import { followUsageEvents } from "../src/usage-events/wiring";

const PENDING: UsageEventsView = {
  canSend: true,
  sharing: true,
  noticePending: true,
  noticeAcknowledged: false,
  lock: null,
  checkInOffBy: null,
};

function viewAfter(view: UsageEventsView, change: UsageEventsChange): UsageEventsView {
  if (change.kind === "notice-shown") return view;
  const sharing = change.kind === "sharing" ? change.sharing : view.sharing;
  const acknowledged =
    change.kind === "acknowledge" || (change.kind === "sharing" && change.acknowledge)
      ? true
      : view.noticeAcknowledged;
  return { ...view, sharing, noticeAcknowledged: acknowledged, noticePending: !acknowledged };
}

function controllerHarness(start: UsageEventsView = PENDING) {
  let view = start;
  const changes: UsageEventsChange[] = [];
  const bridge: UsageEventsBridge = {
    readUsageEvents: vi.fn(async () => view),
    changeUsageEvents: vi.fn(async (change: UsageEventsChange) => {
      changes.push(change);
      view = viewAfter(view, change);
      return view;
    }),
    recordUsageEvent: vi.fn(async () => undefined),
  };
  const published: UsageSurfaceState[] = [];
  const timers: Array<{ run: () => void; ms: number; cancelled: boolean }> = [];
  const controller = createUsageEventsController({
    bridge,
    publish: (state) => published.push(state),
    later: (run, ms) => {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  });
  const latest = (): UsageSurfaceState => published.at(-1) ?? USAGE_SURFACE_START;
  const flush = async (): Promise<void> => {
    for (let index = 0; index < 10; index += 1) await Promise.resolve();
  };
  return { controller, bridge, changes, published, timers, latest, flush };
}

describe("usage events controller", () => {
  it("reads the notice state, then OK saves the answer", async () => {
    const test = controllerHarness();
    await test.controller.start();
    expect(test.latest().view).toEqual(PENDING);

    test.controller.actions.noticeShown();
    test.controller.actions.acknowledge();
    await test.flush();
    expect(test.changes).toEqual([{ kind: "notice-shown" }, { kind: "acknowledge" }]);
    expect(test.latest()).toMatchObject({
      view: { noticePending: false, noticeAcknowledged: true, sharing: true },
      busy: false,
      undoVisible: false,
    });
  });

  it("shows Undo for 8 seconds after Turn off, and Undo turns sharing back on", async () => {
    const test = controllerHarness();
    await test.controller.start();
    test.controller.actions.turnOffFromNotice();
    await test.flush();
    expect(test.changes).toEqual([{ kind: "sharing", sharing: false, acknowledge: true }]);
    expect(test.latest()).toMatchObject({ undoVisible: true, view: { sharing: false } });
    expect(test.timers.map((timer) => timer.ms)).toEqual([USAGE_UNDO_MS]);
    expect(USAGE_UNDO_MS).toBe(8_000);

    test.controller.actions.undoTurnOff();
    await test.flush();
    expect(test.timers[0]?.cancelled).toBe(true);
    expect(test.changes.at(-1)).toEqual({ kind: "sharing", sharing: true, acknowledge: true });
    expect(test.latest()).toMatchObject({ undoVisible: false, view: { sharing: true } });
  });

  it("hides Undo when its 8 seconds run out", async () => {
    const test = controllerHarness();
    await test.controller.start();
    test.controller.actions.turnOffFromNotice();
    await test.flush();
    test.timers[0]?.run();
    expect(test.latest()).toMatchObject({ undoVisible: false, view: { sharing: false } });
  });

  it("answers the notice when setup finishes, and only when it can send", async () => {
    const test = controllerHarness();
    await test.controller.start();
    test.controller.setupFinished();
    expect(test.latest().view).toMatchObject({ noticePending: false, noticeAcknowledged: true });
    await test.flush();
    expect(test.changes).toEqual([{ kind: "acknowledge" }]);

    const silent = controllerHarness({ ...PENDING, canSend: false, noticePending: false });
    await silent.controller.start();
    silent.controller.setupFinished();
    await silent.flush();
    expect(silent.changes).toEqual([]);
  });

  it("keeps the setup switch from answering the notice", async () => {
    const test = controllerHarness();
    await test.controller.start();
    test.controller.actions.setSetupSharing(false);
    test.controller.actions.setSharing(true);
    await test.flush();
    expect(test.changes).toEqual([
      { kind: "sharing", sharing: false, acknowledge: false },
      { kind: "sharing", sharing: true, acknowledge: true },
    ]);
  });

  it("ends Undo for good once sharing is back on, so turning it off in Settings shows no Undo", async () => {
    const test = controllerHarness();
    await test.controller.start();
    test.controller.actions.turnOffFromNotice();
    await test.flush();
    expect(test.latest()).toMatchObject({ undoVisible: true, view: { sharing: false } });
    test.controller.actions.setSharing(true);
    await test.flush();
    expect(test.latest()).toMatchObject({ undoVisible: false, view: { sharing: true } });
    expect(test.timers[0]?.cancelled).toBe(true);
    test.controller.actions.setSharing(false);
    await test.flush();
    expect(test.latest()).toMatchObject({ undoVisible: false, view: { sharing: false } });
  });

  it("ends Undo the same way when a change fails but main reports sharing on", async () => {
    const test = controllerHarness();
    await test.controller.start();
    test.controller.actions.turnOffFromNotice();
    await test.flush();
    vi.mocked(test.bridge.changeUsageEvents).mockRejectedValueOnce(new Error("synthetic"));
    vi.mocked(test.bridge.readUsageEvents).mockResolvedValueOnce({
      ...PENDING,
      noticePending: false,
      noticeAcknowledged: true,
    });
    test.controller.actions.setSharing(true);
    await test.flush();
    expect(test.latest()).toMatchObject({
      undoVisible: false,
      busy: false,
      view: { sharing: true },
    });
    expect(test.timers[0]?.cancelled).toBe(true);
  });

  it("shows the notice again when acknowledging after setup fails", async () => {
    const test = controllerHarness();
    vi.mocked(test.bridge.changeUsageEvents).mockRejectedValueOnce(new Error("synthetic"));
    await test.controller.start();
    test.controller.setupFinished();
    expect(test.latest().view).toMatchObject({ noticePending: false, noticeAcknowledged: true });
    await test.flush();
    expect(test.latest()).toMatchObject({ busy: false, view: PENDING });
  });

  it("stays usable when the bridge fails, and stops after dispose", async () => {
    const test = controllerHarness();
    vi.mocked(test.bridge.changeUsageEvents).mockRejectedValueOnce(new Error("synthetic"));
    vi.mocked(test.bridge.recordUsageEvent).mockRejectedValueOnce(new Error("synthetic"));
    await test.controller.start();
    test.controller.actions.acknowledge();
    test.controller.record({ name: "message_sent" });
    await test.flush();
    expect(test.latest()).toMatchObject({ busy: false, view: PENDING });

    test.controller.dispose();
    const count = test.published.length;
    test.controller.record({ name: "message_sent" });
    test.controller.actions.acknowledge();
    await test.flush();
    expect(test.bridge.recordUsageEvent).toHaveBeenCalledOnce();
    expect(test.published).toHaveLength(count);
  });
});

function tapHarness() {
  const responses = new Map<string, unknown>();
  const client: DesktopCoachClient = {
    handshake: {} as DesktopCoachClient["handshake"],
    call: vi.fn(async (method: string) => responses.get(method)) as DesktopCoachClient["call"],
  };
  const provider: DesktopCoachClientProvider = {
    getClient: async () => client,
    reconnect: vi.fn(async () => client),
    onConnectionOpen: () => () => undefined,
    close: async () => undefined,
  };
  const recorded: RendererUsageEvent[] = [];
  const tapped = tapUsageEvents(provider, { record: (event) => recorded.push(event) });
  const call = async (method: string, request: unknown, response: unknown): Promise<void> => {
    responses.set(method, response);
    const wrapped = await tapped.getClient();
    await (wrapped.call as (m: string, r: unknown) => Promise<unknown>)(method, request);
    await Promise.resolve();
    await Promise.resolve();
  };
  return { tapped, client, provider, recorded, call };
}

describe("usage events from coach calls", () => {
  it("counts messages without reading what they say, and never a conversation start", async () => {
    const test = tapHarness();
    await test.call("enqueueChatMessage", { text: "synthetic secret words" }, { accepted: true });
    await test.call("enqueueChatMessage", { text: "synthetic secret words" }, { accepted: true });
    expect(test.recorded).toEqual([{ name: "message_sent" }, { name: "message_sent" }]);
    expect(JSON.stringify(test.recorded)).not.toContain("synthetic secret words");
  });

  it("does not count a message the coach refused", async () => {
    const test = tapHarness();
    vi.mocked(test.client.call).mockRejectedValueOnce(new Error("synthetic"));
    const wrapped = await test.tapped.getClient();
    await expect(
      (wrapped.call as (m: string, r: unknown) => Promise<unknown>)("enqueueChatMessage", {}),
    ).rejects.toThrow("synthetic");
    await Promise.resolve();
    expect(test.recorded).toEqual([]);
  });

  it("records each Plan creation step once and where an accepted week came from", async () => {
    const test = tapHarness();
    const card = (step: string, creationId = "creation-a") => ({ creationId, step });
    await test.call(
      "plan_creation.start",
      {},
      { status: "started", outcome: "resumed", planCreation: card("week", "creation-old") },
    );
    await test.call(
      "plan_creation.start",
      {},
      { status: "started", outcome: "created", planCreation: card("goal") },
    );
    await test.call(
      "plan_creation.set",
      { key: "goal", value: { kind: "focus", focus: "climbing", weeks: 8 } },
      { status: "set", planCreation: card("week") },
    );
    await test.call(
      "plan_creation.set",
      { key: "week", value: { source: { kind: "history" }, notes: "synthetic secret words" } },
      { status: "set", planCreation: card("limits") },
    );
    await test.call(
      "plan_creation.set",
      { key: "week", value: { source: { kind: "athlete" } } },
      { status: "rejected", reason: "stale-version", planCreation: card("limits") },
    );
    await test.call(
      "plan_creation.set",
      { key: "limits", value: { rules: [] } },
      { status: "set", planCreation: card("draft") },
    );
    await test.call(
      "plan_creation.set",
      { key: "week", value: { source: { kind: "preset" } } },
      { status: "set", planCreation: card("draft") },
    );
    await test.call(
      "plan_creation.quick_change",
      { change: "start-a-week-later" },
      { status: "set", planCreation: card("draft") },
    );
    await test.call(
      "plan_creation.start",
      {},
      { status: "started", outcome: "created", planCreation: card("goal", "creation-b") },
    );
    expect(test.recorded).toEqual([
      { name: "plan_creation_step_reached", properties: { step: "goal" } },
      { name: "plan_creation_step_reached", properties: { step: "week" } },
      { name: "plan_creation_step_reached", properties: { step: "limits" } },
      { name: "plan_creation_week_accepted", properties: { source: "history" } },
      { name: "plan_creation_step_reached", properties: { step: "draft" } },
      { name: "plan_creation_week_accepted", properties: { source: "preset" } },
      { name: "plan_creation_step_reached", properties: { step: "goal" } },
    ]);
    expect(JSON.stringify(test.recorded)).not.toContain("synthetic secret words");
  });

  it("does not count a step again after the app reopens on an unfinished Plan creation", async () => {
    const test = tapHarness();
    const card = (step: string, creationId = "creation-a") => ({ creationId, step });
    await test.call("listPlanningRequests", {}, { deliveries: [], planCreation: card("draft") });
    await test.call(
      "plan_creation.set",
      { key: "goal", value: { kind: "focus", focus: "endurance", weeks: 12 } },
      { status: "set", planCreation: card("draft") },
    );
    await test.call(
      "plan_creation.activate",
      {},
      { status: "draft-changed", planCreation: card("draft") },
    );
    expect(test.recorded).toEqual([]);

    const reopened = tapHarness();
    await reopened.call(
      "listPlanningRequests",
      {},
      { deliveries: [], planCreation: card("week", "creation-b") },
    );
    await reopened.call(
      "plan_creation.set",
      { key: "week", value: { source: { kind: "history" } } },
      { status: "set", planCreation: card("limits", "creation-b") },
    );
    await reopened.call(
      "plan_creation.start",
      {},
      { status: "started", outcome: "resumed", planCreation: card("limits", "creation-b") },
    );
    await reopened.call(
      "plan_creation.set",
      { key: "limits", value: { rules: [] } },
      { status: "set", planCreation: card("limits", "creation-b") },
    );
    await reopened.call(
      "listPlanningRequests",
      {},
      { deliveries: [], planCreation: card("limits", "creation-b") },
    );
    expect(reopened.recorded).toEqual([
      { name: "plan_creation_step_reached", properties: { step: "limits" } },
      { name: "plan_creation_week_accepted", properties: { source: "history" } },
    ]);
  });

  it("counts the Goal step of a Plan creation the coach opens after the app has started", async () => {
    const test = tapHarness();
    await test.call("listPlanningRequests", {}, { deliveries: [], planCreation: null });
    await test.call(
      "listPlanningRequests",
      {},
      { deliveries: [], planCreation: { creationId: "creation-c", step: "goal" } },
    );
    await test.call(
      "listPlanningRequests",
      {},
      { deliveries: [], planCreation: { creationId: "creation-c", step: "goal" } },
    );
    expect(test.recorded).toEqual([
      { name: "plan_creation_step_reached", properties: { step: "goal" } },
    ]);
  });

  it("records Plans made and workout changes approved or rejected with their size", async () => {
    const test = tapHarness();
    await test.call("plan_creation.activate", {}, { status: "activated", planId: "p" });
    await test.call(
      "plan_creation.activate",
      {},
      { status: "rejected", reason: "not-ready", planCreation: null },
    );
    await test.call(
      "plan.list",
      {},
      {
        changes: [
          { changeId: "c1", diff: [{}, {}, {}] },
          { changeId: "c2", diff: [{}] },
        ],
      },
    );
    await test.call(
      "plan_change.preview",
      {},
      { status: "previewed", change: { changeId: "c3", diff: [{}, {}] } },
    );
    await test.call("plan_change.apply", {}, { status: "applied", changeId: "c1" });
    await test.call("plan_change.apply", {}, { status: "cancelled", changeId: "c2" });
    await test.call("plan_change.apply", {}, { status: "rejected", reason: "not-eligible" });
    await test.call(
      "plan.calendar",
      { action: "approve-change", changeId: "c3" },
      { status: "change-approved" },
    );
    await test.call(
      "plan.calendar",
      { action: "approve-change", changeId: "unknown" },
      { status: "change-approved" },
    );
    expect(test.recorded).toEqual([
      { name: "plan_created" },
      { name: "change_set_decided", properties: { decision: "approved", workout_count: 3 } },
      { name: "change_set_decided", properties: { decision: "rejected", workout_count: 1 } },
      { name: "change_set_decided", properties: { decision: "approved", workout_count: 2 } },
      { name: "change_set_decided", properties: { decision: "approved", workout_count: 0 } },
    ]);
  });

  it("records each Life happened tap and Undo, never as a workout change decision", async () => {
    const test = tapHarness();
    const tap = (option: string) => ({
      action: "life-happened",
      planId: "p",
      expectedVersion: 2,
      workoutId: "w",
      option,
    });
    const applied = {
      status: "life-happened-applied",
      changeId: "t",
      version: 3,
      intervals: "written",
    };
    await test.call("plan.calendar", tap("only-45-min"), applied);
    await test.call("plan.calendar", tap("tired-or-sick"), applied);
    await test.call("plan.calendar", tap("undo"), applied);
    await test.call("plan.calendar", tap("cant-ride"), {
      status: "refused",
      reason: "life-happened-unavailable",
    });
    expect(test.recorded).toEqual([
      { name: "life_happened_applied", properties: { option: "only-45-min" } },
      { name: "life_happened_applied", properties: { option: "tired-or-sick" } },
      { name: "life_happened_undone" },
    ]);
  });

  it("records a tap confirmed over an intervals.icu edit once it is approved", async () => {
    const test = tapHarness();
    await test.call(
      "plan.calendar",
      { action: "life-happened", option: "cant-ride" },
      { status: "life-happened-confirm", changeId: "f" },
    );
    expect(test.recorded).toEqual([]);
    await test.call(
      "plan.calendar",
      { action: "approve-change", changeId: "f" },
      { status: "change-approved" },
    );
    expect(test.recorded).toEqual([
      { name: "life_happened_applied", properties: { option: "cant-ride" } },
    ]);
  });

  it("records nothing when a confirmed tap is turned down with Not now", async () => {
    const test = tapHarness();
    await test.call(
      "plan.calendar",
      { action: "life-happened", option: "only-45-min" },
      { status: "life-happened-confirm", changeId: "n" },
    );
    await test.call("plan_change.apply", {}, { status: "cancelled", changeId: "n" });
    await test.call(
      "plan.list",
      {},
      {
        changes: [
          {
            changeId: "m",
            diff: [{}],
            intent: { kind: "life-happened", rule: { kind: "time-off", offersKeepEasy: false } },
          },
        ],
      },
    );
    await test.call("plan_change.apply", {}, { status: "cancelled", changeId: "m" });
    expect(test.recorded).toEqual([]);
  });

  it("takes a confirmed tap's option from the Plan library after a reload", async () => {
    const test = tapHarness();
    const intent = (rule: Record<string, unknown>) => ({ kind: "life-happened", rule });
    await test.call(
      "plan.list",
      {},
      {
        changes: [
          { changeId: "a", diff: [{}], intent: intent({ kind: "date-duration", minutes: 45 }) },
          {
            changeId: "b",
            diff: [{}],
            intent: intent({ kind: "time-off", offersKeepEasy: true }),
          },
          { changeId: "c", diff: [{}], intent: intent({ kind: "original" }) },
        ],
      },
    );
    for (const changeId of ["a", "b", "c"]) {
      await test.call(
        "plan.calendar",
        { action: "approve-change", changeId },
        { status: "change-approved" },
      );
    }
    expect(test.recorded).toEqual([
      { name: "life_happened_applied", properties: { option: "only-45-min" } },
      { name: "life_happened_applied", properties: { option: "tired-or-sick" } },
      { name: "life_happened_undone" },
    ]);
  });

  it("records a tap confirmed before a restart as Life happened, never as a workout change decision", async () => {
    const before = tapHarness();
    await before.call(
      "plan.calendar",
      { action: "life-happened", option: "tired-or-sick" },
      { status: "life-happened-confirm", changeId: "r" },
    );
    expect(before.recorded).toEqual([]);
    const after = tapHarness();
    await after.call(
      "plan.list",
      {},
      {
        changes: [
          {
            changeId: "r",
            diff: [{}],
            intent: { kind: "life-happened", rule: { kind: "time-off", offersKeepEasy: true } },
          },
          {
            changeId: "u",
            diff: [{}],
            intent: { kind: "life-happened", rule: { kind: "original" } },
          },
        ],
      },
    );
    await after.call(
      "plan.calendar",
      { action: "approve-change", changeId: "r", choice: "replace-edits", shown: [] },
      { status: "change-approved" },
    );
    await after.call("plan_change.apply", {}, { status: "cancelled", changeId: "u" });
    expect(after.recorded).toEqual([
      { name: "life_happened_applied", properties: { option: "tired-or-sick" } },
    ]);
  });

  it("records Keep it easy started and ended early next to the workout change decision", async () => {
    const test = tapHarness();
    await test.call(
      "plan_change.preview",
      {},
      {
        status: "previewed",
        change: { changeId: "k", diff: [{}, {}], intent: { kind: "no-hard-training" } },
      },
    );
    await test.call("plan_change.apply", {}, { status: "applied", changeId: "k" });
    await test.call(
      "plan.list",
      {},
      { changes: [{ changeId: "e", diff: [{}], intent: { kind: "end-no-hard-training" } }] },
    );
    await test.call("plan_change.apply", {}, { status: "applied", changeId: "e" });
    expect(test.recorded).toEqual([
      { name: "change_set_decided", properties: { decision: "approved", workout_count: 2 } },
      { name: "keep_it_easy_decided", properties: { decision: "started" } },
      { name: "change_set_decided", properties: { decision: "approved", workout_count: 1 } },
      { name: "keep_it_easy_decided", properties: { decision: "ended-early" } },
    ]);
  });

  it("hands the original client back on reconnect", async () => {
    const test = tapHarness();
    const wrapped = await test.tapped.getClient();
    expect(await test.tapped.getClient()).toBe(wrapped);
    await test.tapped.reconnect(wrapped);
    expect(test.provider.reconnect).toHaveBeenCalledWith(test.client);
  });
});

describe("usage events from what the athlete opens", () => {
  const recorded: RendererUsageEvent[] = [];
  let stop: () => void = () => undefined;

  beforeEach(() => {
    recorded.length = 0;
    useEnduragentStore.setState({
      activeView: "chat",
      onboarding: CLOSED_ONBOARDING,
      onboardingStartupSettled: false,
      rideReview: RIDE_REVIEW_NONE,
    });
  });

  afterEach(() => {
    stop();
    useEnduragentStore.setState({
      activeView: "chat",
      onboarding: CLOSED_ONBOARDING,
      onboardingStartupSettled: false,
      rideReview: RIDE_REVIEW_NONE,
      usage: USAGE_SURFACE_START,
    });
  });

  it("records each page once when it opens, only after setup", () => {
    stop = followUsageEvents(useEnduragentStore, { record: (event) => recorded.push(event) });
    useEnduragentStore.setState({ activeView: "settings" });
    expect(recorded).toEqual([]);

    useEnduragentStore.setState({ onboarding: READY_ONBOARDING });
    useEnduragentStore.setState({ activeView: "settings" });
    useEnduragentStore.setState({ activeView: "calendar" });
    useEnduragentStore.setState({ activeView: "calendar" });
    expect(recorded).toEqual([
      { name: "page_opened", properties: { page: "settings" } },
      { name: "page_opened", properties: { page: "calendar" } },
    ]);
  });

  it("records an Activity review once per ride shown", () => {
    useEnduragentStore.setState({ onboarding: READY_ONBOARDING });
    stop = followUsageEvents(useEnduragentStore, { record: (event) => recorded.push(event) });
    recorded.length = 0;
    const ready = (activityId: string) =>
      ({ kind: "ready", activityId, review: {}, asking: {}, note: {} }) as never;
    useEnduragentStore.setState({ activeView: "activity-review", rideReview: ready("a1") });
    useEnduragentStore.setState({ rideReview: ready("a1") });
    useEnduragentStore.setState({ rideReview: { kind: "loading", activityId: "a2" } });
    useEnduragentStore.setState({ rideReview: ready("a2") });
    expect(recorded.filter((event) => event.name === "activity_review_opened")).toHaveLength(2);
  });

  it("records new connections but not the ones already there at startup", () => {
    const loaded = (provider: string | null, intervals: boolean) =>
      ({
        ...READY_ONBOARDING,
        readiness: { provider: provider !== null, trainingData: intervals },
        configuration: provider === null ? null : { active: { provider, model: "m" } },
        wizard: {
          ...READY_ONBOARDING.wizard,
          credentialStatus: {
            ...READY_ONBOARDING.wizard.credentialStatus,
            "intervals-icu": intervals ? "configured" : "missing",
          },
        },
      }) as never;
    useEnduragentStore.setState({ onboarding: loaded("anthropic", false) });
    stop = followUsageEvents(useEnduragentStore, { record: (event) => recorded.push(event) });
    useEnduragentStore.setState({ onboardingStartupSettled: true });
    expect(recorded.filter((event) => event.name !== "page_opened")).toEqual([]);

    useEnduragentStore.setState({ onboarding: loaded("openai", true) });
    useEnduragentStore.setState({ onboarding: loaded("openai", true) });
    expect(recorded.filter((event) => event.name !== "page_opened")).toEqual([
      { name: "provider_connected", properties: { provider: "openai" } },
      { name: "intervals_connected" },
    ]);
  });
});

describe("usage notice placement", () => {
  it("holds the composer slot only on Chat while the notice or Undo shows", () => {
    const base = {
      onboarding: READY_ONBOARDING,
      settings: useEnduragentStore.getState().settings,
      usage: { ...USAGE_SURFACE_START, view: PENDING },
    };
    expect(usageNoticeHoldsComposerSlot({ ...base, activeView: "chat" })).toBe(true);
    expect(usageNoticeHoldsComposerSlot({ ...base, activeView: "calendar" })).toBe(false);
    expect(usageNoticeCardVisible({ ...base, onboarding: CLOSED_ONBOARDING })).toBe(false);
    const answered = { ...PENDING, noticePending: false, noticeAcknowledged: true };
    expect(
      usageNoticeHoldsComposerSlot({
        ...base,
        activeView: "chat",
        usage: { ...USAGE_SURFACE_START, view: answered },
      }),
    ).toBe(false);
    expect(
      usageNoticeHoldsComposerSlot({
        ...base,
        activeView: "chat",
        usage: { ...USAGE_SURFACE_START, view: { ...answered, sharing: false }, undoVisible: true },
      }),
    ).toBe(true);
  });

  it("drops the Undo line as soon as sharing is back on from anywhere", () => {
    const answered = { ...PENDING, noticePending: false, noticeAcknowledged: true };
    expect(
      usageNoticeCardVisible({
        onboarding: READY_ONBOARDING,
        settings: useEnduragentStore.getState().settings,
        usage: { ...USAGE_SURFACE_START, view: { ...answered, sharing: true }, undoVisible: true },
      }),
    ).toBe(false);
  });
});
