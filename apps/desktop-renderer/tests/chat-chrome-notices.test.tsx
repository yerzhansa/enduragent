import { renderLocalized as render } from "./language-harness";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_CHAT_SURFACE,
  EMPTY_PLAN_CHANGE_SURFACE,
  type ChatMessageView,
  type ChatSurfaceState,
} from "../src/state/chat-slice";
import { CONVERSATION_HISTORY_START } from "../src/state/conversation-history-slice";
import { READY_ONBOARDING, CLOSED_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { EMPTY_TRAINING_SURFACE } from "../src/state/training-slice";
import { resetChatStream } from "../src/state/chat-stream";
import { ChatView } from "../src/ui/chat/ChatView";
import { ConversationHistoryRow } from "../src/ui/settings/ConversationHistory";

const STOPPED = "Response stopped. Your partial response is preserved.";
const CANCELLED = "Change cancelled. Training is unchanged; the preview remains in history.";
const PAUSED_PREFIX = "Plan Changes are paused";

function setChat(patch: Partial<ChatSurfaceState>): void {
  act(() => {
    useEnduragentStore.setState({ chat: { ...useEnduragentStore.getState().chat, ...patch } });
  });
}

function setPlanChangeNotice(notice: string | null): void {
  act(() => {
    useEnduragentStore.setState({
      planChange: { ...useEnduragentStore.getState().planChange, notice },
    });
  });
}

function athlete(id: string, historical = false): ChatMessageView {
  return { id, role: "athlete", delivery: "complete", historical, text: `Message ${id}` };
}

function activePlanLibrary(paused: boolean) {
  return {
    status: "ready" as const,
    value: {
      calendarConnected: false,
      legacy: null,
      creation: null,
      active: {
        supportingEventCandidates: [],
        planId: "plan-steady",
        version: 1,
        name: "Build steady power",
        start: "1998-09-07",
        end: "1998-10-04",
        weeks: 4,
        status: "active" as const,
        closeReason: null,
        closedAt: null,
        activatedAt: "1998-09-07",
        todayChoice: null,
        calendar: {
          status: "not-connected" as const,
          window: null,
          currentThrough: null,
          error: null,
        },
        creationId: null,
      },
      closed: [],
      pendingChangeCheck: null,
      changesPaused: paused ? { reason: "sync-age", since: "1998-09-10T00:00:00.000Z" } : null,
      changes: [],
    },
  };
}

function pinnedRow(): HTMLElement {
  const row = document.querySelector(".chat-pinned-row");
  if (!(row instanceof HTMLElement)) throw new TypeError("pinned row missing");
  return row;
}

describe("chat chrome notices", () => {
  beforeEach(() => {
    useEnduragentStore.setState({
      activeView: "chat",
      runtimeReady: true,
      chat: EMPTY_CHAT_SURFACE,
      training: EMPTY_TRAINING_SURFACE,
      planLibrary: activePlanLibrary(false) as never,
      planSurface: { status: "loading", value: null },
      planChange: EMPTY_PLAN_CHANGE_SURFACE,
      chatActions: null,
      onboarding: READY_ONBOARDING,
    });
  });

  afterEach(() => {
    useEnduragentStore.setState({
      chat: EMPTY_CHAT_SURFACE,
      planLibrary: { status: "loading", value: null },
      planChange: EMPTY_PLAN_CHANGE_SURFACE,
      onboarding: CLOSED_ONBOARDING,
      conversationHistory: CONVERSATION_HISTORY_START,
      conversationHistoryActions: null,
    });
    resetChatStream();
  });

  it("shows the Stop notice directly above the composer, not in the pinned top row", () => {
    render(<ChatView />);
    setChat({ status: "interrupted", notice: STOPPED, noticeRetry: true, interrupted: true });

    const notice = screen.getByText(STOPPED).closest(".chat-notice");
    const shell = document.querySelector(".composer-shell");
    if (!(notice instanceof HTMLElement) || !(shell instanceof HTMLElement)) {
      throw new TypeError("notice or composer missing");
    }
    expect(notice.closest(".composer-wrap")).not.toBeNull();
    expect(pinnedRow()).not.toContainElement(notice);
    expect(pinnedRow().hidden).toBe(true);
    expect(notice.compareDocumentPosition(shell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("clears a Plan Change notice once the athlete sends the next message", () => {
    render(<ChatView />);
    setChat({ messages: [athlete("before")] });
    setPlanChangeNotice(CANCELLED);
    expect(pinnedRow()).toHaveTextContent(CANCELLED);
    expect(pinnedRow().hidden).toBe(false);

    setChat({ messages: [athlete("before"), athlete("after")] });

    expect(screen.queryByText(CANCELLED)).toBeNull();
    expect(pinnedRow().hidden).toBe(true);
  });

  it("clears a Plan Change notice when the next message waits in the queue", () => {
    render(<ChatView />);
    setPlanChangeNotice(CANCELLED);
    setChat({ queued: [{ id: "q-1", text: "Later", command: false, restored: false }] });

    expect(screen.queryByText(CANCELLED)).toBeNull();
  });

  it("keeps a Plan Change notice across a tab switch and older history loading", () => {
    render(<ChatView />);
    setChat({ messages: [athlete("before")] });
    setPlanChangeNotice(CANCELLED);

    act(() => useEnduragentStore.setState({ activeView: "calendar" }));
    act(() => useEnduragentStore.setState({ activeView: "chat" }));
    setChat({ messages: [athlete("older", true), athlete("before")] });

    expect(pinnedRow()).toHaveTextContent(CANCELLED);
  });

  it("shows a newer Plan Change notice again after an earlier one cleared", () => {
    render(<ChatView />);
    setPlanChangeNotice(CANCELLED);
    setChat({ messages: [athlete("after")] });
    expect(screen.queryByText(CANCELLED)).toBeNull();

    setPlanChangeNotice(null);
    setPlanChangeNotice("The latest Change is no longer eligible for Undo.");

    expect(pinnedRow()).toHaveTextContent("The latest Change is no longer eligible for Undo.");
  });

  it("keeps the paused notice after the athlete sends, because the pause is still true", () => {
    useEnduragentStore.setState({ planLibrary: activePlanLibrary(true) as never });
    render(<ChatView />);
    setChat({ messages: [athlete("after")] });

    expect(pinnedRow()).toHaveTextContent(PAUSED_PREFIX);
  });

  it("never stacks the Stop notice with a Plan Change notice in the pinned row", () => {
    render(<ChatView />);
    setPlanChangeNotice(CANCELLED);
    setChat({ status: "interrupted", notice: STOPPED, noticeRetry: true, interrupted: true });

    expect(pinnedRow().querySelectorAll('[role="status"], [role="alert"]')).toHaveLength(1);
    expect(pinnedRow()).not.toHaveTextContent(STOPPED);
  });
});

describe("Delete history dialog focus", () => {
  beforeEach(() => {
    useEnduragentStore.setState({
      chat: EMPTY_CHAT_SURFACE,
      conversationHistory: {
        summary: { status: "ready", messages: 12, firstLocalDay: "1998-09-07" },
        deleting: false,
        result: null,
      },
      conversationHistoryActions: {
        refresh: vi.fn(),
        dismissResult: vi.fn(),
        erase: vi.fn(async () => {
          useEnduragentStore.setState({
            conversationHistory: {
              ...useEnduragentStore.getState().conversationHistory,
              result: "deleted",
            },
          });
          return true;
        }),
      },
    });
  });

  for (const close of ["Cancel", "Escape", "Delete"] as const) {
    it(`returns focus to Delete history… after ${close}`, async () => {
      const user = userEvent.setup();
      render(<ConversationHistoryRow />);
      const trigger = screen.getByRole("button", { name: "Delete history…" });

      await user.click(trigger);
      const dialog = await screen.findByRole("dialog");
      if (close === "Escape") await user.keyboard("{Escape}");
      else if (close === "Cancel") await user.click(screen.getByRole("button", { name: "Cancel" }));
      else {
        const buttons = Array.from(dialog.querySelectorAll("button"));
        await user.click(buttons[buttons.length - 1] as HTMLButtonElement);
      }

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(trigger).toHaveFocus());
    });
  }
});
