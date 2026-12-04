import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoachClientDisconnectedError, type CoachClient } from "@enduragent/coach-client";
import type {
  ChatAttachmentComposerReadModel,
  ChatQueueSnapshot,
  CoachTurnEventNotificationEnvelope,
  PlanCreationCardModel,
  QueuedChatMessage,
  TurnEvent,
} from "@enduragent/coach-contract";
import { createChatController } from "../src/chat/controller";
import type { DesktopCoachClientProvider } from "../src/coach-client";
import { createChatViewAdapter } from "../src/state/adapters/chat";
import { EMPTY_CHAT_SURFACE, EMPTY_PLAN_CHANGE_SURFACE } from "../src/state/chat-slice";
import { resetChatStream } from "../src/state/chat-stream";
import { useEnduragentStore } from "../src/state/store";
import { ChatView } from "../src/ui/chat/ChatView";
import { renderLocalized as render } from "./language-harness";

const MESSAGE = "Move my long ride to Sunday";
const REPLY = "Sunday works. Your long ride is now on Sunday.";
const WAIT_REASON = "To retry, finish the Plan questions or choose Later.";
const CHECK_REASON = "To retry, finish checking your Plan answer.";

const goalQuestionOpen: PlanCreationCardModel = {
  draft: null,
  calendarWindow: null,
  draftStale: false,
  pendingCheck: null,
  pendingCommitment: null,
  creationId: "01J00000000000000000000000",
  version: 1,
  status: "in-progress",
  readiness: "incomplete",
  answeredSummaries: [],
  openQuestion: {
    kind: "goal-question",
    step: { current: 1, total: 9 },
    prompt: "What is this Plan for?",
    candidates: [],
    eventNotListedOption: {
      label: "Event not listed",
      detail: "Tell me the event name and its exact date.",
      placeholder: "Event name",
      nameLabel: "Event name",
      dateLabel: "Event date",
    },
    fitnessOption: { label: "Improve without an event", detail: "Build fitness." },
  },
};

const commitmentCheckOpen: PlanCreationCardModel = {
  ...goalQuestionOpen,
  openQuestion: null,
  pendingCommitment: {
    text: "Keep my evenings free",
    rules: [],
    status: "clarify",
    unparsed: ["Keep my evenings free"],
  },
};

const emptyComposer: ChatAttachmentComposerReadModel = {
  schemaVersion: 1,
  capabilities: {
    schemaVersion: 1,
    active: { provider: "test", model: "text-only", transport: "test" },
    documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
    completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
    plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
    images: {
      enabled: false,
      mediaTypes: [],
      reason: "model_incompatible",
      source: "maintained_catalogue",
      checkedAt: "2001-01-01T00:00:00.000Z",
    },
  },
  draft: null,
};

function coachThatDropsItsFirstRun(planCreation: PlanCreationCardModel) {
  let revision = 0;
  let offline = false;
  let queued: QueuedChatMessage[] = [];
  const runs: string[] = [];
  const snapshot = (): ChatQueueSnapshot => ({
    schemaVersion: 1,
    revision,
    items: queued.map((item, position) => ({ ...item, position })),
  });
  const deliver = (options: unknown, event: TurnEvent): void => {
    const envelope: CoachTurnEventNotificationEnvelope = {
      jsonrpc: "2.0",
      method: "coach.turnEvent",
      params: { requestId: 1, requestMethod: "resumeChatQueue", turnId: event.turnId, event },
    };
    const callbacks = options as {
      onNotificationEnvelope?: (value: CoachTurnEventNotificationEnvelope) => void;
      onEvent?: (value: TurnEvent) => void;
    };
    callbacks.onNotificationEnvelope?.(envelope);
    callbacks.onEvent?.(event);
  };
  const call = vi.fn(async (method: string, request: unknown, options: unknown) => {
    switch (method) {
      case "getChatAttachmentComposer":
      case "saveChatAttachmentDraftText":
      case "clearChatAttachmentDraft":
        return emptyComposer;
      case "listPlanningRequests":
        return { deliveries: [], planCreation: null };
      case "plan_creation.start":
        return { status: "started", planCreation };
      case "getCoachDecision":
        return { decision: null };
      case "hasSession":
        return { hasSession: true };
      case "getChatQueue":
        if (offline) throw new CoachClientDisconnectedError(1006, "synthetic");
        return snapshot();
      case "enqueueChatMessage": {
        const value = request as { submissionId: string; text: string };
        revision += 1;
        queued.push({
          queuedMessageId: `queued-${value.submissionId}`,
          messageId: `message-${value.submissionId}`,
          submissionId: value.submissionId,
          text: value.text,
          kind: "ordinary",
          attachmentIds: [],
          position: queued.length,
          restored: false,
        });
        return snapshot();
      }
      case "resumeChatQueue": {
        runs.push(method);
        if (runs.length === 1) {
          offline = true;
          throw new CoachClientDisconnectedError(1006, "synthetic");
        }
        const turnId = `turn-${runs.length}`;
        deliver(options, { type: "turn-start", turnId, chatId: "desktop" } as TurnEvent);
        deliver(options, { type: "text_delta", turnId, delta: REPLY } as TurnEvent);
        deliver(options, { type: "final-text", turnId, text: REPLY } as TurnEvent);
        queued = [];
        revision += 1;
        return { snapshot: snapshot(), response: { text: REPLY } };
      }
      default:
        throw new TypeError(`unexpected coach call ${method}`);
    }
  });
  const client = {
    handshake: {} as CoachClient["handshake"],
    call,
    close: vi.fn(async () => {}),
  } as unknown as CoachClient;
  const reconnect = vi.fn(async () => {
    offline = false;
    return client;
  });
  return { client, reconnect, runs };
}

