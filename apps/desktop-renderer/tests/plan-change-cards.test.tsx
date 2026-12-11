import { PlanChangeIntentSchema } from "@enduragent/coach-contract";
import { renderLocalized as render, renderWithCatalog } from "./language-harness";
import type {
  ListPlansResult,
  PlanChangeModel,
  PlanChangePendingCheck,
  PlanChangeWorkout,
} from "@enduragent/coach-contract";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createChatController } from "../src/chat/controller";
import { createChatViewAdapter } from "../src/state/adapters/chat";
import {
  EMPTY_CHAT_SURFACE,
  PLAN_CHANGES_PAUSED_NOTICE,
  PLAN_CHANGES_RESUMED_NOTICE,
  currentPlanChangeCardsVisible,
  planChangeCardsAllowed,
  type ChatActions,
} from "../src/state/chat-slice";
import { useEnduragentStore } from "../src/state/store";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { ChatView } from "../src/ui/chat/ChatView";
import {
  CurrentPlanChangeCards,
  PlanChangeCard,
  PlanChangeNotice,
} from "../src/ui/chat/PlanChangeCards";
import { EMPTY_CHAT_STATE } from "../src/turn-state";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";

function PlanChangeCards(): ReactElement | null {
  const { say } = usePhrasebook();
  const library = useEnduragentStore((state) => state.planLibrary.value);
  const surface = useEnduragentStore((state) => state.planChange);
  if (!planChangeCardsAllowed(surface, library) || library === null) return null;
  const changes = [...library.changes].sort(
    (left, right) => Number(right.status === "pending") - Number(left.status === "pending"),
  );
  return (
    <section aria-label={say("chat.planChange.section")} className="grid min-w-0 gap-4">
      {currentPlanChangeCardsVisible(surface, library) ? <CurrentPlanChangeCards /> : null}
      {changes.map((change) => (
        <PlanChangeCard key={change.changeId} change={change} />
      ))}
    </section>
  );
}

function stubActions(): ChatActions {
  return {
    closePlanChange: vi.fn(),
    previewPlanChange: vi.fn(),
    applyPlanChange: vi.fn(),
    submit: vi.fn(async () => true),
    chooseAttachments: vi.fn(),
    pasteAttachment: vi.fn(),
    receiveAttachmentAdmissions: vi.fn(),
    saveAttachmentDraftText: vi.fn(),
    removeAttachment: vi.fn(),
    retryAttachment: vi.fn(),
    selectAttachmentWorkout: vi.fn(),
    retryPlanCreationLoad: vi.fn(),
    startPlanCreation: vi.fn(),
    setPlanCreation: vi.fn(),
    quickChangePlanCreation: vi.fn(),
    editPlanCreationStep: vi.fn(),
    readPlanCreationLimits: vi.fn(),
    removePlanCreationLimit: vi.fn(),
    confirmPlanCreationLimits: vi.fn(),
    openPlanCreation: vi.fn(),
    openPlanCreationDiscard: vi.fn(),
    cancelPlanCreationDiscard: vi.fn(),
    confirmPlanCreationDiscard: vi.fn(),
    openPlanCreationActivate: vi.fn(),
    cancelPlanCreationActivate: vi.fn(),
    confirmPlanCreationActivate: vi.fn(),
    stop: vi.fn(),
    removeQueued: vi.fn(),
    runQueuedCommand: vi.fn(),
    retryQueuedTurn: vi.fn(),
    retry: vi.fn(),
    discardRetry: vi.fn(),
    loadEarlier: vi.fn(),
    loadLater: vi.fn(),
    loadTimelineWindow: vi.fn(),
    searchTimeline: vi.fn(),
    listTimelineDays: vi.fn(),
    retryHydration: vi.fn(),
    retryMigration: vi.fn(),
    retryDecision: vi.fn(),
    retryFirstSync: vi.fn(),
    openOpenRouterCredits: vi.fn(),
    recheckHeldAi: vi.fn(),
    answerDecision: vi.fn(),
    skipDecision: vi.fn(),
  };
}

const active: NonNullable<ListPlansResult["active"]> = {
  supportingEventCandidates: [],
  planId: "active-change",
  version: 7,
  name: "Build steady power",
  start: "1998-09-07",
  end: "1998-10-04",
  weeks: 4,
  status: "active",
  closeReason: null,
  closedAt: null,
  activatedAt: "1998-09-07",
  todayChoice: null,
  calendar: { status: "pending", window: null, currentThrough: null, error: null },
  creationId: null,
};
const workout: PlanChangeWorkout = {
  id: "workout-one",
  name: "Endurance ride",
  kind: "endurance",
  date: "1998-09-09",
  minutes: 60,
  pinned: false,
  guidance: "Ride comfortably",
  power: null,
};
const nextWorkout: PlanChangeWorkout = { ...workout, id: "workout-two", date: "1998-09-16" };

function change(patch: Partial<PlanChangeModel> = {}): PlanChangeModel {
  return {
    changeId: "change-pending",
    planId: active.planId,
    baseRevisionNumber: 1,
    status: "pending",
    title: "Limit Wednesday training",
    intent: { kind: "weekday-duration", day: 3, minutes: 30 },
    diff: [
      { workoutId: workout.id, before: workout, after: { ...workout, minutes: 30 } },
      { workoutId: nextWorkout.id, before: nextWorkout, after: { ...nextWorkout, minutes: 30 } },
    ],
    totals: {
      before: { plan: 1234, weeks: [{ number: 1, minutes: 321 }] },
      after: { plan: 1204, weeks: [{ number: 1, minutes: 291 }] },
    },
    supersedes: null,
    supersededBy: null,
    resultRevisionNumber: null,
    undo: null,
    confidence: "Confirmed schedule limits",
    premises: [
      {
        id: "premise-one",
        label: "Wednesday limit",
        source: "Your confirmed request",
        value: { kind: "weekday-duration", day: 3, minutes: 30 },
      },
    ],
    ...patch,
  };
}

function ulidAt(occurredAtMs: number): string {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let remaining = occurredAtMs;
  let time = "";
  for (let index = 0; index < 10; index += 1) {
    time = alphabet[remaining % 32]! + time;
    remaining = Math.floor(remaining / 32);
  }
  return `${time}${"0".repeat(16)}`;
}
function setChanges(changes: PlanChangeModel[]): void {
  act(() =>
    useEnduragentStore.setState({
      planLibrary: {
        status: "ready",
        value: {
          calendarConnected: false,
          legacy: null,
          active,
          creation: null,
          closed: [],
          pendingChangeCheck: null,
          changesPaused: null,
          changes,
        },
      },
    }),
  );
}
function patchChange(
  patch: Partial<ReturnType<typeof useEnduragentStore.getState>["planChange"]>,
): void {
  act(() =>
    useEnduragentStore.setState({
      planChange: { ...useEnduragentStore.getState().planChange, ...patch },
    }),
  );
}

function connectController(result: unknown, refresh: () => Promise<void>) {
  const call = vi.fn().mockResolvedValue(result);
  const controller = createChatController({
    clients: {
      getClient: vi.fn().mockResolvedValue({ call }),
      reconnect: vi.fn().mockResolvedValue({ call }),
      onConnectionOpen: () => () => {},
      close: vi.fn(),
    },
    view: { render: vi.fn() },
    refreshTrainingContext: async () => {},
    refreshSpend: async () => {},
    readPlanLibrary: () => useEnduragentStore.getState().planLibrary.value,
    readPlanChange: () => useEnduragentStore.getState().planChange,
    publishPlanChange: (planChange) => useEnduragentStore.setState({ planChange }),
    refreshPlanLibrary: refresh,
  });
  useEnduragentStore.setState({
    chatActions: { ...stubActions(), applyPlanChange: controller.applyPlanChange },
  });
  return { controller, call };
}

beforeEach(() => {
  useEnduragentStore.setState({
    activeView: "chat",
    chat: EMPTY_CHAT_SURFACE,
    chatActions: stubActions(),
    planChange: {
      open: true,
      textRouting: false,
      planId: active.planId,
      busy: false,
      error: null,
      notice: null,
      focusRequest: null,
    },
    planLibrary: {
      status: "ready",
      value: {
        calendarConnected: false,
        legacy: null,
        active,
        creation: null,
        closed: [],
        pendingChangeCheck: null,
        changesPaused: null,
        changes: [],
      },
    },
    planLibraryActions: null,
    calendarActions: null,
  });
});

