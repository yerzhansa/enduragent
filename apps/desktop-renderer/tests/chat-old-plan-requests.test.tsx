import type {
  GetTimelinePageRpcResult,
  PlanningRequestDelivery,
  TranscriptPageEntry,
} from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChatController } from "../src/chat/controller";
import { createChatViewAdapter } from "../src/state/adapters/chat";
import { EMPTY_CHAT_SURFACE } from "../src/state/chat-slice";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { EMPTY_TRAINING_SURFACE } from "../src/state/training-slice";
import { ChatView } from "../src/ui/chat/ChatView";
import { renderLocalized as render } from "./language-harness";

const at = (time: string): number => Date.parse(`1998-03-02T${time}.000Z`);

function delivery(input: {
  readonly requestId: string;
  readonly messageId: string;
  readonly intent: string;
  readonly createdAtMs: number;
  readonly attachmentId: string | null;
}): PlanningRequestDelivery {
  const kind = input.attachmentId === null ? "plan_creation" : "workout_review";
  return {
    requestId: input.requestId,
    source: {
      kind,
      intent: input.intent,
      chatId: "desktop",
      messageId: input.messageId,
      attachmentId: input.attachmentId,
    },
    state: "delivered",
    attemptCount: 1,
    failureCode: null,
    retryable: false,
    createdAtMs: input.createdAtMs,
    updatedAtMs: input.createdAtMs + 2,
    deliveredAtMs: input.createdAtMs + 1,
    planningRequest: {
      requestId: input.requestId,
      kind,
      target: "active_plan",
      intent: input.intent,
      planConversationId: `plan-conversation-${input.requestId}`,
      proposalId: "proposal-old",
      requestedDateKey: null,
      resolvedDateKey: null,
      source: { chatId: "desktop", messageId: input.messageId, available: true },
      lifecycle: "open",
      attention: "needs_review",
      revision: 1,
      createdAtMs: input.createdAtMs,
      updatedAtMs: input.createdAtMs + 2,
      terminalResult: null,
    },
  };
}

type TurnEntry = Extract<TranscriptPageEntry, { readonly kind: "turn" }>;

const oldTurns: readonly TurnEntry[] = [
  {
    kind: "turn",
    turnId: "turn-old-plain",
    completedAt: "1998-03-02T09:00:00.000Z",
    athleteText: "How did my week look?",
    coachText: "A steady week with two easy rides.",
  },
  {
    kind: "turn",
    turnId: "turn-old-continued",
    completedAt: "1998-03-02T09:10:00.000Z",
    athleteText: "Can you build me a Plan for a spring race?",
    coachText: "Let us set that up in Plan.",
    planHandoff: {
      kind: "plan_creation",
      title: "Build a spring race Plan",
      intent: "Build a Plan for a spring 1998 race.",
    },
  },
  {
    kind: "turn",
    turnId: "turn-old-waiting",
    completedAt: "1998-03-02T09:30:00.000Z",
    athleteText: "Could Friday be lighter?",
    coachText: "That change is best reviewed in Plan.",
    planHandoff: {
      kind: "plan_change",
      title: "Review a lighter Friday",
      intent: "Keep Friday easy and move the endurance ride to Saturday.",
    },
  },
];

const oldTranscript: GetTimelinePageRpcResult = {
  schemaVersion: 1,
  status: "page",
  items: oldTurns.map((entry, index) => ({
    seq: index + 1,
    localDay: entry.completedAt.slice(0, 10),
    entry,
  })),
  reachedStart: true,
  reachedEnd: true,
};

const oldDeliveries: readonly PlanningRequestDelivery[] = [
  delivery({
    requestId: "request-old-continued",
    messageId: "turn-old-continued",
    intent: "Build a Plan for a spring 1998 race.",
    createdAtMs: at("09:12:00"),
    attachmentId: null,
  }),
  delivery({
    requestId: "request-old-workout",
    messageId: "message-old-workout",
    intent: "Review Tempo 3 × 12 in Plan.",
    createdAtMs: at("09:20:00"),
    attachmentId: "attachment-old-workout",
  }),
];

interface PlanningRequestsRead {
  readonly deliveries: readonly PlanningRequestDelivery[];
  readonly planCreation: null;
}

const readOldDeliveries = async (): Promise<PlanningRequestsRead> => ({
  deliveries: oldDeliveries,
  planCreation: null,
});

