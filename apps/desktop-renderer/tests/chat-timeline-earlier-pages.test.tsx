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
import { ChatView } from "../src/ui/chat/ChatView";
import { renderLocalized as render } from "./language-harness";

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

function page(
  seqs: readonly number[],
  reachedStart: boolean,
): Extract<GetTimelinePageRpcResult, { readonly status: "page" }> {
  return {
    schemaVersion: 1,
    status: "page",
    items: seqs.map(turn),
    reachedStart,
    reachedEnd: true,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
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

function bootChat(
  readTimelinePage: (request: GetTimelinePageRpcParams) => Promise<GetTimelinePageRpcResult>,
) {
  const client = idleCoachClient();
  const adapter = createChatViewAdapter({
    publish: (next) =>
      flushSync(() => {
        useEnduragentStore.getState().setChatSurface(next);
      }),
  });
  const controller = createChatController({
    clients: {
      getClient: vi.fn(async () => client),
      reconnect: vi.fn(async () => client),
      onConnectionOpen: () => () => {},
      close: vi.fn(async () => {}),
    },
    view: adapter.view,
    refreshTrainingContext: vi.fn(async () => {}),
    refreshSpend: vi.fn(async () => {}),
    readTimelinePage,
    canDrain: () => true,
  });
  const actions = stubActions();
  Object.assign(actions, {
    loadEarlier: () => void controller.loadEarlier(),
    loadLater: () => void controller.timeline.loadLater(),
  });
  act(() => {
    useEnduragentStore.getState().bindChatActions(actions);
  });
  return controller;
}

function conversation(): HTMLElement {
  const element = document.querySelector(".conversation");
  if (!(element instanceof HTMLElement)) throw new TypeError("conversation missing");
  return element;
}

const shown = (layout: { scrollHeight: number; clientHeight: number }) => {
  const restore = [
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body),
    vi
      .spyOn(HTMLElement.prototype, "scrollHeight", "get")
      .mockImplementation(() => layout.scrollHeight),
    vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockImplementation(() => layout.clientHeight),
  ];
  return () => restore.forEach((spy) => spy.mockRestore());
};

describe("coach timeline earlier pages in the rendered Coach page", () => {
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

  it("fills a first page shorter than the view with the page before it", async () => {
    restoreLayout = shown({ scrollHeight: 400, clientHeight: 800 });
    const latest = deferred<GetTimelinePageRpcResult>();
    const readTimelinePage = vi.fn(async (request: GetTimelinePageRpcParams) =>
      request.anchor.kind === "before" ? page([1, 2], true) : latest.promise,
    );
    render(<ChatView />);
    const controller = bootChat(readTimelinePage);

    void controller.start();
    await vi.waitFor(() => expect(useEnduragentStore.getState().chat.workBlocked).toBe(false));
    latest.resolve(page([3, 4], false));

    await waitFor(() =>
      expect(readTimelinePage.mock.calls.map(([request]) => request.anchor)).toEqual([
        { kind: "latest" },
        { kind: "before", seq: 3 },
      ]),
    );
    await waitFor(() => expect(screen.getByText("Athlete message 1")).toBeInTheDocument());
    expect(screen.queryByText("Loading earlier messages…")).toBeNull();
    controller.dispose();
  });

  it("reads the earlier page the athlete scrolled to while the Coach poll is reading", async () => {
    const layout = { scrollHeight: 4_000, clientHeight: 800 };
    restoreLayout = shown(layout);
    const poll = deferred<GetTimelinePageRpcResult>();
    const readTimelinePage = vi.fn(async (request: GetTimelinePageRpcParams) => {
      if (request.anchor.kind === "after") return poll.promise;
      return request.anchor.kind === "before" ? page([1, 2], true) : page([3, 4], false);
    });
    render(<ChatView />);
    const controller = bootChat(readTimelinePage);
    void controller.start();
    await waitFor(() => expect(screen.getByText("Athlete message 3")).toBeInTheDocument());
    await vi.waitFor(() => expect(useEnduragentStore.getState().chat.workBlocked).toBe(false));

    const polling = controller.timeline.loadNewer();
    await vi.waitFor(() => expect(readTimelinePage).toHaveBeenCalledTimes(2));
    const view = conversation();
    view.scrollTop = 0;
    act(() => {
      view.dispatchEvent(new Event("scroll"));
    });
    poll.resolve(page([], false));
    await polling;

    await waitFor(() =>
      expect(readTimelinePage.mock.calls.map(([request]) => request.anchor)).toEqual([
        { kind: "latest" },
        { kind: "after", seq: 4 },
        { kind: "before", seq: 3 },
      ]),
    );
    await waitFor(() => expect(screen.getByText("Athlete message 1")).toBeInTheDocument());
    expect(screen.queryByText("Loading earlier messages…")).toBeNull();
    controller.dispose();
  });
});