describe("Plan Change cards", () => {
  it("reads Plan change actions, status and differences from an injected Italian catalog", async () => {
    useEnduragentStore.setState((state) => ({
      settings: { ...state.settings, language: { status: "ready", value: "it" } },
    }));
    setChanges([change()]);
    await renderWithCatalog(<PlanChangeCards />, {
      chat: {
        planChange: {
          section: "Modifiche al piano",
          title: "Modifica al piano",
          status: { pending: "In attesa" },
          apply: "Applica al piano",
          planTotals: "Totali del piano",
          minuteDifference: "Da {{before}} a {{after}} minuti",
          calendar: { local: "Solo locale" },
        },
      },
    });
    expect(screen.getByRole("region", { name: "Modifiche al piano" })).toBeInTheDocument();
    expect(screen.getByText("In attesa")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Applica al piano" })).toBeInTheDocument();
    expect(screen.getByText("Da 1234 a 1204 minuti")).toBeInTheDocument();
    expect(screen.queryByText("Solo locale")).toBeNull();
  });

  it("reads the persisted typed request from pending Change evidence after remount", async () => {
    const text = "wednesdays at most 30 minutes";
    setChanges([
      change({
        premises: [
          {
            id: "request",
            label: "Your request",
            source: "Your message",
            value: { kind: "text", text },
          },
        ],
      }),
    ]);
    const view = render(<PlanChangeCards />);
    view.unmount();
    render(
      <>
        <PlanChangeNotice />
        <PlanChangeCards />
      </>,
    );

    await userEvent.click(screen.getByRole("button", { name: "View evidence" }));

    expect(
      within(screen.getByRole("table", { name: "Source details" })).getByRole("cell", {
        name: text,
      }),
    ).toBeVisible();
  });

  function setTodayChoice(
    todayChoice: NonNullable<ListPlansResult["active"]>["todayChoice"],
  ): void {
    const value = useEnduragentStore.getState().planLibrary.value;
    if (!value?.active) throw new Error("Missing active Plan");
    const activePlan = value.active;
    act(() =>
      useEnduragentStore.setState({
        planLibrary: {
          status: "ready",
          value: { ...value, active: { ...activePlan, todayChoice } },
        },
      }),
    );
  }

  it("shows host-eligible Workouts and previews the selected row", async () => {
    setTodayChoice({
      date: "1998-09-07",
      dayStartMs: 905_126_400_000,
      eligible: [
        { workoutId: "easy", name: "Easy ride", minutes: 30, kind: "endurance" },
        { workoutId: "steady", name: "Steady ride", minutes: 45, kind: "endurance" },
      ],
      blocked: [
        { workoutId: "hard", name: "Hill repeats", reason: "No hard training today." },
        { workoutId: "long", name: "Long ride", reason: "Today is limited to 45 minutes." },
      ],
      reason: null,
    });
    render(
      <>
        <PlanChangeNotice />
        <PlanChangeCards />
      </>,
    );
    const card = screen.getByRole("region", { name: "Choose one eligible Workout" });
    expect(within(card).getByText("Today")).toBeVisible();
    expect(within(card).getByText("Easy ride · 30 min")).toBeVisible();
    expect(within(card).getByText("Steady ride · 45 min")).toBeVisible();
    expect(within(card).getByText("No hard training today.")).toBeVisible();
    expect(within(card).getByText("Today is limited to 45 minutes.")).toBeVisible();
    expect(within(card).queryByRole("button", { name: "Review Hill repeats" })).toBeNull();
    await userEvent.click(within(card).getByRole("button", { name: "Review Steady ride" }));
    expect(
      useEnduragentStore.getState().chatActions?.previewPlanChange,
    ).toHaveBeenCalledExactlyOnceWith({
      kind: "choose-workout",
      workoutId: "steady",
    });
  });

  it("shows the Plan-level blocker when no Workout is eligible", () => {
    setTodayChoice({
      date: "1998-09-07",
      dayStartMs: 905_126_400_000,
      eligible: [],
      blocked: [],
      reason: "Today already belongs to a dated Workout.",
    });
    render(<PlanChangeCards />);
    const card = screen.getByRole("region", { name: "Choose one eligible Workout" });
    expect(within(card).getByText("Today already belongs to a dated Workout.")).toBeVisible();
    expect(within(card).queryByRole("button")).toBeNull();
  });

  it("omits the Today card when the host exposes no choice", () => {
    render(<PlanChangeCards />);
    expect(screen.queryByRole("region", { name: "Choose one eligible Workout" })).toBeNull();
  });

  it.each(["busy", "paused", "disconnected"])("disables daily review while %s", (state) => {
    setTodayChoice({
      date: "1998-09-07",
      dayStartMs: 905_126_400_000,
      eligible: [{ workoutId: "easy", name: "Easy ride", minutes: 30, kind: "endurance" }],
      blocked: [],
      reason: null,
    });
    if (state === "busy") patchChange({ busy: true });
    if (state === "disconnected") useEnduragentStore.setState({ chatActions: null });
    if (state === "paused") {
      const value = useEnduragentStore.getState().planLibrary.value;
      if (!value) throw new Error("Missing library");
      useEnduragentStore.setState({
        planLibrary: {
          status: "ready",
          value: { ...value, changesPaused: { reason: "sync-stale", lastSuccessfulSyncAtMs: 0 } },
        },
      });
    }
    render(<PlanChangeCards />);
    expect(screen.getByRole("button", { name: "Review Easy ride" })).toBeDisabled();
  });

  it("shows the daily choice guarantee beside the exact date difference", () => {
    setChanges([
      change({
        title: "Choose a Workout for today",
        intent: { kind: "choose-workout", workoutId: workout.id },
        details: "Only this Workout will receive today’s date after confirmation.",
        diff: [
          {
            workoutId: workout.id,
            before: { ...workout, date: null },
            after: { ...workout, date: "1998-09-07" },
          },
        ],
      }),
    ]);
    render(<PlanChangeCards />);
    const card = screen.getByRole("region", { name: "Choose a Workout for today" });
    expect(
      within(card).getByText("Only this Workout will receive today’s date after confirmation."),
    ).toBeVisible();
    expect(within(card).getByText("Undated · 60 min → 7 Sept 1998 · 60 min")).toBeVisible();
    expect(within(card).getByRole("button", { name: "Apply to Plan" })).toBeEnabled();
  });

  it("announces recovery when a paused library loaded before the surface opened turns fresh", () => {
    setChanges([]);
    patchChange({ open: false, notice: null });
    const value = useEnduragentStore.getState().planLibrary.value;
    if (!value) throw new Error("Missing library");
    act(() =>
      useEnduragentStore.getState().setPlanLibrary({
        status: "ready",
        value: { ...value, changesPaused: { reason: "sync-stale", lastSuccessfulSyncAtMs: 0 } },
      }),
    );
    expect(useEnduragentStore.getState().planChange.notice).toBeNull();
    patchChange({ open: true, planId: active.planId });
    render(
      <>
        <PlanChangeNotice />
        <PlanChangeCards />
      </>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(PLAN_CHANGES_PAUSED_NOTICE);
    act(() => useEnduragentStore.getState().setPlanLibrary({ status: "ready", value }));
    expect(screen.getByRole("status")).toHaveTextContent(PLAN_CHANGES_RESUMED_NOTICE);
  });

  it.each(["preview", "apply"] as const)(
    "recovers after a sync-stale %s rejection and a failed library refresh",
    async (action) => {
      setChanges([change()]);
      const value = useEnduragentStore.getState().planLibrary.value;
      if (!value) throw new Error("Missing library");
      const refresh = vi.fn(async () => {
        useEnduragentStore.getState().setPlanLibrary({ status: "unavailable", value });
        throw new Error("unavailable");
      });
      const { controller } = connectController(
        { status: "rejected", reason: "sync-stale" },
        refresh,
      );
      render(
        <>
          <PlanChangeNotice />
          <PlanChangeCards />
        </>,
      );
      await act(async () => {
        if (action === "preview")
          await controller.previewPlanChange(PlanChangeIntentSchema.parse(change().intent));
        else await controller.applyPlanChange("apply");
      });
      expect(refresh).toHaveBeenCalledOnce();
      expect(useEnduragentStore.getState().planLibrary).toEqual({ status: "unavailable", value });
      expect(value.changesPaused).toBeNull();
      expect(screen.getByRole("status")).toHaveTextContent(PLAN_CHANGES_PAUSED_NOTICE);
      act(() => useEnduragentStore.getState().setPlanLibrary({ status: "ready", value }));
      expect(screen.getByRole("status")).toHaveTextContent(PLAN_CHANGES_RESUMED_NOTICE);
      patchChange({ notice: "Review the exact changes before confirming." });
      act(() => useEnduragentStore.getState().setPlanLibrary({ status: "ready", value }));
      expect(screen.getByRole("status")).toHaveTextContent(
        "Review the exact changes before confirming.",
      );
      controller.dispose();
    },
  );

  it("keeps Change history visible and focuses the pause notice after cancelling", async () => {
    setChanges([change()]);
    const value = useEnduragentStore.getState().planLibrary.value;
    if (!value) throw new Error("Missing library");
    const pausedLibrary: ListPlansResult = {
      ...value,
      pendingChangeCheck: null,
      changesPaused: { reason: "sync-stale", lastSuccessfulSyncAtMs: 900000000000 },
    };
    useEnduragentStore.getState().setPlanLibrary({ status: "ready", value: pausedLibrary });
    const { controller, call } = connectController(
      { status: "cancelled", changeId: change().changeId, version: 8 },
      async () => {
        useEnduragentStore.getState().setPlanLibrary({
          status: "ready",
          value: { ...pausedLibrary, changes: [change({ status: "cancelled" })] },
        });
      },
    );
    useEnduragentStore.setState({ runtimeReady: true, onboarding: READY_ONBOARDING });
    render(<ChatView />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(call).toHaveBeenCalledWith(
      "plan_change.apply",
      expect.objectContaining({ decision: "cancel" }),
    );
    const section = document.querySelector<HTMLElement>(
      '[data-conversation-projection^="plan-change:"]',
    );
    if (section === null) throw new TypeError("Plan Change projection is missing");
    const notice = document.getElementById("plan-changes-notice");
    if (notice === null) throw new TypeError("Plan Change notice is missing");
    await waitFor(() => expect(notice).toHaveFocus());
    expect(notice).toHaveTextContent(PLAN_CHANGES_PAUSED_NOTICE);
    expect(useEnduragentStore.getState().planChange).toMatchObject({
      open: true,
      textRouting: false,
    });
    expect(within(section).getByText("Cancelled", { exact: true })).toBeVisible();
    expect(screen.getByRole("button", { name: "Open Calendar" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    controller.dispose();
  });

  it("keeps the pending preview and Cancel while explaining every paused action", () => {
    setChanges([
      change(),
      change({
        changeId: "change-applied",
        status: "applied",
        undo: { eligible: true },
        resultRevisionNumber: 2,
      }),
    ]);
    patchChange({ error: "Earlier validation error" });
    render(
      <>
        <PlanChangeNotice />
        <PlanChangeCards />
      </>,
    );
    const value = useEnduragentStore.getState().planLibrary.value;
    if (!value) throw new Error("Missing library");
    act(() =>
      useEnduragentStore.getState().setPlanLibrary({
        status: "ready",
        value: {
          ...value,
          pendingChangeCheck: null,
          changesPaused: { reason: "sync-stale", lastSuccessfulSyncAtMs: 900000000000 },
        },
      }),
    );
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent(PLAN_CHANGES_PAUSED_NOTICE);
    for (const name of ["Undo", "Apply to Plan"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute("aria-describedby", notice.id);
      expect(button).toHaveAccessibleDescription(PLAN_CHANGES_PAUSED_NOTICE);
    }
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    expect(screen.getAllByRole("region", { name: "Limit Wednesday training" })).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("announces a fresh sync once and lets the next preview replace the notice", () => {
    setChanges([change()]);
    render(
      <>
        <PlanChangeNotice />
        <PlanChangeCards />
      </>,
    );
    const value = useEnduragentStore.getState().planLibrary.value;
    if (!value) throw new Error("Missing library");
    const refresh = (changesPaused: ListPlansResult["changesPaused"]) =>
      act(() =>
        useEnduragentStore
          .getState()
          .setPlanLibrary({ status: "ready", value: { ...value, changesPaused } }),
      );
    refresh({ reason: "sync-stale", lastSuccessfulSyncAtMs: 900000000000 });
    refresh(null);
    expect(screen.getByRole("status")).toHaveTextContent(PLAN_CHANGES_RESUMED_NOTICE);
    expect(screen.queryByRole("button", { name: "Change one thing" })).toBeNull();
    expect(screen.getByRole("button", { name: "Apply to Plan" })).not.toHaveAttribute(
      "aria-describedby",
    );
    patchChange({ notice: "Review the exact changes before confirming." });
    refresh(null);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Review the exact changes before confirming.",
    );
    refresh({ reason: "sync-stale", lastSuccessfulSyncAtMs: 900000000000 });
    refresh(null);
    expect(screen.getByRole("status")).toHaveTextContent(PLAN_CHANGES_RESUMED_NOTICE);
  });

  it("does not announce recovery when the Change surface is closed", () => {
    patchChange({ open: false });
    const value = useEnduragentStore.getState().planLibrary.value;
    if (!value) throw new Error("Missing library");
    useEnduragentStore.getState().setPlanLibrary({
      status: "ready",
      value: {
        ...value,
        pendingChangeCheck: null,
        changesPaused: { reason: "sync-stale", lastSuccessfulSyncAtMs: 900000000000 },
      },
    });
    useEnduragentStore.getState().setPlanLibrary({ status: "ready", value });
    expect(useEnduragentStore.getState().planChange.notice).toBeNull();
  });

  it("does not replay a fulfilled Change focus request on library refresh", async () => {
    useEnduragentStore.setState({
      runtimeReady: true,
      onboarding: READY_ONBOARDING,
    });
    patchChange({ focusRequest: { target: "change", revision: 1 } });
    render(<ChatView />);
    const composer = screen.getByRole("combobox", { name: "Message your coach" });
    await waitFor(() => expect(composer).toHaveFocus());
    const openPlan = screen.getByRole("button", { name: "Open Calendar" });
    openPlan.focus();
    expect(openPlan).toHaveFocus();
    const value = useEnduragentStore.getState().planLibrary.value;
    if (value === null) throw new TypeError("Plan library missing");

    act(() => {
      useEnduragentStore
        .getState()
        .setPlanLibrary({ status: "ready", value: { ...value, changes: [...value.changes] } });
    });
    await act(async () => Promise.resolve());

    expect(openPlan).toHaveFocus();
  });

  it("opens the Calendar from the header without a standalone Chat card", async () => {
    const openThisWeek = vi.fn();
    patchChange({ open: false, planId: null });
    useEnduragentStore.setState({
      runtimeReady: true,
      onboarding: READY_ONBOARDING,
      calendarActions: {
        refresh: vi.fn(),
        refreshAfterSync: vi.fn(),
        previous: vi.fn(),
        next: vi.fn(),
        today: vi.fn(),
        showWeekOf: vi.fn(),
        openDetails: vi.fn(),
        openWorkout: vi.fn(),
        openThisWeek,
      },
    });
    render(<ChatView />);

    expect(screen.queryByRole("heading", { name: active.name })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change one thing" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Apply to Plan" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open Calendar" }));
    expect(openThisWeek).toHaveBeenCalledOnce();
  });

  it("restores a pending preview without rendering an Active Plan card", () => {
    patchChange({ open: false, planId: null });
    useEnduragentStore.setState({ runtimeReady: true, onboarding: READY_ONBOARDING });
    const view = render(<ChatView />);
    expect(document.querySelector('[data-conversation-projection^="plan-change:"]')).toBeNull();
    expect(screen.queryByRole("heading", { name: active.name })).toBeNull();
    expect(screen.getByRole("button", { name: "Open Calendar" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Apply to Plan" })).toBeNull();
    setChanges([change()]);
    expect(screen.getByRole("heading", { name: "Limit Wednesday training" })).toBeVisible();
    view.unmount();
    render(<ChatView />);
    expect(screen.getByText("Pending", { exact: true })).toBeVisible();
  });

  it("keeps each persisted Change between the messages recorded around its creation", () => {
    const before = {
      id: "message-before",
      role: "athlete" as const,
      delivery: "complete" as const,
      historical: false,
      text: "Change my Wednesday limit",
      occurredAtMs: 1_000,
    };
    const after = {
      id: "message-after",
      role: "athlete" as const,
      delivery: "complete" as const,
      historical: false,
      text: "How should I pace tomorrow?",
      occurredAtMs: 3_000,
    };
    const olderId = ulidAt(2_000);
    const newerId = ulidAt(4_000);
    setChanges([change({ changeId: olderId, title: "Earlier Change", status: "applied" })]);
    useEnduragentStore.setState({
      runtimeReady: true,
      onboarding: READY_ONBOARDING,
      chat: {
        ...EMPTY_CHAT_SURFACE,
        hydrationStatus: "ready",
        messages: [before],
        timeline: [{ kind: "message", message: before }],
      },
    });
    render(<ChatView />);

    act(() =>
      useEnduragentStore.setState((state) => ({
        chat: {
          ...state.chat,
          messages: [before, after],
          timeline: [
            { kind: "message", message: before },
            { kind: "message", message: after },
          ],
        },
      })),
    );
    setChanges([
      change({ changeId: olderId, title: "Earlier Change", status: "applied" }),
      change({ changeId: newerId, title: "Later Change", status: "cancelled" }),
    ]);

    const earlier = screen.getByRole("heading", { name: "Earlier Change" });
    const laterMessage = document.querySelector('[data-message-id="message-after"]');
    const later = screen.getByRole("heading", { name: "Later Change" });
    expect(laterMessage).not.toBeNull();
    expect(
      earlier.compareDocumentPosition(laterMessage!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      laterMessage!.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("restores a persisted Change before a historical turn completed after its creation", () => {
    const beforeTime = Date.parse("1998-09-01T08:00:00.000Z");
    const changeTime = Date.parse("1998-09-01T09:00:00.000Z");
    const afterTime = Date.parse("1998-09-01T10:00:00.000Z");
    let hydrated = EMPTY_CHAT_SURFACE;
    createChatViewAdapter({ publish: (next) => (hydrated = next) }).view.render(EMPTY_CHAT_STATE, {
      workBlocked: false,
      hydration: {
        status: "ready",
        hasEarlier: false,
        hasLater: false,
        revision: 1,
        change: "initial",
        items: [
          {
            kind: "turn" as const,
            turnId: "before",
            completedAt: new Date(beforeTime).toISOString(),
            athleteText: "Earlier question",
            coachText: "Earlier coaching",
          },
          {
            kind: "turn" as const,
            turnId: "later",
            completedAt: new Date(afterTime).toISOString(),
            athleteText: "Test the connection",
            coachText: "Test received. Everything is working.",
          },
        ].map((entry, index) => ({
          seq: index + 1,
          localDay: entry.completedAt.slice(0, 10),
          entry,
        })),
      },
    });
    setChanges([
      change({
        changeId: ulidAt(changeTime),
        title: "Persisted Change",
        status: "applied",
      }),
    ]);
    useEnduragentStore.setState({
      runtimeReady: true,
      onboarding: READY_ONBOARDING,
      chat: {
        ...EMPTY_CHAT_SURFACE,
        hydrationStatus: "ready",
        messages: hydrated.messages,
        timeline: hydrated.timeline,
      },
    });
    const view = render(<ChatView />);
    view.unmount();
    render(<ChatView />);

    const earlier = document.querySelector('[data-message-id="history:coach:before"]');
    const persisted = screen.getByRole("heading", { name: "Persisted Change" });
    const later = document.querySelector('[data-message-id="history:athlete:later"]');
    expect(earlier).not.toBeNull();
    expect(later).not.toBeNull();
    expect(
      earlier!.compareDocumentPosition(persisted) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      persisted.compareDocumentPosition(later!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("restores the Today card before replies recorded later that day", () => {
    const earlier = {
      id: "history:coach:earlier",
      role: "coach" as const,
      delivery: "complete" as const,
      historical: true,
      text: "Yesterday's guidance",
      occurredAtMs: Date.parse("1998-09-06T16:59:59.999Z"),
    };
    const later = {
      id: "history:coach:later",
      role: "coach" as const,
      delivery: "complete" as const,
      historical: true,
      text: "Test received. Everything is working.",
      occurredAtMs: Date.parse("1998-09-06T18:00:00.000Z"),
    };
    const value = useEnduragentStore.getState().planLibrary.value;
    if (value === null) throw new TypeError("Plan library missing");
    useEnduragentStore.setState({
      runtimeReady: true,
      onboarding: READY_ONBOARDING,
      chat: {
        ...EMPTY_CHAT_SURFACE,
        hydrationStatus: "ready",
        messages: [earlier, later],
        timeline: [
          { kind: "message", message: earlier },
          { kind: "message", message: later },
        ],
      },
      planLibrary: {
        status: "ready",
        value: {
          ...value,
          active: {
            ...active,
            todayChoice: {
              date: "1998-09-07",
              dayStartMs: Date.parse("1998-09-06T17:00:00.000Z"),
              eligible: [{ workoutId: "easy", name: "Easy ride", minutes: 30, kind: "endurance" }],
              blocked: [],
              reason: null,
            },
          },
        },
      },
    });
    const view = render(<ChatView />);
    view.unmount();
    render(<ChatView />);

    const earlierReply = document.querySelector('[data-message-id="history:coach:earlier"]');
    const today = screen.getByRole("region", { name: "Choose one eligible Workout" });
    const laterReply = document.querySelector('[data-message-id="history:coach:later"]');
    expect(earlierReply).not.toBeNull();
    expect(laterReply).not.toBeNull();
    expect(
      earlierReply!.compareDocumentPosition(today) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      today.compareDocumentPosition(laterReply!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("restores a pending Change after older Change history", () => {
    setChanges([
      change({ changeId: "change-old", title: "Earlier Change", status: "applied" }),
      change({ changeId: "change-pending", title: "Pending Change", status: "pending" }),
    ]);
    useEnduragentStore.setState((state) => ({
      runtimeReady: true,
      onboarding: READY_ONBOARDING,
      chat: { ...state.chat, hydrationStatus: "ready" },
    }));
    render(<ChatView />);

    const earlier = screen.getByRole("heading", { name: "Earlier Change" });
    const pending = screen.getByRole("heading", { name: "Pending Change" });
    expect(
      earlier.compareDocumentPosition(pending) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("orders the pending preview, then oldest to newest history", () => {
    setChanges([
      change({ changeId: "old", title: "Old decision", status: "applied" }),
      change({ changeId: "new", title: "New decision", status: "cancelled" }),
      change(),
    ]);
    patchChange({ notice: "Review the exact changes before confirming." });
    render(<PlanChangeCards />);
    const surface = screen.getByRole("region", { name: "Plan Changes" });
    const headings = within(surface)
      .getAllByRole("heading")
      .map((heading) => heading.textContent);
    expect(headings).toEqual(["Limit Wednesday training", "Old decision", "New decision"]);
    expect(screen.queryByText("Review the exact changes before confirming.")).toBeNull();
    expect(screen.getByText("Applied", { exact: true })).toBeVisible();
    expect(screen.getByText("Cancelled", { exact: true })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Undo|Refresh preview/ })).toBeNull();
  });

  it("does not replay pending preview focus when its model object is refreshed", async () => {
    setChanges([change()]);
    patchChange({ focusRequest: { target: "preview", revision: 1 } });
    render(<PlanChangeCards />);
    const heading = screen.getByRole("heading", { name: "Limit Wednesday training" });
    await waitFor(() => expect(heading).toHaveFocus());
    const evidence = screen.getByRole("button", { name: "View evidence" });
    evidence.focus();
    expect(evidence).toHaveFocus();

    setChanges([change()]);

    expect(evidence).toHaveFocus();
  });

  it("offers Undo only on the eligible applied history card and shares preview busy state", async () => {
    setChanges([
      change({
        changeId: "older",
        status: "applied",
        undo: { eligible: false, reason: "not-newest" },
      }),
      change({
        changeId: "latest",
        title: "Latest limit",
        status: "applied",
        undo: { eligible: true },
      }),
      change({ changeId: "cancelled", status: "cancelled" }),
      change({ changeId: "superseded", status: "superseded" }),
      change({ changeId: "stale", status: "stale" }),
      change(),
    ]);
    render(
      <>
        <PlanChangeNotice />
        <PlanChangeCards />
      </>,
    );
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
    const history = screen.getByRole("region", { name: "Latest limit" });
    expect(
      within(history)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Why this change", "Undo", "See what changed"]);
    const undo = within(history).getByRole("button", { name: "Undo" });
    await userEvent.click(undo);
    expect(useEnduragentStore.getState().chatActions?.previewPlanChange).toHaveBeenCalledWith({
      kind: "inverse",
      changeId: "latest",
    });
    patchChange({ busy: true });
    expect(undo).toBeDisabled();
    expect(screen.getByRole("button", { name: "Apply to Plan" })).toBeDisabled();
    patchChange({ busy: false });
    act(() => useEnduragentStore.setState({ chatActions: null }));
    expect(undo).toBeDisabled();
  });

  it.each(["not-newest", "inverse", "nothing-to-restore", "plan-changed"] as const)(
    "keeps applied history readable without Undo when eligibility is %s",
    (reason) => {
      setChanges([change({ status: "applied", undo: { eligible: false, reason } })]);
      render(<PlanChangeCards />);
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
      expect(screen.getByRole("button", { name: "See what changed" })).toBeEnabled();
    },
  );

  it("renders and focuses the inverse through the shared pending card with its captured title", async () => {
    setChanges([
      change({
        title: "Undo the latest Change",
        intent: { kind: "inverse", changeId: "latest" },
        premises: [
          {
            id: "undone-change",
            label: "Undo",
            source: "Applied Change",
            value: { changeId: "latest", title: "Earlier Wednesday limit" },
          },
        ],
      }),
    ]);
    patchChange({ focusRequest: { target: "preview", revision: 1 } });
    render(<PlanChangeCards />);
    const preview = screen.getByRole("region", { name: "Undo the latest Change" });
    expect(within(preview).getByRole("heading")).toHaveFocus();
    expect(preview).toHaveTextContent(
      "Restore the previewed future training. Completed and past training stays unchanged.",
    );
    expect(preview).not.toHaveTextContent(
      "Your training stays the same until you apply these changes.",
    );
    expect(
      within(preview)
        .getAllByRole("button")
        .slice(-2)
        .map((button) => button.textContent),
    ).toEqual(["Cancel", "Apply to Plan"]);
    await userEvent.click(within(preview).getByRole("button", { name: "View evidence" }));
    expect(screen.getByRole("region", { name: "Source details" })).toHaveTextContent(
      "Earlier Wednesday limit",
    );
  });

  it("shows watts on either diff side while preserving absent and undated Workouts", () => {
    setChanges([
      change({
        diff: [
          { workoutId: "corrected", before: workout, after: { ...workout, power: 220 } },
          { workoutId: "undone", before: { ...workout, power: 220 }, after: workout },
          { workoutId: "added", before: null, after: { ...workout, date: null, power: 230 } },
          { workoutId: "removed", before: { ...workout, date: null, power: 230 }, after: null },
        ],
      }),
    ]);
    render(<PlanChangeCards />);
    const table = screen.getByRole("table", { name: "Affected individual Workouts" });
    expect(
      within(table)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual([
      "9 Sept 1998 · 60 min → 9 Sept 1998 · 60 min · 220 W",
      "9 Sept 1998 · 60 min · 220 W → 9 Sept 1998 · 60 min",
      "Not in Plan → Undated · 60 min · 230 W",
      "Undated · 60 min · 230 W → Not in Plan",
    ]);
  });

  it.each([
    [
      "moved",
      { kind: "hard-weekday", day: 1 },
      { ...workout, date: "1998-09-12" },
      {},
      "Moved to 12 Sept 1998: its day no longer allows 60 minutes of hard training.",
    ],
    [
      "removed",
      { kind: "longest-workout", minutes: 45 },
      null,
      {},
      "Removed: no day left in your Plan allows 60 minutes of hard training.",
    ],
    [
      "removed because only the race window could hold it",
      { kind: "hard-weekday", day: 1 },
      null,
      { reason: "race-window" },
      "Removed: the only days left that could hold it are in the last 7 days before your Event.",
    ],
    [
      "removed because no week had room for it",
      { kind: "weekly-duration", hours: 0.75 },
      null,
      { reason: "weekly-hours" },
      "Removed: no week left in your Plan has room for it within your weekly hours.",
    ],
    [
      "removed because only weeks that had their hard session were left",
      { kind: "hard-weekday", day: 1 },
      null,
      { reason: "hard-week-done" },
      "Removed: the only days left are in weeks that have already had their hard session.",
    ],
    [
      "brought back by Undo",
      { kind: "inverse", changeId: "change-applied" },
      { ...workout, date: "1998-09-12" },
      {},
      "9 Sept 1998 · 60 min → 12 Sept 1998 · 60 min",
    ],
  ] satisfies [
    string,
    PlanChangeModel["intent"],
    PlanChangeWorkout | null,
    Pick<PlanChangeModel["diff"][number], "reason">,
    string,
  ][])("says why the FTP test was %s", (_label, intent, after, reason, line) => {
    const test = { ...workout, id: "ftp-test", name: "FTP test", kind: "ftp-test" } as const;
    setChanges([
      change({
        intent,
        diff: [
          {
            workoutId: test.id,
            before: test,
            after: after === null ? null : { ...test, ...after },
            ...reason,
          },
        ],
      }),
    ]);
    render(<PlanChangeCards />);
    const table = screen.getByRole("table", { name: "Affected individual Workouts" });
    expect(within(table).getByRole("cell")).toHaveTextContent(line);
  });

  it("lists the ride the moved FTP test replaced as removed", () => {
    const test = { ...workout, id: "ftp-test", name: "FTP test", kind: "ftp-test" } as const;
    const long = { ...workout, id: "long", name: "Long ride", kind: "long", minutes: 100 } as const;
    setChanges([
      change({
        intent: { kind: "hard-weekday", day: 1 },
        diff: [
          { workoutId: test.id, before: { ...test, date: "1998-09-07" }, after: test },
          { workoutId: long.id, before: long, after: null },
        ],
      }),
    ]);
    render(<PlanChangeCards />);
    const table = screen.getByRole("table", { name: "Affected individual Workouts" });
    expect(
      within(table)
        .getAllByRole("row")
        .map((row) => [
          within(row).getByRole("rowheader").textContent,
          within(row).getByRole("cell").textContent,
        ]),
    ).toEqual([
      ["FTP test", "Moved to 9 Sept 1998: its day no longer allows 60 minutes of hard training."],
      ["Long ride", "9 Sept 1998 · 100 min → Not in Plan"],
    ]);
  });

  it.each([true, false])("renders FTP sources with synchronized evidence %s", async (synced) => {
    setChanges([
      change({
        premises: [
          {
            id: "ftp-sources",
            label: "FTP source comparison at this decision",
            source: "Saved profile and synchronized FTP evidence",
            value: {
              acceptedPlanFtp: null,
              requestedFtp: 220,
              candidates: [
                { source: "manual", watts: 210, selected: true },
                ...(synced
                  ? [
                      { source: "intervals-ftp", watts: 205, selected: false },
                      { source: "intervals-eftp", watts: 215, selected: false },
                    ]
                  : []),
              ],
            },
          },
        ],
      }),
    ]);
    render(<PlanChangeCards />);
    await userEvent.click(screen.getByRole("button", { name: "View evidence" }));
    const source = screen.getByRole("region", { name: "Source details" });
    expect(source).toHaveTextContent(
      "FTP source comparison at this decision · Saved profile and synchronized FTP evidence",
    );
    expect(
      within(source)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Saved athlete FTP · 210 W · selected",
      ...(synced ? ["Intervals.icu FTP · 205 W", "Intervals.icu eFTP · 215 W"] : []),
      "Your entry · 220 W",
    ]);
  });

  it("omits an entry when Undo restores an unset FTP and omits malformed evidence", async () => {
    setChanges([
      change({
        premises: [
          {
            id: "ftp-sources",
            label: "FTP comparison",
            source: "Stored sources",
            value: {
              acceptedPlanFtp: 220,
              requestedFtp: null,
              candidates: [{ source: "manual", watts: 220, selected: true }],
            },
          },
        ],
      }),
    ]);
    const view = render(<PlanChangeCards />);
    await userEvent.click(screen.getByRole("button", { name: "View evidence" }));
    expect(screen.getByRole("listitem")).toHaveTextContent("Saved athlete FTP · 220 W · selected");
    expect(screen.queryByText(/Your entry/)).toBeNull();
    view.unmount();
    setChanges([
      change({
        premises: [
          {
            id: "ftp-sources",
            label: "FTP comparison unavailable",
            source: "Stored sources",
            value: { candidates: [{ source: "unknown", watts: 200, selected: true }] },
          },
        ],
      }),
    ]);
    render(<PlanChangeCards />);
    await userEvent.click(screen.getByRole("button", { name: "View evidence" }));
    expect(
      within(screen.getByRole("region", { name: "Source details" })).queryByRole("cell"),
    ).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("offers only Cancel on a Correct FTP left pending, and says where the FTP is changed", async () => {
    setChanges([change({ title: "Correct FTP", intent: { kind: "ftp", watts: 220 } })]);
    const actions = stubActions();
    useEnduragentStore.setState({ chatActions: actions });
    render(<PlanChangeCards />);
    const card = screen.getByRole("region", { name: "Correct FTP" });
    expect(within(card).getByText("Pending", { exact: true })).toBeVisible();
    expect(card).toHaveTextContent(
      "To change your FTP, set it in intervals.icu, or use FTP history in Activity review.",
    );
    expect(within(card).queryByRole("button", { name: "Apply to Plan" })).toBeNull();
    expect(within(card).getByRole("button", { name: "View evidence" })).toBeEnabled();
    await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    expect(actions.applyPlanChange).toHaveBeenCalledExactlyOnceWith("cancel");
  });

  it("shows host totals and both null and undated sides with the changed after name", () => {
    setChanges([
      change({
        diff: [
          {
            workoutId: "renamed",
            before: workout,
            after: { ...workout, name: "Easy recovery", minutes: 30 },
          },
          { workoutId: "added", before: null, after: { ...workout, id: "added", date: null } },
          { workoutId: "removed", before: { ...workout, id: "removed", date: null }, after: null },
        ],
      }),
    ]);
    render(<PlanChangeCards />);
    const differences = screen.getByRole("table", { name: "Affected individual Workouts" });
    expect(within(differences).getByText(/Easy recovery/)).toBeVisible();
    expect(within(differences).getAllByText(/Not in Plan/)).toHaveLength(2);
    expect(within(differences).getAllByText(/Undated/)).toHaveLength(2);
    const totals = screen.getByRole("table", { name: "Before and after totals" });
    expect(
      within(totals)
        .getAllByRole("rowheader")
        .map((row) => row.textContent),
    ).toEqual(["Plan totals", "Week 1"]);
    expect(totals).toHaveTextContent("1234 min → 1204 min");
    expect(totals).toHaveTextContent("321 min → 291 min");
    const facts = screen.getByRole("table", { name: "Facts" });
    expect(
      within(facts)
        .getAllByRole("rowheader")
        .map((row) => row.textContent),
    ).toEqual(["Main Goal", "Other races before", "Other races after", "Confidence"]);
    expect(within(facts).getAllByText("None", { exact: true })).toHaveLength(2);
    expect(screen.getByText("Main Goal", { exact: true })).toBeVisible();
    expect(screen.getByText("Confidence", { exact: true })).toBeVisible();
    expect(screen.getByText("Confirmed schedule limits", { exact: true })).toBeVisible();
  });

  it("reads current and historical evidence and differences without mutation actions", async () => {
    setChanges([
      change({ changeId: "old", title: "Earlier limit", status: "superseded" }),
      change(),
    ]);
    render(<PlanChangeCards />);
    await userEvent.click(screen.getByRole("button", { name: "View evidence" }));
    let source = screen.getByRole("region", { name: "Source details" });
    expect(
      within(source).getByRole("rowheader", { name: "Wednesday limit · Your confirmed request" }),
    ).toBeVisible();
    expect(source).toHaveTextContent("Your confirmed request");
    await userEvent.click(within(source).getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("region", { name: "Source details" })).toBeNull();
    expect(screen.getByText("Superseded", { exact: true })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Why this change" }));
    source = screen.getByRole("region", { name: "Source details" });
    await userEvent.click(within(source).getByRole("button", { name: "Back" }));
    await userEvent.click(screen.getByRole("button", { name: "See what changed" }));
    const history = screen.getByRole("region", { name: "Source details" });
    expect(
      within(history).getByRole("table", { name: "Affected individual Workouts" }),
    ).toBeVisible();
    expect(within(history).queryByRole("button", { name: "Apply to Plan" })).toBeNull();
    expect(within(history).queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("omits unrecognized premise values and renders confirmed text", async () => {
    const values: PlanChangeModel["premises"][number]["value"][] = [
      null,
      true,
      42,
      "text",
      ["nested"],
      { changeId: "prior-change", title: "Earlier limit" },
      { kind: "weekday-duration", day: "invalid", minutes: 30 },
      { kind: "inverse", changeId: "00000000000000000000000140" },
    ];
    setChanges([
      change({
        premises: values.map((value, index) => ({
          id: typeof value === "string" ? "confirmed-limits" : `premise-${index}`,
          label: `Evidence ${index}`,
          source: "Your confirmed request",
          value,
        })),
      }),
    ]);
    render(<PlanChangeCards />);
    await userEvent.click(screen.getByRole("button", { name: "View evidence" }));
    const source = screen.getByRole("region", { name: "Source details" });
    expect(
      within(source)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["text"]);
    expect(within(source).queryByText("Evidence 0")).toBeNull();
  });

  it("moves focus to the pending preview heading, then the composer after cancellation", async () => {
    const actions = stubActions();
    actions.applyPlanChange = vi.fn(() => {
      setChanges([change({ status: "cancelled" })]);
      patchChange({ busy: true, focusRequest: { target: "change", revision: 4 } });
    });
    useEnduragentStore.setState({
      chatActions: actions,
      runtimeReady: true,
      onboarding: READY_ONBOARDING,
    });
    render(<ChatView />);
    setChanges([change()]);
    patchChange({ focusRequest: { target: "preview", revision: 3 } });
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Limit Wednesday training" })).toHaveFocus(),
    );
    const preview = screen.getByRole("region", { name: "Limit Wednesday training" });
    expect(
      within(preview)
        .getAllByRole("button")
        .slice(-2)
        .map((button) => button.textContent),
    ).toEqual(["Cancel", "Apply to Plan"]);
    await userEvent.click(within(preview).getByRole("button", { name: "Cancel" }));
    expect(actions.applyPlanChange).toHaveBeenCalledWith("cancel");
    expect(screen.getByRole("button", { name: "Open Calendar" })).toBeEnabled();
    patchChange({ busy: false });
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Message your coach" })).toHaveFocus(),
    );
  });

  it.each([
    "Review the exact changes before confirming.",
    "This preview supersedes “Earlier limit”. Training is unchanged until confirmation.",
    "The latest Change is no longer eligible for Undo.",
    "Only training reductions are allowed during this race window. Training is unchanged.",
    "Only training reductions are allowed in the current race window. This Change was not applied.",
    "Change applied. intervals.icu has it now.",
    "Change applied. intervals.icu has it for the weeks already sent; later weeks get it when they go out.",
    "Change applied to your Plan. It goes to intervals.icu when its Training Week goes out.",
    "Change applied to your Plan. It is not on intervals.icu yet.",
    "Change applied to your Plan. intervals.icu is not connected, so nothing was sent.",
    "Change applied to your Plan. Nothing on intervals.icu changed.",
    "Change cancelled. Training is unchanged; the preview remains in history.",
    "This preview is stale because the Plan or its sources changed. Request a fresh preview; no training changed.",
    "This preview is no longer pending. Training is unchanged.",
    "This Change could not be applied. Training and the pending preview are unchanged.",
  ])("announces %s", (notice) => {
    patchChange({ notice });
    render(
      <>
        <PlanChangeNotice />
        <PlanChangeCards />
      </>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(notice);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the pending preview alongside the race-window apply notice", () => {
    setChanges([change()]);
    patchChange({
      notice:
        "Only training reductions are allowed in the current race window. This Change was not applied.",
    });
    render(<PlanChangeCards />);
    expect(screen.getByText("Pending", { exact: true })).toBeVisible();
    expect(screen.getByRole("button", { name: "Apply to Plan" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders request errors as alerts", () => {
    patchChange({
      error: "This request used an older Plan revision. Request a fresh preview.",
    });
    render(<PlanChangeCards />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This request used an older Plan revision. Request a fresh preview.",
    );
  });
  it("renders Supporting Event facts and synchronized evidence", async () => {
    setChanges([
      change({
        title: "Add a Supporting Event",
        intent: {
          kind: "supporting-event",
          operation: "add",
          name: "River ride",
          date: "1998-09-13",
          role: "Training",
          providerId: "17",
        },
        diff: [
          {
            workoutId: "event-workout",
            before: null,
            after: {
              ...workout,
              id: "event-workout",
              supportingEventId: "river",
              name: "River ride",
              date: "1998-09-13",
              kind: "event",
              pinned: true,
            },
          },
        ],
        premises: [
          {
            id: "event-source",
            label: "Supporting Event source at this decision",
            source: "Intervals.icu event",
            value: {
              providerId: "17",
              sourceRevision: "a".repeat(64),
              name: "River ride",
              date: "1998-09-13",
              category: "RACE_B",
            },
          },
        ],
      }),
    ]);
    render(<PlanChangeCards />);
    const facts = screen.getByRole("table", { name: "Facts" });
    expect(facts).toHaveTextContent("Other races beforeNone");
    expect(facts).toHaveTextContent("Other races afterRiver ride · 13 Sept 1998 · Training");
    await userEvent.click(screen.getByRole("button", { name: "View evidence" }));
    const source = screen.getByRole("region", { name: "Source details" });
    expect(source).toHaveTextContent("Intervals.icu event");
    expect(source).toHaveTextContent("River ride · 13 Sept 1998 · RACE_B");
  });

  const saturday: PlanChangeWorkout = {
    ...workout,
    id: "workout-saturday",
    name: "Long endurance",
    date: "1998-08-29",
    minutes: 135,
  };
  const wednesday: PlanChangeWorkout = {
    ...workout,
    id: "workout-wednesday",
    name: "Over-unders",
    date: "1998-08-26",
    minutes: 80,
  };
  function keptEdit(
    patch: Partial<NonNullable<PlanChangeModel["diff"][number]["keptEdit"]>> = {},
  ): NonNullable<PlanChangeModel["diff"][number]["keptEdit"]> {
    return {
      planWorkoutId: "0".repeat(24) + "29",
      basis: "b".repeat(64),
      edit: "shortened",
      editedAt: "1998-08-21T12:00:00.000+00:00",
      updated: false,
      ...patch,
    };
  }

  it("marks a coach change over a kept edit and offers to approve it or keep the edit", async () => {
    setChanges([
      change({
        title: "Limit weekday duration",
        diff: [
          { workoutId: wednesday.id, before: wednesday, after: { ...wednesday, minutes: 74 } },
          {
            workoutId: saturday.id,
            before: saturday,
            after: { ...saturday, minutes: 120 },
            keptEdit: keptEdit(),
          },
        ],
      }),
    ]);
    const actions = stubActions();
    const approve = vi.fn();
    useEnduragentStore.setState({ chatActions: actions, coachChangeActions: { approve } });
    render(<PlanChangeCards />);
    const card = screen.getByRole("region", { name: "Limit weekday duration" });
    const rows = within(card).getByRole("table", { name: "Affected individual Workouts" });
    expect(within(rows).getByRole("row", { name: /Long endurance/u })).toHaveTextContent(
      "Replaces your intervals.icu edit",
    );
    expect(within(rows).getByRole("row", { name: /Over-unders/u })).not.toHaveTextContent(
      "intervals.icu",
    );
    expect(card).toHaveTextContent(
      "You shortened Sat 29 to 2h 15m in intervals.icu on 21 Aug and kept it. Approving puts 2h 0m there instead.",
    );
    expect(within(card).queryByRole("button", { name: "Apply to Plan" })).toBeNull();
    expect(
      within(card)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["View evidence", "Approve 2 changes", "Approve, keep my Sat 29", "Cancel"]);
    await userEvent.click(within(card).getByRole("button", { name: "Approve 2 changes" }));
    expect(approve).toHaveBeenCalledExactlyOnceWith("replace-edits");
    await userEvent.click(within(card).getByRole("button", { name: "Approve, keep my Sat 29" }));
    expect(approve).toHaveBeenLastCalledWith("keep-edits");
    await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    expect(actions.applyPlanChange).toHaveBeenCalledExactlyOnceWith("cancel");
    patchChange({ busy: true });
    for (const name of ["Approve 2 changes", "Approve, keep my Sat 29", "Cancel"])
      expect(within(card).getByRole("button", { name })).toBeDisabled();
  });

  it("says what each kept edit was, marks an updated card, and keeps an unmarked card as it was", () => {
    const sunday: PlanChangeWorkout = {
      ...workout,
      id: "workout-sunday",
      name: "Recovery spin",
      date: "1998-08-30",
      minutes: 45,
    };
    setChanges([
      change({
        title: "Keep a weekday free",
        diff: [
          {
            workoutId: saturday.id,
            before: saturday,
            after: null,
            keptEdit: keptEdit({ updated: true }),
          },
          {
            workoutId: wednesday.id,
            before: { ...wednesday, date: "1998-08-27" },
            after: { ...wednesday, date: "1998-08-28" },
            keptEdit: keptEdit({ planWorkoutId: "0".repeat(24) + "27", edit: "moved" }),
          },
          {
            workoutId: sunday.id,
            before: sunday,
            after: { ...sunday, minutes: 30 },
            keptEdit: keptEdit({
              planWorkoutId: "0".repeat(24) + "30",
              edit: "deleted",
              editedAt: null,
            }),
          },
        ],
      }),
    ]);
    render(<PlanChangeCards />);
    const card = screen.getByRole("region", { name: "Keep a weekday free" });
    const rows = within(card).getByRole("table", { name: "Affected individual Workouts" });
    expect(within(rows).getByRole("row", { name: /Long endurance/u })).toHaveTextContent(
      "Updated: replaces your intervals.icu edit",
    );
    expect(card).toHaveTextContent("Approving removes your Sat 29 from intervals.icu.");
    expect(card).toHaveTextContent(
      "You moved Over-unders to Thu 27 in intervals.icu on 21 Aug and kept it. Approving puts it on Fri 28 instead.",
    );
    expect(card).toHaveTextContent(
      "You deleted Sun 30 in intervals.icu and kept it deleted. Approving puts Recovery spin 30m back there.",
    );
    expect(within(card).getByRole("button", { name: "Approve 3 changes" })).toBeEnabled();
    expect(within(card).queryByRole("button", { name: /^Approve, keep my/u })).toBeNull();
    setChanges([
      change({
        diff: [
          { workoutId: saturday.id, before: saturday, after: { ...saturday, minutes: 120 } },
          {
            workoutId: wednesday.id,
            before: wednesday,
            after: { ...wednesday, minutes: 60 },
            keptEdit: keptEdit({ edit: "lengthened", editedAt: null }),
          },
          {
            workoutId: sunday.id,
            before: sunday,
            after: { ...sunday, minutes: 30 },
            keptEdit: keptEdit({ edit: "changed" }),
          },
        ],
      }),
    ]);
    const twoKept = screen.getByRole("region", { name: "Limit Wednesday training" });
    expect(twoKept).toHaveTextContent(
      "You lengthened Wed 26 to 1h 20m in intervals.icu and kept it. Approving puts 1h 0m there instead.",
    );
    expect(twoKept).toHaveTextContent(
      "You changed Sun 30 in intervals.icu on 21 Aug and kept it. Approving puts the coach's version there instead.",
    );
    expect(within(twoKept).getByRole("button", { name: "Approve, keep my 2 edits" })).toBeEnabled();
    setChanges([change()]);
    const plain = screen.getByRole("region", { name: "Limit Wednesday training" });
    expect(plain).not.toHaveTextContent("intervals.icu");
    expect(
      within(plain)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["View evidence", "Cancel", "Apply to Plan"]);
  });
});

const flatWeeks: PlanChangeModel["totals"] = {
  before: {
    plan: 600,
    weeks: [
      { number: 1, minutes: 300 },
      { number: 2, minutes: 300 },
    ],
  },
  after: {
    plan: 600,
    weeks: [
      { number: 1, minutes: 300 },
      { number: 2, minutes: 300 },
    ],
  },
};

describe("chat QA plan cards", () => {
  it("drops weeks whose minutes do not change and names them in one line", () => {
    setChanges([
      change({
        diff: [
          { workoutId: workout.id, before: workout, after: { ...workout, minutes: 45 } },
          {
            workoutId: nextWorkout.id,
            before: nextWorkout,
            after: { ...nextWorkout, minutes: 45 },
          },
        ],
        totals: {
          before: {
            plan: 1200,
            weeks: [
              { number: 1, minutes: 310 },
              { number: 2, minutes: 215 },
              { number: 3, minutes: 330 },
              { number: 4, minutes: 215 },
            ],
          },
          after: {
            plan: 1170,
            weeks: [
              { number: 1, minutes: 295 },
              { number: 2, minutes: 215 },
              { number: 3, minutes: 315 },
              { number: 4, minutes: 215 },
            ],
          },
        },
      }),
    ]);
    render(<PlanChangeCards />);
    const preview = screen.getByRole("region", { name: "Limit Wednesday training" });
    expect(preview).toHaveTextContent(
      "Your training stays the same until you apply these changes.",
    );
    const totals = within(preview).getByRole("table", { name: "Before and after totals" });
    expect(
      within(totals)
        .getAllByRole("rowheader")
        .map((row) => row.textContent),
      "unchanged weeks leave the diff",
    ).toEqual(["Plan totals", "Week 1", "Week 3"]);
    expect(totals).not.toHaveTextContent("215 min → 215 min");
    expect(within(preview).getByText("Weeks 2 and 4 stay the same.")).toBeVisible();
  });

  it("uses the singular line for one unchanged week and no line when every week changes", () => {
    setChanges([
      change({
        diff: [
          { workoutId: workout.id, before: workout, after: { ...workout, minutes: 45 } },
          {
            workoutId: nextWorkout.id,
            before: nextWorkout,
            after: { ...nextWorkout, minutes: 45 },
          },
        ],
        totals: {
          before: {
            plan: 600,
            weeks: [
              { number: 1, minutes: 300 },
              { number: 2, minutes: 300 },
            ],
          },
          after: {
            plan: 570,
            weeks: [
              { number: 1, minutes: 270 },
              { number: 2, minutes: 300 },
            ],
          },
        },
      }),
    ]);
    const { unmount } = render(<PlanChangeCards />);
    expect(screen.getByText("Week 2 stays the same.")).toBeVisible();
    unmount();
    setChanges([change()]);
    render(<PlanChangeCards />);
    expect(screen.queryByText(/stays? the same\./u)).toBeNull();
  });

  it.each([
    {
      name: "an FTP change rewrites power without changing minutes",
      intent: { kind: "ftp", watts: 250 } as const,
      totals: flatWeeks,
      diff: [workout, nextWorkout].map((ride) => ({
        workoutId: ride.id,
        before: { ...ride, power: 200 },
        after: { ...ride, power: 210 },
      })),
    },
    {
      name: "a week shortens one ride and lengthens another by the same amount",
      intent: { kind: "weekday-duration", day: 3, minutes: 30 } as const,
      totals: flatWeeks,
      diff: [
        { workoutId: workout.id, before: workout, after: { ...workout, minutes: 30 } },
        {
          workoutId: "workout-three",
          before: { ...workout, id: "workout-three", date: "1998-09-12" },
          after: { ...workout, id: "workout-three", date: "1998-09-12", minutes: 90 },
        },
      ],
    },
    {
      name: "a shorter event moves into a later week and replaces a ride there",
      intent: { kind: "weekday-duration", day: 3, minutes: 30 } as const,
      diff: [
        {
          workoutId: "event-ride",
          before: { ...workout, id: "event-ride", kind: "event" as const, minutes: 45 },
          after: {
            ...workout,
            id: "event-ride",
            kind: "event" as const,
            date: "1998-09-19",
            minutes: 30,
          },
        },
        {
          workoutId: nextWorkout.id,
          before: { ...nextWorkout, date: "1998-09-19", minutes: 30 },
          after: null,
        },
      ],
      totals: {
        before: {
          plan: 600,
          weeks: [
            { number: 1, minutes: 300 },
            { number: 2, minutes: 300 },
          ],
        },
        after: {
          plan: 555,
          weeks: [
            { number: 1, minutes: 255 },
            { number: 2, minutes: 300 },
          ],
        },
      },
    },
  ])("keeps every week row when $name", ({ intent, diff, totals: weekTotals }) => {
    setChanges([
      change({
        intent,
        diff,
        totals: weekTotals,
      }),
    ]);
    render(<PlanChangeCards />);
    const totals = screen.getByRole("table", { name: "Before and after totals" });
    expect(
      within(totals)
        .getAllByRole("rowheader")
        .map((row) => row.textContent),
      "weeks holding a changed Workout are not called unchanged",
    ).toEqual(["Plan totals", "Week 1", "Week 2"]);
    expect(screen.queryByText(/stays? the same\./u)).toBeNull();
  });

  it.each([
    ["applied", "This change is in your Plan."],
    ["cancelled", "Your training didn’t change."],
    ["superseded", "A newer change replaced this one."],
    ["stale", "Your Plan changed first, so this wasn’t applied."],
  ] as const)("says what a %s history card means in its own line", (status, line) => {
    setChanges([change({ status })]);
    render(<PlanChangeCards />);
    const card = screen.getByRole("region", { name: "Limit Wednesday training" });
    expect(card).toHaveTextContent(line);
    expect(card).not.toHaveTextContent("Earlier decisions remain readable.");
  });

  it("closes the Evidence panel when the change leaves Pending", async () => {
    setChanges([change()]);
    render(<PlanChangeCards />);
    await userEvent.click(screen.getByRole("button", { name: "View evidence" }));
    expect(screen.getByRole("region", { name: "Source details" })).toBeVisible();
    setChanges([change({ status: "applied", resultRevisionNumber: 2 })]);
    expect(
      screen.queryByRole("region", { name: "Source details" }),
      "Evidence opened on the pending preview closes once the change is applied",
    ).toBeNull();
    expect(screen.getByText("This change is in your Plan.")).toBeVisible();
  });
});

describe("Plan Change answer box keys", () => {
  const check: PlanChangePendingCheck = {
    schemaVersion: 1,
    checkId: "check-change-keys",
    commandId: "command-change-keys",
    sourceVersion: 7,
    attempt: 1,
    submission: { field: "change", text: "Cap Tuesdays" },
    state: "ready",
    result: {
      outcome: "ask",
      title: "How long on Tuesdays?",
      body: "Tell me the most minutes for Tuesdays.",
      value: null,
    },
  };

  async function openEditor() {
    const actions = stubActions();
    const library = useEnduragentStore.getState().planLibrary.value;
    if (library === null) throw new Error("Plan library fixture is missing");
    useEnduragentStore.setState({
      onboarding: READY_ONBOARDING,
      chatActions: actions,
      planLibrary: { status: "ready", value: { ...library, pendingChangeCheck: check } },
    });
    render(<ChatView />);
    const dock = screen.getByRole("region", { name: "Plan change dock" });
    await userEvent.click(within(dock).getByRole("button", { name: "Answer" }));
    const editor = screen.getByRole("textbox", { name: "Your change" });
    await userEvent.clear(editor);
    return { actions, editor, dock };
  }

  it("submits on Enter and adds a line on Shift+Enter", async () => {
    const { actions, editor } = await openEditor();
    await userEvent.type(editor, "Cap Tuesdays{Shift>}{Enter}{/Shift}at 45 minutes");
    expect(editor).toHaveValue("Cap Tuesdays\nat 45 minutes");
    expect(actions.previewPlanChange).not.toHaveBeenCalled();
    await userEvent.type(editor, "{Enter}");
    expect(
      actions.previewPlanChange,
      "Enter sends the answer, the same as Continue",
    ).toHaveBeenCalledWith({ kind: "text", text: "Cap Tuesdays\nat 45 minutes" });
    expect(editor).toHaveValue("Cap Tuesdays\nat 45 minutes");
  });

  it("does not submit while an input method is composing or the answer is empty", async () => {
    const { actions, editor, dock } = await openEditor();
    await userEvent.type(editor, "Cap Tuesdays");
    fireEvent.keyDown(editor, { key: "Enter", isComposing: true });
    expect(
      actions.previewPlanChange,
      "Enter that confirms an IME candidate stays in the box",
    ).not.toHaveBeenCalled();
    expect(editor).toHaveValue("Cap Tuesdays");
    await userEvent.clear(editor);
    await userEvent.type(editor, "{Enter}");
    expect(actions.previewPlanChange).not.toHaveBeenCalled();
    await userEvent.type(editor, "x{Escape}");
    expect(within(dock).getByRole("heading", { name: check.result.title })).toBeVisible();
  });

  it("goes back, not forward, when Enter is pressed on Back", async () => {
    const { actions, editor, dock } = await openEditor();
    await userEvent.type(editor, "Cap Tuesdays at 45 minutes");
    within(dock).getByRole("button", { name: "Back" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(actions.previewPlanChange).not.toHaveBeenCalled();
    expect(within(dock).getByRole("heading", { name: check.result.title })).toBeVisible();
  });
});

describe("typed Plan Change dock", () => {
  const check: PlanChangePendingCheck = {
    schemaVersion: 1,
    checkId: "check-change-dock",
    commandId: "command-change-dock",
    sourceVersion: 7,
    attempt: 1,
    submission: { field: "change", text: "Keep my week to six hours" },
    state: "ready",
    result: {
      outcome: "understood",
      title: "Six hours each week?",
      body: "Confirm before reviewing the exact change.",
      value: { kind: "weekly-duration", hours: 6 },
    },
  };

  it("restores the check above a disabled composer and preserves the text when editing", async () => {
    const actions = stubActions();
    const library = useEnduragentStore.getState().planLibrary.value;
    if (library === null) throw new Error("Plan library fixture is missing");
    useEnduragentStore.setState({
      onboarding: READY_ONBOARDING,
      chatActions: actions,
      planLibrary: { status: "ready", value: { ...library, pendingChangeCheck: check } },
    });
    render(<ChatView />);
    const dock = screen.getByRole("region", { name: "Plan change dock" });
    expect(within(dock).getByRole("heading", { name: check.result.title })).toHaveFocus();
    expect(screen.getByRole("combobox", { name: "Message your coach" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Open Calendar" })).toBeEnabled();
    await userEvent.click(within(dock).getByRole("button", { name: "Change it" }));
    const editor = screen.getByRole("textbox", { name: "Your change" });
    expect(editor).toHaveValue(check.submission.text);
    expect(editor).toHaveFocus();
    expect(editor).toHaveAttribute("maxlength", "2000");
    const composer = screen.getByRole("combobox", { name: "Message your coach" });
    expect(composer).toBeDisabled();
    expect(composer).toHaveAttribute("placeholder", "Finish your answer above");
    await userEvent.clear(editor);
    await userEvent.type(editor, "Keep my week to five hours");
    await userEvent.click(within(dock).getByRole("button", { name: "Continue" }));
    expect(actions.previewPlanChange).toHaveBeenCalledWith({
      kind: "text",
      text: "Keep my week to five hours",
    });
    await userEvent.click(within(dock).getByRole("button", { name: "Back" }));
    expect(within(dock).getByRole("heading", { name: check.result.title })).toHaveFocus();
    await userEvent.click(within(dock).getByRole("button", { name: "See changes" }));
    expect(actions.previewPlanChange).toHaveBeenLastCalledWith({
      kind: "check-action",
      checkId: check.checkId,
      action: "confirm",
    });
  });

  it("shows a failed check with Retry and Cancel while preserving the submitted text", async () => {
    const actions = stubActions();
    useEnduragentStore.setState({ onboarding: READY_ONBOARDING, chatActions: actions });
    patchChange({
      pendingCheck: {
        ...check,
        state: "error",
        message: "The coach could not respond. Try again.",
      },
    });
    render(<ChatView />);
    const dock = screen.getByRole("region", { name: "Plan change dock" });
    expect(within(dock).getByRole("alert")).toHaveTextContent(
      "The coach could not respond. Try again.",
    );
    expect(within(dock).getByRole("cell", { name: check.submission.text })).toBeVisible();
    await userEvent.click(within(dock).getByRole("button", { name: "Retry" }));
    await userEvent.click(within(dock).getByRole("button", { name: "Cancel" }));
    expect(vi.mocked(actions.previewPlanChange).mock.calls).toEqual([
      [{ kind: "check-action", checkId: check.checkId, action: "retry" }],
      [{ kind: "check-action", checkId: check.checkId, action: "cancel" }],
    ]);
  });
});