function mount(coach: ReturnType<typeof coachThatDropsItsFirstRun>) {
  const provider: DesktopCoachClientProvider = {
    getClient: vi.fn(async () => coach.client),
    reconnect: coach.reconnect,
    onConnectionOpen: vi.fn(() => () => {}),
    close: vi.fn(async () => {}),
  };
  const adapter = createChatViewAdapter({
    publish: (next) => useEnduragentStore.getState().setChatSurface(next),
    bufferStreaming: false,
  });
  const controller = createChatController({
    clients: provider,
    view: adapter.view,
    refreshTrainingContext: async () => {},
    refreshSpend: async () => {},
    refreshPlan: async () => {},
    refreshPlanLibrary: async () => {},
    readPlanLibrary: () => null,
    readPlanChange: () => useEnduragentStore.getState().planChange,
    publishPlanChange: (next) => useEnduragentStore.getState().setPlanChange(next),
    openChat: () => {},
    canChat: () => true,
  });
  const actions = new Proxy(
    {},
    {
      get:
        (_target, name) =>
        (...args: unknown[]) =>
          (controller as unknown as Record<string, (...values: unknown[]) => unknown>)[
            String(name)
          ]?.(...args),
    },
  );
  useEnduragentStore.getState().bindChatActions(actions as never);
  render(<ChatView />);
  return controller;
}

const retryButtons = () => screen.queryAllByRole("button", { name: "Retry message" });

beforeEach(() => {
  useEnduragentStore.setState({
    activeView: "chat",
    planChange: EMPTY_PLAN_CHANGE_SURFACE,
    chat: EMPTY_CHAT_SURFACE,
    firstSync: { status: "idle" },
    chatActions: null,
  });
});

afterEach(() => {
  useEnduragentStore.setState({ chat: EMPTY_CHAT_SURFACE, chatActions: null });
  resetChatStream();
});

describe("Retry while a Plan creation question holds Chat", () => {
  it("shows Retry disabled with the way out, and Retry sends after Later", async () => {
    const coach = coachThatDropsItsFirstRun(goalQuestionOpen);
    const controller = mount(coach);
    await act(async () => {
      await controller.start();
      await controller.submit(MESSAGE);
    });
    await vi.waitFor(() => expect(useEnduragentStore.getState().chat.status).toBe("interrupted"));
    expect(retryButtons()).toHaveLength(1);
    expect(retryButtons()[0]).toBeEnabled();
    expect(screen.queryByText(WAIT_REASON)).toBeNull();

    await act(async () => {
      await controller.openPlanCreation();
    });
    await vi.waitFor(() => expect(screen.getByText("What is this Plan for?")).toBeTruthy());

    const offered = retryButtons().filter(
      (button) => !button.hidden && !button.matches(":disabled"),
    );
    for (const button of offered) {
      await act(async () => {
        fireEvent.click(button);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect({
      enabledRetryButtons: offered.length,
      retriesThatRan: coach.runs.length - 1 + coach.reconnect.mock.calls.length,
    }).toEqual({ enabledRetryButtons: 0, retriesThatRan: 0 });
    expect(retryButtons()).toHaveLength(1);
    expect(retryButtons()[0]).toBeDisabled();
    expect(screen.getByText(WAIT_REASON)).toBeVisible();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Later" }));
    });
    expect(screen.queryByText(WAIT_REASON)).toBeNull();
    expect(retryButtons()[0]).toBeEnabled();
    await act(async () => {
      fireEvent.click(retryButtons()[0]!);
    });
    await vi.waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    expect(coach.reconnect).toHaveBeenCalledOnce();
    expect(coach.runs).toHaveLength(2);
  });

  it("says to finish checking the Plan answer while an answer check holds Chat", async () => {
    const coach = coachThatDropsItsFirstRun(commitmentCheckOpen);
    const controller = mount(coach);
    await act(async () => {
      await controller.start();
      await controller.submit(MESSAGE);
    });
    await vi.waitFor(() => expect(useEnduragentStore.getState().chat.status).toBe("interrupted"));

    await act(async () => {
      await controller.openPlanCreation();
    });
    await vi.waitFor(() => expect(screen.getByText("I could not use that answer")).toBeTruthy());
    expect(retryButtons()).toHaveLength(1);
    expect(retryButtons()[0]).toBeDisabled();
    expect(screen.getByText(CHECK_REASON)).toBeVisible();
    expect(screen.queryByText(WAIT_REASON)).toBeNull();
    expect(screen.queryByRole("button", { name: "Later" })).toBeNull();
  });
});