type UndeliveredState = Exclude<PlanningRequestDelivery["state"], "delivered">;

const undeliveredStates: readonly UndeliveredState[] = ["failed", "pending", "cancelled"];

function undeliveredDelivery(messageId: string, state: UndeliveredState): PlanningRequestDelivery {
  return {
    ...delivery({
      requestId: `request-old-${state}`,
      messageId,
      intent: "Keep Friday easy and move the endurance ride to Saturday.",
      createdAtMs: at("09:32:00"),
      attachmentId: null,
    }),
    state,
    failureCode: state === "failed" ? "plan_unavailable" : null,
    retryable: state !== "cancelled",
    deliveredAtMs: null,
    planningRequest: null,
  };
}

function launch(listPlanningRequests: () => Promise<PlanningRequestsRead> = readOldDeliveries) {
  const call = vi.fn().mockImplementation(async (method: string): Promise<unknown> => {
    switch (method) {
      case "getCoachDecision":
        return { decision: null };
      case "getChatQueue":
        return { schemaVersion: 1, revision: 0, items: [] };
      case "getChatAttachmentComposer":
        return {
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
              checkedAt: "1998-03-02T08:00:00.000Z",
            },
          },
          draft: null,
        };
      case "listPlanningRequests":
        return listPlanningRequests();
      default:
        throw new TypeError(`Unexpected ${method}`);
    }
  });
  const client = { call, close: vi.fn().mockResolvedValue(undefined) };
  const adapter = createChatViewAdapter({
    publish: (next) => useEnduragentStore.getState().setChatSurface(next),
  });
  const controller = createChatController({
    clients: {
      getClient: vi.fn().mockResolvedValue(client),
      reconnect: vi.fn().mockResolvedValue(client),
      onConnectionOpen: () => vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    },
    view: adapter.view,
    refreshTrainingContext: vi.fn().mockResolvedValue(undefined),
    refreshSpend: vi.fn().mockResolvedValue(undefined),
    readTimelinePage: async () => oldTranscript,
    canDrain: () => true,
  });
  return { controller, call };
}

