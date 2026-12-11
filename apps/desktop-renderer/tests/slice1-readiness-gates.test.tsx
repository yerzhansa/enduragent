import type { CoachClient, CoachClientTerminalEnvelope } from "@enduragent/coach-client";
import type {
  CoachDecisionReadModel,
  ListPlansResult,
  PlanChangePendingCheck,
} from "@enduragent/coach-contract";
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../src/app/Shell";
import { createChatController } from "../src/chat/controller";
import type { ChatViewControls } from "../src/chat/controller-helpers";
import type { DesktopCoachClientProvider } from "../src/coach-client";
import { languageDone, languageRequired } from "../src/language";
import { createLanguageSettingsController } from "../src/settings/language-controller";
import {
  EMPTY_CHAT_SURFACE,
  EMPTY_PLAN_CHANGE_SURFACE,
  type ChatActions,
  type ChatSurfaceState,
} from "../src/state/chat-slice";
import {
  CLOSED_ONBOARDING,
  READY_ONBOARDING,
  canType,
  setupReady,
} from "../src/state/onboarding-slice";
import { EMPTY_SETTINGS_SURFACE } from "../src/state/settings-slice";
import { useEnduragentStore } from "../src/state/store";
import { EMPTY_TRAINING_SURFACE } from "../src/state/training-slice";
import { ChatView } from "../src/ui/chat/ChatView";
import { renderLocalized as render, renderWithLanguage } from "./language-harness";
import { planCreationCard } from "./plan-creation-fixtures";

const NO_AI_ONBOARDING = Object.freeze({
  ...READY_ONBOARDING,
  open: true,
  readiness: Object.freeze({ provider: false, trainingData: false }),
});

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
    answerDecision: vi.fn(),
    skipDecision: vi.fn(),
    openOpenRouterCredits: vi.fn(),
  };
}

function unansweredDecision(): Extract<CoachDecisionReadModel, { status: "unanswered" }> {
  return {
    decisionId: "decision-slice1",
    chatId: "desktop",
    messageId: "message-slice1",
    question: "Choose tomorrow’s priority.",
    status: "unanswered",
    options: [
      {
        id: "recovery",
        label: "Prioritize recovery",
        description: "Choose an easy day.",
        recommended: true,
        consequence: "Tomorrow becomes a recovery day.",
      },
      {
        id: "tempo",
        label: "Keep tempo",
        description: "Keep the planned workout.",
        recommended: false,
        consequence: "Tomorrow keeps tempo.",
      },
    ],
  };
}

function pendingSavedDecision(): Extract<CoachDecisionReadModel, { status: "answered" }> {
  return {
    ...unansweredDecision(),
    status: "answered",
    answer: { kind: "option", optionId: "recovery" },
    consequence: "Tomorrow becomes a recovery day.",
    continuation: { continuationId: "continuation-slice1", status: "pending" },
  };
}

function activePlanLibrary(pendingCheck: PlanChangePendingCheck | null = null): ListPlansResult {
  const workout = {
    id: "workout-slice1",
    name: "Endurance ride",
    kind: "endurance" as const,
    date: "1998-09-09",
    minutes: 60,
    pinned: false,
    guidance: "Ride comfortably",
    power: null,
  };
  return {
    calendarConnected: false,
    legacy: null,
    active: {
      supportingEventCandidates: [],
      planId: "plan-slice1",
      version: 3,
      name: "Gran Fondo Build",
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
    },
    creation: null,
    closed: [],
    pendingChangeCheck: pendingCheck,
    changesPaused: null,
    changes: [
      {
        changeId: "change-pending-1",
        planId: "plan-slice1",
        baseRevisionNumber: 1,
        status: "pending",
        title: "Keep week under six hours",
        intent: { kind: "weekly-duration", hours: 6 },
        diff: [{ workoutId: workout.id, before: workout, after: { ...workout, minutes: 45 } }],
        totals: {
          before: { plan: 600, weeks: [{ number: 1, minutes: 150 }] },
          after: { plan: 585, weeks: [{ number: 1, minutes: 135 }] },
        },
        supersedes: null,
        supersededBy: null,
        resultRevisionNumber: null,
        undo: null,
        confidence: "Confirmed schedule limits",
        premises: [],
      },
    ],
  };
}

