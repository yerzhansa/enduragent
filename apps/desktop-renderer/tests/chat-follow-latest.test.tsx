import { act, screen, waitFor } from "@testing-library/react";
import type { CoachClient } from "@enduragent/coach-client";
import type {
  GetTimelinePageRpcParams,
  GetTimelinePageRpcResult,
  TimelinePageItem,
} from "@enduragent/coach-contract";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChatController } from "../src/chat/controller";
import { createChatViewAdapter } from "../src/state/adapters/chat";
import { EMPTY_CHAT_SURFACE, type ChatActions } from "../src/state/chat-slice";
import { resetChatStream } from "../src/state/chat-stream";
import { CLOSED_ONBOARDING, READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { EMPTY_TRAINING_SURFACE } from "../src/state/training-slice";
import { EMPTY_CHAT_STATE, reduceChatState, type ChatState } from "../src/turn-state";
import { ChatView } from "../src/ui/chat/ChatView";
import { renderLocalized as render } from "./language-harness";

const ROW_HEIGHT = 500;
const VIEW_HEIGHT = 400;

function turn(seq: number): TimelinePageItem {
  return {
    seq,
    localDay: "2001-01-01",
    entry: {
      kind: "turn",
      turnId: `turn-${seq}`,
      completedAt: "2001-01-01T00:00:00.000Z",
      athleteText: `Athlete message ${seq}`,
      coachText: `Coach reply ${seq}`,
    },
  };
}

function page(seqs: readonly number[]): GetTimelinePageRpcResult {
  return {
    schemaVersion: 1,
    status: "page",
    items: seqs.map(turn),
    reachedStart: true,
    reachedEnd: true,
  };
}

function idleCoachClient(): CoachClient {
  return {
    handshake: {} as CoachClient["handshake"],
    call: vi.fn((method: string) => {
      if (method === "getCoachDecision") return Promise.resolve({ decision: null }) as never;
      if (method === "getChatQueue") {
        return Promise.resolve({ schemaVersion: 1, revision: 0, items: [] }) as never;
      }
      if (method === "listPlanningRequests") {
        return Promise.resolve({ deliveries: [], planCreation: null }) as never;
      }
      if (method === "getChatAttachmentComposer") return new Promise(() => {}) as never;
      throw new TypeError(`unexpected ${method}`);
    }) as CoachClient["call"],
    close: vi.fn(async () => {}),
  };
}

function stubActions(): ChatActions {
  return new Proxy({} as ChatActions, {
    get: (target, key: keyof ChatActions) => {
      if (!(key in target)) Reflect.set(target, key, vi.fn());
      return Reflect.get(target, key);
    },
  });
}

function publishToStore() {
  return createChatViewAdapter({
    publish: (next) =>
      flushSync(() => {
        useEnduragentStore.getState().setChatSurface(next);
      }),
  });
}

function conversation(): HTMLElement {
  const element = document.querySelector(".conversation");
  if (!(element instanceof HTMLElement)) throw new TypeError("conversation missing");
  return element;
}

function atBottom(view: HTMLElement): boolean {
  return view.scrollTop >= view.scrollHeight - view.clientHeight;
}

function layOutEachRowAtRowHeight(): () => void {
  const spies = [
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body),
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return (
        this.querySelectorAll("[data-message-id], [data-conversation-projection]").length *
        ROW_HEIGHT
      );
    }),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(VIEW_HEIGHT),
  ];
  return () => spies.forEach((spy) => spy.mockRestore());
}

describe("Coach page follows the newest message", () => {
  let restoreLayout: () => void = () => {};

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
    restoreLayout = layOutEachRowAtRowHeight();
  });

  afterEach(() => {
    restoreLayout();
    useEnduragentStore.setState({
      chat: EMPTY_CHAT_SURFACE,
      firstSync: { status: "idle" },
      training: EMPTY_TRAINING_SURFACE,
      planLibrary: { status: "loading", value: null },
      planSurface: { status: "loading", value: null },
      chatActions: null,
      onboarding: CLOSED_ONBOARDING,
    });
    resetChatStream();
  });

  it("scrolls a Coach entry from the background poll into view", async () => {
    const readTimelinePage = vi.fn(async (request: GetTimelinePageRpcParams) =>
      request.anchor.kind === "after" ? page([5]) : page([1, 2, 3, 4]),
    );
    render(<ChatView />);
    const client = idleCoachClient();
    const controller = createChatController({
      clients: {
        getClient: vi.fn(async () => client),
        reconnect: vi.fn(async () => client),
        onConnectionOpen: () => () => {},
        close: vi.fn(async () => {}),
      },
      view: publishToStore().view,
      refreshTrainingContext: vi.fn(async () => {}),
      refreshSpend: vi.fn(async () => {}),
      readTimelinePage,
      canDrain: () => true,
    });
    act(() => {
      useEnduragentStore.getState().bindChatActions(stubActions());
    });
    void controller.start();
    await waitFor(() => expect(screen.getByText("Coach reply 4")).toBeInTheDocument());
    const view = conversation();
    expect(atBottom(view)).toBe(true);

    await controller.timeline.loadNewer();

    await waitFor(() => expect(screen.getByText("Coach reply 5")).toBeInTheDocument());
    expect(atBottom(view)).toBe(true);
    controller.dispose();
  });

  it("scrolls the athlete's sent message into view after they scrolled up", () => {
    render(<ChatView />);
    const adapter = publishToStore();
    let state: ChatState = EMPTY_CHAT_STATE;
    for (const index of [1, 2, 3, 4, 5]) {
      state = reduceChatState(state, {
        type: "append-athlete-message",
        id: `earlier-${index}`,
        occurredAtMs: index,
        text: `Earlier message ${index}`,
      });
    }
    act(() => adapter.view.render(state));
    const view = conversation();
    view.scrollTop = 0;
    act(() => {
      view.dispatchEvent(new Event("scroll"));
    });

    act(() =>
      adapter.view.render(
        reduceChatState(state, {
          type: "submit",
          requestKey: 1,
          occurredAtMs: 10,
          userMessage: "test",
          userMessageId: "sent",
          assistantMessageId: "reply",
          includeUser: true,
        }),
      ),
    );

    expect(screen.getByText("test")).toBeInTheDocument();
    expect(atBottom(view)).toBe(true);
  });

  it("leaves the reading position alone when the athlete's newest message goes away", () => {
    render(<ChatView />);
    const adapter = publishToStore();
    let state: ChatState = EMPTY_CHAT_STATE;
    for (const index of [1, 2, 3, 4, 5]) {
      state = reduceChatState(state, {
        type: "append-athlete-message",
        id: `earlier-${index}`,
        occurredAtMs: index,
        text: `Earlier message ${index}`,
      });
    }
    act(() => adapter.view.render(state));
    const view = conversation();
    view.scrollTop = 0;
    act(() => {
      view.dispatchEvent(new Event("scroll"));
    });

    act(() => adapter.view.render({ ...state, messages: state.messages.slice(0, -1) }));

    expect(screen.queryByText("Earlier message 5")).toBeNull();
    expect(view.scrollTop).toBe(0);
  });
});