describe("an old transcript that holds Plan requests", () => {
  beforeEach(() => {
    useEnduragentStore.setState({
      activeView: "chat",
      runtimeReady: true,
      chat: EMPTY_CHAT_SURFACE,
      firstSync: { status: "idle" },
      training: EMPTY_TRAINING_SURFACE,
      planLibrary: { status: "loading", value: null },
      planSurface: { status: "loading", value: null },
      chatActions: null,
      onboarding: READY_ONBOARDING,
    });
  });

  afterEach(() => {
    useEnduragentStore.setState({ chat: EMPTY_CHAT_SURFACE });
  });

  it("renders every message without a Plan request card, a gap or an error", async () => {
    const { controller, call } = launch();
    render(<ChatView />);
    await act(async () => {
      await controller.start();
    });

    expect(await screen.findByText("A steady week with two easy rides.")).toBeVisible();
    expect(screen.getByText("Let us set that up in Plan.")).toBeVisible();
    expect(screen.getByText("That change is best reviewed in Plan.")).toBeVisible();

    expect(document.querySelectorAll("[data-planning-request-id]")).toHaveLength(0);
    expect(screen.queryByRole("article", { name: "Plan request" })).toBeNull();
    expect(screen.queryByText("Needs review")).toBeNull();
    expect(screen.queryByText("Review Tempo 3 × 12 in Plan.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Review in Plan" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    const rows = document.querySelectorAll(".chat-messages > *");
    expect([...rows].flatMap((row) => row.getAttribute("data-variant") ?? [])).toEqual([
      "week",
      "day",
    ]);
    expect(rows).toHaveLength(8);
    for (const row of rows) expect(row.textContent?.trim()).not.toBe("");

    expect(call.mock.calls.map(([method]) => method)).not.toContain("resumePlanningRequests");
    controller.dispose();
  });

  it("hides every old handoff card while Chat checks which ones went to the old Plan page", async () => {
    const gate: { open?: () => void } = {};
    const held = new Promise<void>((resolve) => {
      gate.open = resolve;
    });
    const { controller } = launch(async () => {
      await held;
      return readOldDeliveries();
    });
    render(<ChatView />);
    let started: Promise<void> = Promise.resolve();
    await act(async () => {
      started = controller.start();
    });

    expect(await screen.findByText("Let us set that up in Plan.")).toBeVisible();
    expect(screen.getByText("That change is best reviewed in Plan.")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Build a spring race Plan" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Review a lighter Friday" })).toBeNull();

    await act(async () => {
      gate.open?.();
      await started;
    });
    expect(screen.getByRole("heading", { name: "Review a lighter Friday" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Build a spring race Plan" })).toBeNull();
    controller.dispose();
  });

  it("hides every old handoff card when Chat can't check them, and says what it couldn't check", async () => {
    const { controller } = launch(async () => {
      throw new Error("offline");
    });
    render(<ChatView />);
    await act(async () => {
      await controller.start();
    });

    expect(await screen.findByText("Let us set that up in Plan.")).toBeVisible();
    expect(screen.getByText("That change is best reviewed in Plan.")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Build a spring race Plan" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Review a lighter Friday" })).toBeNull();
    expect(
      within(screen.getByRole("alert")).getByText(
        "We couldn’t check for an unfinished Plan Creation. Reconnect and try again.",
      ),
    ).toBeVisible();
    controller.dispose();
  });

  it("keeps a handoff card hidden once Chat reads that it went to the old Plan page", async () => {
    const { controller } = launch();
    render(<ChatView />);
    await act(async () => {
      await controller.start();
    });

    expect(await screen.findByRole("heading", { name: "Review a lighter Friday" })).toBeVisible();
    expect(screen.getByText("Let us set that up in Plan.")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Build a spring race Plan" })).toBeNull();
    controller.dispose();
  });

  it.each(undeliveredStates)(
    "shows the card of a %s handoff request once Chat has read it",
    async (state) => {
      const { controller } = launch(async () => ({
        deliveries: [...oldDeliveries, undeliveredDelivery("turn-old-waiting", state)],
        planCreation: null,
      }));
      render(<ChatView />);
      await act(async () => {
        await controller.start();
      });

      expect(await screen.findByText("That change is best reviewed in Plan.")).toBeVisible();
      const waiting = screen
        .getByRole("heading", { name: "Review a lighter Friday" })
        .closest("aside");
      if (waiting === null) throw new TypeError("the old handoff card is missing");
      expect(
        within(waiting).getByText(
          "This request went to the old Plan page. Ask here in Chat to continue.",
        ),
      ).toBeVisible();
      expect(within(waiting).queryByRole("button")).toBeNull();
      expect(screen.queryByRole("heading", { name: "Build a spring race Plan" })).toBeNull();
      controller.dispose();
    },
  );

  it("keeps the last good read's cards when a later check fails", async () => {
    const listPlanningRequests = vi
      .fn<() => Promise<PlanningRequestsRead>>()
      .mockImplementationOnce(readOldDeliveries)
      .mockRejectedValueOnce(new Error("offline"));
    const { controller } = launch(listPlanningRequests);
    render(<ChatView />);
    await act(async () => {
      await controller.start();
    });
    expect(await screen.findByRole("heading", { name: "Review a lighter Friday" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Build a spring race Plan" })).toBeNull();

    await act(async () => {
      controller.refreshPlanCreation();
    });
    expect(
      within(await screen.findByRole("alert")).getByText(
        "We couldn’t check for an unfinished Plan Creation. Reconnect and try again.",
      ),
    ).toBeVisible();
    expect(listPlanningRequests).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { name: "Review a lighter Friday" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Build a spring race Plan" })).toBeNull();
    controller.dispose();
  });

  it("turns off Try again while Chat checks again for an unfinished Plan Creation", async () => {
    const gate: { fail?: (error: Error) => void } = {};
    const held = new Promise<PlanningRequestsRead>((_, reject) => {
      gate.fail = reject;
    });
    const listPlanningRequests = vi
      .fn<() => Promise<PlanningRequestsRead>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(held);
    const { controller } = launch(listPlanningRequests);
    render(<ChatView />);
    await act(async () => {
      await controller.start();
    });
    const tryAgain = (): HTMLElement =>
      within(screen.getByRole("alert")).getByRole("button", { name: "Try again" });
    expect(tryAgain()).toBeEnabled();

    await act(async () => {
      controller.refreshPlanCreation();
    });
    expect(listPlanningRequests).toHaveBeenCalledTimes(2);
    expect(tryAgain()).toBeDisabled();

    await act(async () => {
      gate.fail?.(new Error("still offline"));
      await Promise.resolve();
    });
    expect(tryAgain()).toBeEnabled();
    controller.dispose();
  });
});
