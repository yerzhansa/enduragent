import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopCoachClient, DesktopCoachClientProvider } from "../src/coach-client";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { CLOSED_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import {
  USAGE_SURFACE_START,
  usageSharingActive,
  type UsageSurfaceState,
} from "../src/state/usage-slice";
import { RIDE_REVIEW_NONE } from "../src/activity-review/review-controller";
import { createUsageEventsController } from "../src/usage-events/controller";
import { tapUsageEvents } from "../src/usage-events/rpc-tap";
import type {
  RendererUsageEvent,
  UsageEventsBridge,
  UsageEventsChange,
  UsageEventsView,
} from "../src/usage-events/types";
import { followUsageEvents } from "../src/usage-events/wiring";
import { READY_ONBOARDING } from "./onboarding-fixture";

const SHARING_ON: UsageEventsView = {
  canSend: true,
  sharing: true,
  lock: null,
  checkInOffBy: null,
};

function viewAfter(view: UsageEventsView, change: UsageEventsChange): UsageEventsView {
  return { ...view, sharing: change.sharing };
}

function controllerHarness(start: UsageEventsView = SHARING_ON) {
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
  const controller = createUsageEventsController({
    bridge,
    publish: (state) => published.push(state),
  });
  const latest = (): UsageSurfaceState => published.at(-1) ?? USAGE_SURFACE_START;
  const flush = async (): Promise<void> => {
    for (let index = 0; index < 10; index += 1) await Promise.resolve();
  };
  return { controller, bridge, changes, published, latest, flush };
}

describe("usage events controller", () => {
  it("reads the sharing state and updates it through setSharing", async () => {
    const test = controllerHarness();
    await test.controller.start();
    expect(test.latest().view).toEqual(SHARING_ON);

    test.controller.actions.setSharing(false);
    await test.flush();
    expect(test.changes).toEqual([{ kind: "sharing", sharing: false }]);
    expect(test.latest()).toEqual({
      view: { ...SHARING_ON, sharing: false },
      busy: false,
    });

    test.controller.actions.setSharing(true);
    await test.flush();
    expect(test.changes).toEqual([
      { kind: "sharing", sharing: false },
      { kind: "sharing", sharing: true },
    ]);
    expect(test.latest()).toEqual({
      view: SHARING_ON,
      busy: false,
    });
  });

  it("stays usable when the bridge fails, rereads the latest view, and stops after dispose", async () => {
    const test = controllerHarness();
    vi.mocked(test.bridge.changeUsageEvents).mockRejectedValueOnce(new Error("synthetic"));
    vi.mocked(test.bridge.recordUsageEvent).mockRejectedValueOnce(new Error("synthetic"));
    await test.controller.start();
    test.controller.actions.setSharing(false);
    test.controller.record({ name: "message_sent" });
    await test.flush();
    expect(test.latest()).toEqual({ busy: false, view: SHARING_ON });

    test.controller.dispose();
    const count = test.published.length;
    test.controller.record({ name: "message_sent" });
    test.controller.actions.setSharing(false);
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
  it("MessageSentOnlyWhenSent: leaves message_sent to the daemon, so saving a message records nothing", async () => {
    const test = tapHarness();
    await test.call("enqueueChatMessage", { text: "synthetic secret words" }, { accepted: true });
    await test.call("resumeChatQueue", { chatId: "desktop" }, { snapshot: {} });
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
      {
        creationId: "creation-a",
        key: "week",
        value: { source: { kind: "history" }, notes: "synthetic secret words" },
      },
      { status: "set", planCreation: card("limits") },
    );
    await test.call(
      "plan_creation.set",
      { creationId: "creation-a", key: "week", value: { source: { kind: "athlete" } } },
      { status: "rejected", reason: "stale-version", planCreation: card("limits") },
    );
    await test.call(
      "plan_creation.set",
      { key: "limits", value: { rules: [] } },
      { status: "set", planCreation: card("draft") },
    );
    await test.call(
      "plan_creation.set",
      { creationId: "creation-a", key: "week", value: { source: { kind: "preset" } } },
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
      { name: "plan_creation_week_accepted", properties: { source: "history" } },
      { name: "plan_creation_step_reached", properties: { step: "limits" } },
      { name: "plan_creation_step_reached", properties: { step: "draft" } },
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
      { creationId: "creation-b", key: "week", value: { source: { kind: "history" } } },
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
      { name: "plan_creation_week_accepted", properties: { source: "history" } },
      { name: "plan_creation_step_reached", properties: { step: "limits" } },
    ]);
  });

  it("counts the accepted week once for a creation, at the week step, and never a Draft chip", async () => {
    const test = tapHarness();
    const card = (step: string) => ({ creationId: "creation-w", step });
    const week = (kind: string) => ({
      creationId: "creation-w",
      key: "week",
      value: { source: { kind } },
    });
    await test.call(
      "plan_creation.start",
      {},
      { status: "started", outcome: "created", planCreation: card("week") },
    );
    await test.call("plan_creation.set", week("preset"), {
      status: "set",
      planCreation: card("draft"),
    });
    for (let chip = 0; chip < 4; chip += 1)
      await test.call("plan_creation.set", week("athlete"), {
        status: "set",
        planCreation: card("draft"),
      });
    expect(test.recorded.filter(({ name }) => name === "plan_creation_week_accepted")).toEqual([
      { name: "plan_creation_week_accepted", properties: { source: "preset" } },
    ]);
  });

  it("counts a Plan once when the same activation is answered twice", async () => {
    const test = tapHarness();
    const activated = { status: "activated", creationId: "creation-r", planId: "plan-r" };
    await test.call("plan_creation.activate", { creationId: "creation-r" }, activated);
    await test.call("plan_creation.activate", { creationId: "creation-r" }, activated);
    expect(test.recorded).toEqual([{ name: "plan_created" }]);
  });

  it("with the new Chat, the first Plan list counts no step of a creation it finds open", async () => {
    const test = tapHarness();
    const card = (step: string) => ({ creationId: "creation-d", step });
    await test.call("plan.list", {}, { changes: [], creation: card("draft") });
    await test.call(
      "plan_creation.set",
      { key: "goal", value: { kind: "focus", focus: "endurance", weeks: 12 } },
      { status: "set", planCreation: card("draft") },
    );
    await test.call("plan.list", {}, { changes: [], creation: null });
    await test.call(
      "plan.list",
      {},
      { changes: [], creation: { creationId: "creation-e", step: "goal" } },
    );
    expect(test.recorded).toEqual([
      { name: "plan_creation_step_reached", properties: { step: "goal" } },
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
      {
        name: "change_set_decided",
        properties: { decision: "approved", workout_count: 3, kind: "plan" },
      },
      {
        name: "change_set_decided",
        properties: { decision: "rejected", workout_count: 1, kind: "plan" },
      },
      {
        name: "change_set_decided",
        properties: { decision: "approved", workout_count: 2, kind: "plan" },
      },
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
      {
        name: "change_set_decided",
        properties: { decision: "approved", workout_count: 2, kind: "plan" },
      },
      { name: "keep_it_easy_decided", properties: { decision: "started" } },
      {
        name: "change_set_decided",
        properties: { decision: "approved", workout_count: 1, kind: "plan" },
      },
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

  it("records each page once when it opens, with no AI or rides set up", () => {
    stop = followUsageEvents(useEnduragentStore, { record: (event) => recorded.push(event) });
    useEnduragentStore.setState({ activeView: "settings" });
    useEnduragentStore.setState({ activeView: "settings" });
    useEnduragentStore.setState({ activeView: "calendar" });
    useEnduragentStore.setState({ activeView: "calendar" });
    expect(recorded).toEqual([
      { name: "page_opened", properties: { page: "chat" } },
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

describe("usage events from the first-run funnel", () => {
  const recorded: RendererUsageEvent[] = [];
  let stop: () => void = () => undefined;
  const funnel = (): RendererUsageEvent[] =>
    recorded.filter((event) => event.name === "setup_shown" || event.name === "sign_in_started");
  const loaded = (provider: string | null) =>
    ({
      ...READY_ONBOARDING,
      readiness: { provider: provider !== null, trainingData: false },
      configuration: provider === null ? null : { active: { provider, model: "m" } },
    }) as never;

  beforeEach(() => {
    recorded.length = 0;
    useEnduragentStore.setState({
      activeView: "chat",
      onboarding: CLOSED_ONBOARDING,
      onboardingStartupSettled: false,
      freeCoachFlows: FREE_COACH_FLOWS_START,
    });
  });

  afterEach(() => {
    stop();
    useEnduragentStore.setState({
      activeView: "chat",
      onboarding: CLOSED_ONBOARDING,
      onboardingStartupSettled: false,
      freeCoachFlows: FREE_COACH_FLOWS_START,
    });
  });

  it("records the Setup card once when it is shown, and never for a connected athlete", () => {
    stop = followUsageEvents(useEnduragentStore, { record: (event) => recorded.push(event) });
    expect(funnel()).toEqual([]);
    useEnduragentStore.setState({ onboarding: loaded(null), onboardingStartupSettled: true });
    useEnduragentStore.setState({ activeView: "settings" });
    useEnduragentStore.setState({ activeView: "chat" });
    expect(funnel()).toEqual([{ name: "setup_shown" }]);

    stop();
    recorded.length = 0;
    useEnduragentStore.setState({ onboarding: loaded("anthropic") });
    stop = followUsageEvents(useEnduragentStore, { record: (event) => recorded.push(event) });
    expect(funnel()).toEqual([]);
  });

  it("records each sign-in once when its browser step starts", () => {
    const base = loaded(null) as unknown as typeof READY_ONBOARDING;
    useEnduragentStore.setState({ onboarding: base, onboardingStartupSettled: true });
    stop = followUsageEvents(useEnduragentStore, { record: (event) => recorded.push(event) });
    recorded.length = 0;

    const openRouter = {
      ...base,
      openRouter: {
        ...base.openRouter,
        signIn: { phase: "waiting-for-browser", operationId: "op-1" },
      },
    } as never;
    useEnduragentStore.setState({ onboarding: openRouter });
    useEnduragentStore.setState({
      onboarding: {
        ...base,
        openRouter: {
          ...base.openRouter,
          signIn: { phase: "completing-sign-in", operationId: "op-1" },
        },
      } as never,
    });
    useEnduragentStore.setState({ onboarding: base });
    useEnduragentStore.setState({
      onboarding: {
        ...base,
        wizard: { ...base.wizard, chatGptLoginPhase: "waiting-for-browser" },
      } as never,
    });
    useEnduragentStore.setState({ onboarding: base });
    useEnduragentStore.setState({
      onboarding: {
        ...base,
        intervalsSignIn: { phase: "waiting-for-browser", athleteName: null },
      } as never,
    });
    useEnduragentStore.setState({ onboarding: base });
    useEnduragentStore.setState({
      freeCoachFlows: { ...FREE_COACH_FLOWS_START, running: "sign-in" },
    });
    useEnduragentStore.setState({
      freeCoachFlows: { ...FREE_COACH_FLOWS_START, running: "sign-out" },
    });

    expect(funnel()).toEqual([
      { name: "sign_in_started", properties: { service: "openrouter" } },
      { name: "sign_in_started", properties: { service: "chatgpt" } },
      { name: "sign_in_started", properties: { service: "intervals" } },
      { name: "sign_in_started", properties: { service: "google" } },
    ]);
  });

  it("records one ChatGPT sign-in across the browser step and activation, and none for activation alone", () => {
    const base = loaded(null) as unknown as typeof READY_ONBOARDING;
    const chatGpt = (chatGptLoginPhase: string, chatGptRuntimeState: string) =>
      ({ ...base, wizard: { ...base.wizard, chatGptLoginPhase, chatGptRuntimeState } }) as never;
    useEnduragentStore.setState({
      onboarding: chatGpt("idle", "inactive"),
      onboardingStartupSettled: true,
    });
    stop = followUsageEvents(useEnduragentStore, { record: (event) => recorded.push(event) });
    recorded.length = 0;

    useEnduragentStore.setState({ onboarding: chatGpt("waiting-for-browser", "inactive") });
    useEnduragentStore.setState({ onboarding: chatGpt("completing-sign-in", "inactive") });
    useEnduragentStore.setState({ onboarding: chatGpt("idle", "inactive") });
    useEnduragentStore.setState({ onboarding: chatGpt("idle", "activating") });
    useEnduragentStore.setState({ onboarding: chatGpt("idle", "inactive") });
    expect(funnel()).toEqual([{ name: "sign_in_started", properties: { service: "chatgpt" } }]);

    recorded.length = 0;
    useEnduragentStore.setState({ onboarding: chatGpt("idle", "activating") });
    useEnduragentStore.setState({ onboarding: chatGpt("idle", "inactive") });
    expect(funnel()).toEqual([]);
  });
});

describe("usage sharing selector and privacy navigation", () => {
  afterEach(() => {
    useEnduragentStore.setState({
      activeView: "chat",
      usage: USAGE_SURFACE_START,
      privacyFocusRequested: false,
    });
  });

  it("reports usageSharingActive only when canSend is true, unlocked, and sharing is on", () => {
    expect(usageSharingActive({ usage: USAGE_SURFACE_START })).toBe(false);
    expect(usageSharingActive({ usage: { view: SHARING_ON, busy: false } })).toBe(true);
    expect(
      usageSharingActive({ usage: { view: { ...SHARING_ON, canSend: false }, busy: false } }),
    ).toBe(false);
    expect(
      usageSharingActive({ usage: { view: { ...SHARING_ON, sharing: false }, busy: false } }),
    ).toBe(false);
    expect(
      usageSharingActive({
        usage: {
          view: { ...SHARING_ON, lock: { kind: "variable", variable: "DO_NOT_TRACK=1" } },
          busy: false,
        },
      }),
    ).toBe(false);
  });

  it("opens Settings and requests focus on the Privacy section", () => {
    useEnduragentStore.setState({ activeView: "chat", privacyFocusRequested: false });
    useEnduragentStore.getState().openPrivacySettings();
    expect(useEnduragentStore.getState().activeView).toBe("settings");
    expect(useEnduragentStore.getState().privacyFocusRequested).toBe(true);

    useEnduragentStore.getState().consumePrivacyFocusRequest();
    expect(useEnduragentStore.getState().privacyFocusRequested).toBe(false);
  });

  it("clears a pending Privacy focus request when navigating away from Settings", () => {
    useEnduragentStore.setState({ activeView: "chat", privacyFocusRequested: false });
    useEnduragentStore.getState().openPrivacySettings();
    expect(useEnduragentStore.getState().activeView).toBe("settings");
    expect(useEnduragentStore.getState().privacyFocusRequested).toBe(true);

    useEnduragentStore.getState().setActiveView("settings");
    expect(useEnduragentStore.getState().privacyFocusRequested).toBe(true);

    useEnduragentStore.getState().setActiveView("chat");
    expect(useEnduragentStore.getState().activeView).toBe("chat");
    expect(useEnduragentStore.getState().privacyFocusRequested).toBe(false);
  });
});