const FAILED_ANSWER_CHECK: PlanChangePendingCheck = {
  schemaVersion: 1,
  checkId: "check-slice1",
  commandId: "cmd-slice1",
  sourceVersion: 3,
  attempt: 1,
  submission: { field: "change", text: "Keep my week to six hours" },
  state: "error",
  message: "I could not check that request. Try again.",
};

const READY_ANSWER_CHECK: PlanChangePendingCheck = {
  schemaVersion: 1,
  checkId: "check-slice1-ready",
  commandId: "cmd-slice1-ready",
  sourceVersion: 3,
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

function setChat(patch: Partial<ChatSurfaceState>): void {
  act(() => {
    useEnduragentStore.setState({
      chat: { ...useEnduragentStore.getState().chat, ...patch },
    });
  });
}

describe("ADR-0095 Slice 1 chat readiness gates", () => {
  let actions: ChatActions;

  beforeEach(() => {
    actions = stubActions();
    useEnduragentStore.setState({
      activeView: "chat",
      onboarding: NO_AI_ONBOARDING,
      onboardingActions: null,
      onboardingStartupSettled: true,
      settings: EMPTY_SETTINGS_SURFACE,
      settingsPorts: null,
      chat: EMPTY_CHAT_SURFACE,
      chatActions: actions,
      training: EMPTY_TRAINING_SURFACE,
      planLibrary: { status: "loading", value: null },
      planChange: EMPTY_PLAN_CHANGE_SURFACE,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useEnduragentStore.setState({
      activeView: "chat",
      onboarding: CLOSED_ONBOARDING,
      onboardingActions: null,
      onboardingStartupSettled: false,
      settings: EMPTY_SETTINGS_SURFACE,
      settingsPorts: null,
      chat: EMPTY_CHAT_SURFACE,
      chatActions: null,
      training: EMPTY_TRAINING_SURFACE,
      planLibrary: { status: "loading", value: null },
      planChange: EMPTY_PLAN_CHANGE_SURFACE,
    });
  });

  it("disables Retry message buttons in Notice and Transcript while setupReady is false, keeping Discard enabled", async () => {
    const user = userEvent.setup();
    render(<ChatView />);
    setChat({
      notice: "Response stopped. Your partial response is preserved.",
      noticeRetry: true,
      retryRequired: {
        claimId: "claim-1",
        queuedMessageIds: ["q-1"],
        turnId: "turn-1",
        status: "retry-required",
      },
      messages: [
        {
          id: "msg-1",
          turnId: "turn-1",
          role: "athlete",
          delivery: "complete",
          historical: false,
          text: "Recheck the recovery ride.",
          retry: true,
        },
      ],
      timeline: [
        {
          kind: "message",
          message: {
            id: "msg-1",
            turnId: "turn-1",
            role: "athlete",
            delivery: "complete",
            historical: false,
            text: "Recheck the recovery ride.",
            retry: true,
          },
        },
      ],
    });

    const noticeRetry = document.querySelector(".chat-retry");
    const messageRetry = document.querySelector(".chat-message-retry");
    const noticeDiscard = document.querySelector(".chat-discard");
    const messageDiscard = document.querySelector(".chat-message-discard");
    expect(noticeRetry).toBeDisabled();
    expect(messageRetry).toBeDisabled();
    expect(noticeDiscard).toBeEnabled();
    expect(messageDiscard).toBeEnabled();

    await user.click(noticeDiscard as HTMLElement);
    expect(actions.discardRetry).toHaveBeenCalledOnce();

    act(() => {
      useEnduragentStore.setState({ onboarding: READY_ONBOARDING });
    });
    expect(noticeRetry).toBeEnabled();
    expect(messageRetry).toBeEnabled();
  });

  it("disables CoachDecisionPanel answers, custom Continue, 1-9 shortcuts, and saved-choice Retry without AI while keeping Skip and Reconnect enabled", async () => {
    const user = userEvent.setup();
    render(<ChatView />);
    setChat({
      decision: unansweredDecision(),
      decisionPhase: "idle",
      decisionError: null,
      decisionLoadError: null,
    });

    const recoveryOption = screen.getByRole("button", { name: /Prioritize recovery/u });
    const customOption = screen.getByRole("button", { name: /Something else/u });
    const skipButton = screen.getByRole("button", { name: "Skip question" });
    expect(recoveryOption).toBeDisabled();
    expect(customOption).toBeDisabled();
    expect(skipButton).toBeEnabled();

    fireEvent.keyDown(document, { key: "1" });
    expect(actions.answerDecision).not.toHaveBeenCalled();

    await user.click(skipButton);
    expect(actions.skipDecision).toHaveBeenCalledWith("decision-slice1");

    setChat({
      decision: pendingSavedDecision(),
      decisionPhase: "recovering",
      decisionAnswerLabel: "Prioritize recovery",
      decisionError: "We couldn’t continue from your choice. Please try again.",
    });
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();

    setChat({
      decision: pendingSavedDecision(),
      decisionPhase: "idle",
      decisionAnswerLabel: "Prioritize recovery",
      decisionError: null,
    });
    expect(screen.getByText("Your choice is saved")).toBeVisible();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();

    setChat({
      decision: null,
      decisionPhase: "idle",
      decisionError: null,
      decisionLoadError: "Could not read saved Coach question.",
    });
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeEnabled();
  });

  it("blocks answerDecision and avoids a stuck recovering spinner in chatController when canDrain is false", async () => {
    let aiReady = false;
    const controls: ChatViewControls[] = [];
    const stored = pendingSavedDecision();
    let currentDecision: CoachDecisionReadModel | null = unansweredDecision();
    const call = vi.fn(
      async (
        method: string,
        _params: unknown,
        options?: { onTerminalEnvelope?: (env: CoachClientTerminalEnvelope) => void },
      ) => {
        if (method === "getCoachDecision") return { decision: currentDecision };
        if (method === "getChatQueue") return { schemaVersion: 1, revision: 0, items: [] };
        if (method === "getChatAttachmentComposer")
          return { schemaVersion: 1, capabilities: null, draft: null };
        if (method === "listPlanningRequests") return { deliveries: [], planCreation: null };
        if (method === "resumeCoachDecision") {
          const completed: CoachDecisionReadModel = {
            ...stored,
            continuation: {
              continuationId: "continuation-slice1",
              status: "completed",
              turnId: "turn-done",
              coachText: "Easy day scheduled.",
            },
          };
          options?.onTerminalEnvelope?.({
            jsonrpc: "2.0",
            id: 2,
            result: { decision: completed },
          });
          return { decision: completed };
        }
        throw new Error(`Unexpected RPC ${method}`);
      },
    );
    const clients: DesktopCoachClientProvider = {
      getClient: async () => ({ call }) as unknown as CoachClient,
      reconnect: async () => ({ call }) as unknown as CoachClient,
      onConnectionOpen: () => () => undefined,
      close: async () => {},
    };
    const controller = createChatController({
      clients,
      view: {
        render: (_state, nextControls) => {
          if (nextControls !== undefined) controls.push(nextControls);
        },
      },
      refreshTrainingContext: async () => {},
      refreshSpend: async () => {},
      canType: () => true,
      canDrain: () => aiReady,
    });

    await controller.start();
    await controller.answerDecision("decision-slice1", { kind: "option", optionId: "recovery" });
    expect(call.mock.calls.filter(([method]) => method === "answerCoachDecision")).toHaveLength(0);

    currentDecision = stored;
    await controller.historyErased();
    expect(controls.at(-1)?.decision).toMatchObject({
      phase: "idle",
      error: null,
      value: { status: "answered", continuation: { status: "pending" } },
    });
    expect(call.mock.calls.filter(([method]) => method === "resumeCoachDecision")).toHaveLength(0);

    aiReady = true;
    await controller.resume();
    expect(call.mock.calls.filter(([method]) => method === "resumeCoachDecision")).toHaveLength(1);
    controller.dispose();
  });

  it("queues composer text instead of calling AI-backed Plan Change translation when canDrain is false, and disables Retry/Continue/Add in UI", async () => {
    const call = vi.fn(async (method: string, params: unknown) => {
      if (method === "getCoachDecision") return { decision: null };
      if (method === "getChatQueue") return { schemaVersion: 1, revision: 0, items: [] };
      if (method === "getChatAttachmentComposer")
        return { schemaVersion: 1, capabilities: null, draft: null };
      if (method === "listPlanningRequests") return { deliveries: [], planCreation: null };
      if (method === "enqueueChatMessage") {
        const input = params as { submissionId: string; text: string };
        return {
          schemaVersion: 1,
          revision: 1,
          items: [
            {
              queuedMessageId: "q-1",
              messageId: "m-1",
              submissionId: input.submissionId,
              text: input.text,
              kind: "ordinary",
              position: 0,
              restored: false,
            },
          ],
        };
      }
      throw new Error(`Unexpected RPC ${method}`);
    });
    const clients: DesktopCoachClientProvider = {
      getClient: async () => ({ call }) as unknown as CoachClient,
      reconnect: async () => ({ call }) as unknown as CoachClient,
      onConnectionOpen: () => () => undefined,
      close: async () => {},
    };
    const controller = createChatController({
      clients,
      view: { render: () => {} },
      refreshTrainingContext: async () => {},
      refreshSpend: async () => {},
      canType: () => true,
      canDrain: () => false,
      readPlanLibrary: () => activePlanLibrary(),
      readPlanChange: () => ({
        ...EMPTY_PLAN_CHANGE_SURFACE,
        open: true,
        textRouting: true,
        planId: "plan-slice1",
      }),
    });

    await controller.start();
    await expect(controller.submit("Move Tuesday ride to Wednesday")).resolves.toBe(true);
    expect(call.mock.calls.map(([method]) => method)).toContain("enqueueChatMessage");
    expect(call.mock.calls.map(([method]) => method)).not.toContain("previewPlanChange");

    await controller.previewPlanChange({ kind: "text", text: "Cap week at 5 hours" });
    await controller.previewPlanChange({
      kind: "check-action",
      checkId: "check-slice1",
      action: "retry",
    });
    expect(call.mock.calls.map(([method]) => method)).not.toContain("previewPlanChange");
    controller.dispose();

    useEnduragentStore.setState({
      onboarding: NO_AI_ONBOARDING,
      planLibrary: { status: "ready", value: activePlanLibrary(FAILED_ANSWER_CHECK) },
      planChange: { ...EMPTY_PLAN_CHANGE_SURFACE, planId: "plan-slice1" },
    });
    const { unmount } = render(<ChatView />);
    const dock = screen.getByRole("region", { name: "Plan change dock" });
    expect(within(dock).getByRole("button", { name: "Retry" })).toBeDisabled();
    expect(within(dock).getByRole("button", { name: "Cancel" })).toBeEnabled();
    unmount();

    useEnduragentStore.setState({
      onboarding: NO_AI_ONBOARDING,
      planLibrary: { status: "ready", value: activePlanLibrary(READY_ANSWER_CHECK) },
      planChange: { ...EMPTY_PLAN_CHANGE_SURFACE, planId: "plan-slice1", checkEditing: true },
    });
    const editView = render(<ChatView />);
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    editView.unmount();

    const limitsModel = planCreationCard("limits");
    useEnduragentStore.setState({
      onboarding: NO_AI_ONBOARDING,
      planLibrary: { status: "loading", value: null },
      planChange: EMPTY_PLAN_CHANGE_SURFACE,
      chat: {
        ...EMPTY_CHAT_SURFACE,
        planCreation: limitsModel,
        planCreationLoaded: true,
        timeline: [{ kind: "plan-creation", model: limitsModel }],
        planCreationLimits: {
          rules: [],
          unmatched: [],
          reading: false,
          readFailed: false,
          preview: null,
        },
      },
    });
    const limitsView = render(<ChatView />);
    const field = screen.getByLabelText("Limits to plan around");
    await userEvent.type(field, "No hard rides on Mondays");
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Skip" })).toBeEnabled();
    const limits = field.closest<HTMLElement>('[data-parity="step.limits"]');
    if (limits === null) throw new TypeError("limits step missing");
    expect(
      within(limits).getByText("Choose an AI to turn typed limits into chips, or skip this step."),
      "a disabled Add says why and offers the way out",
    ).toBeInTheDocument();
    await userEvent.click(within(limits).getByRole("button", { name: "Choose AI" }));
    expect(
      document.querySelector('[data-coach-card="setup"] [data-setup-panel="ai-picker"]'),
      "Choose AI opens the Setup card's picker",
    ).not.toBeNull();
    limitsView.unmount();
  });

  it("enforces setupReady => canType and keeps canType false when first-launch language save fails", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["uk"]);
    const call = vi.fn(async (method: string) => {
      if (method === "setLanguagePreference") throw new TypeError("synthetic save failure");
      return { value: null };
    });
    const language = createLanguageSettingsController({
      clients: { getClient: async () => ({ call }) as never },
      view: { render: (next) => useEnduragentStore.getState().patchSettings({ language: next }) },
    });
    useEnduragentStore.setState({
      onboarding: READY_ONBOARDING,
      settingsPorts: { language: { set: (value: never) => void language.set(value) } } as never,
    });
    await act(async () => language.start());

    const beforeSave = useEnduragentStore.getState();
    expect(languageRequired(beforeSave)).toBe(true);
    expect(canType(beforeSave)).toBe(false);
    expect(setupReady(beforeSave)).toBe(false);

    await renderWithLanguage(<Shell onReady={() => {}} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("combobox", { name: "Language" }));
    await user.click(await screen.findByRole("option", { name: "Deutsch" }));
    await user.click(await screen.findByRole("button", { name: "Weiter" }));
    await screen.findByRole("alert");

    const afterFailedSave = useEnduragentStore.getState();
    expect(document.querySelector("[data-shell]")).toHaveAttribute("data-shell", "language");
    expect(languageRequired(afterFailedSave)).toBe(true);
    expect(languageDone(afterFailedSave)).toBe(false);
    expect(canType(afterFailedSave)).toBe(false);
    expect(setupReady(afterFailedSave)).toBe(false);
    language.dispose();
  });

  it("coalesces start() with an in-flight retryDecision() reconnect so getCoachDecision is not duplicated", async () => {
    let failFirstDecision = true;
    let releaseReconnect!: () => void;
    const reconnectGate = new Promise<void>((resolve) => {
      releaseReconnect = resolve;
    });
    const call = vi.fn(async (method: string) => {
      if (method === "getCoachDecision") {
        if (failFirstDecision) {
          failFirstDecision = false;
          throw new Error("synthetic initial decision failure");
        }
        return { decision: null };
      }
      if (method === "getChatQueue") return { schemaVersion: 1, revision: 0, items: [] };
      if (method === "getChatAttachmentComposer") {
        return { schemaVersion: 1, capabilities: null, draft: null };
      }
      if (method === "listPlanningRequests") return { deliveries: [], planCreation: null };
      return {};
    });
    const fakeClient = { call } as unknown as CoachClient;
    const clients: DesktopCoachClientProvider = {
      getClient: async () => fakeClient,
      reconnect: async () => {
        await reconnectGate;
        return fakeClient;
      },
      onConnectionOpen: () => () => undefined,
      close: async () => {},
    };
    const controller = createChatController({
      clients,
      view: { render: () => {} },
      refreshTrainingContext: async () => {},
      refreshSpend: async () => {},
      canType: () => true,
      canDrain: () => true,
    });

    await controller.start();
    expect(call.mock.calls.filter(([method]) => method === "getCoachDecision")).toHaveLength(1);

    const retryPromise = controller.retryDecision();
    const overlappingStart = controller.start();
    releaseReconnect();
    await Promise.all([retryPromise, overlappingStart]);

    expect(call.mock.calls.filter(([method]) => method === "getCoachDecision")).toHaveLength(2);
    controller.dispose();
  });
});
