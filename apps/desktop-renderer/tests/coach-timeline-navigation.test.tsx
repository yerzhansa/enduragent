import type {
  ListTimelineDaysRpcParams,
  ListTimelineDaysRpcResult,
  SearchTimelineRpcParams,
  SearchTimelineRpcResult,
} from "@enduragent/coach-contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_CHAT_SURFACE,
  type ChatActions,
  type ChatTranscriptItemView,
} from "../src/state/chat-slice";
import { resetChatStream } from "../src/state/chat-stream";
import { CLOSED_ONBOARDING, READY_ONBOARDING } from "../src/state/onboarding-slice";
import { EMPTY_TRAINING_SURFACE } from "../src/state/training-slice";
import { useEnduragentStore } from "../src/state/store";
import { ChatView } from "../src/ui/chat/ChatView";
import { renderLocalized as render } from "./language-harness";

function message(
  id: string,
  seq: number,
  role: "athlete" | "coach",
  text: string,
): ChatTranscriptItemView {
  return {
    kind: "message",
    message: {
      id,
      seq,
      turnId: `turn-${seq}`,
      localDay: "1998-11-03",
      role,
      delivery: "complete",
      historical: true,
      text,
    },
  };
}

const TIMELINE: readonly ChatTranscriptItemView[] = [
  message("history:athlete:turn-1", 1, "athlete", "My long ride felt heavy."),
  message("history:coach:turn-1", 1, "coach", "Keep the **long ride** easy this week."),
  message("history:athlete:turn-2", 2, "athlete", "Sprints went well."),
  message("history:coach:turn-2", 2, "coach", "Good, rest tomorrow."),
];

function navigationActions() {
  const search = vi.fn(
    async (_request: SearchTimelineRpcParams): Promise<SearchTimelineRpcResult> => ({
      schemaVersion: 1,
      status: "results",
      total: 1,
      firstIndex: 0,
      matches: [{ seq: 1, localDay: "1998-11-03" }],
    }),
  );
  const listDays = vi.fn(
    async ({ month }: ListTimelineDaysRpcParams): Promise<ListTimelineDaysRpcResult> => ({
      schemaVersion: 1,
      month,
      days: [`${month}-03`, `${month}-05`],
      firstDay: `${month}-03`,
      today: `${month}-10`,
    }),
  );
  const loadTimelineWindow = vi.fn();
  const actions = {
    loadEarlier: vi.fn(),
    loadLater: vi.fn(),
    loadTimelineWindow,
    searchTimeline: search,
    listTimelineDays: listDays,
    retryHydration: vi.fn(),
    retryMigration: vi.fn(),
    saveAttachmentDraftText: vi.fn(),
  } as Partial<ChatActions> as ChatActions;
  return { actions, search, listDays, loadTimelineWindow };
}

function marks(): string[] {
  return [...document.querySelectorAll("mark[data-search-mark]")].map(
    (mark) => `${mark.hasAttribute("data-current") ? "*" : ""}${mark.textContent ?? ""}`,
  );
}

describe("coach timeline search and jump to a date", () => {
  let subject: ReturnType<typeof navigationActions>;

  beforeEach(() => {
    subject = navigationActions();
    useEnduragentStore.setState({
      activeView: "chat",
      runtimeReady: true,
      chat: { ...EMPTY_CHAT_SURFACE, timeline: TIMELINE, hydrationStatus: "ready" },
      firstSync: { status: "idle" },
      training: EMPTY_TRAINING_SURFACE,
      planLibrary: { status: "loading", value: null },
      planSurface: { status: "loading", value: null },
      chatActions: subject.actions,
      onboarding: READY_ONBOARDING,
    });
  });

  afterEach(() => {
    useEnduragentStore.setState({
      chat: EMPTY_CHAT_SURFACE,
      chatActions: null,
      onboarding: CLOSED_ONBOARDING,
    });
    resetChatStream();
  });

  it("opens with ⌘F, marks every match and outlines the first one of the current entry", async () => {
    const user = userEvent.setup();
    render(<ChatView />);

    await user.keyboard("{Meta>}f{/Meta}");
    const field = screen.getByRole("textbox", { name: "Search your conversation" });
    expect(field).toHaveFocus();
    await user.type(field, "long ride");

    await waitFor(() => expect(marks()).toEqual(["*long ride", "long ride"]));
    expect(subject.search).toHaveBeenCalledWith({ query: "long ride", limit: 50 });
    expect(subject.loadTimelineWindow).not.toHaveBeenCalled();
    expect(within(screen.getByRole("search")).getByText("1 of 1")).toBeVisible();
    expect(document.querySelector("mark[data-current]")?.closest("[data-timeline-seq]")).toBe(
      document.querySelector('[data-message-id="history:athlete:turn-1"]'),
    );

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("search")).toBeNull();
    expect(marks()).toEqual([]);
  });

  it("loads the window around a match that is not on screen", async () => {
    subject.search.mockResolvedValue({
      schemaVersion: 1,
      status: "results",
      total: 1,
      firstIndex: 0,
      matches: [{ seq: 90, localDay: "1998-08-03" }],
    });
    const user = userEvent.setup();
    render(<ChatView />);

    await user.click(screen.getByRole("button", { name: "Search conversation" }));
    await user.type(screen.getByRole("textbox", { name: "Search your conversation" }), "tempo");

    await waitFor(() =>
      expect(subject.loadTimelineWindow).toHaveBeenCalledWith({ kind: "around", seq: 90 }),
    );
  });

  it("shows days with messages, disables days outside the conversation and jumps to a picked day", async () => {
    const user = userEvent.setup();
    render(<ChatView />);

    await user.click(screen.getByRole("button", { name: "Jump to a date" }));
    const dialog = await screen.findByRole("dialog", { name: "Jump to a date" });
    const marked = await within(dialog).findByRole("button", {
      name: /(^|\s)5(\s|,).*has messages$/u,
    });
    expect(within(dialog).getByRole("button", { name: /(^|\s)2(\s|,|$)/u })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(within(dialog).getByRole("button", { name: /(^|\s)11(\s|,|$)/u })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(within(dialog).getByText("A dot marks a day with messages.")).toBeVisible();
    const month = subject.listDays.mock.calls[0]?.[0].month ?? "";
    expect(
      within(dialog).getByText(
        new Intl.DateTimeFormat("en-US", {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date(`${month}-01T00:00:00.000Z`)),
      ),
    ).toBeVisible();

    await user.click(marked);

    expect(subject.loadTimelineWindow).toHaveBeenCalledWith({
      kind: "day",
      localDay: `${month}-05`,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the jump-to-latest pill while a past window is showing and loads the latest on click", async () => {
    const user = userEvent.setup();
    render(<ChatView />);
    act(() => {
      useEnduragentStore.setState({
        chat: { ...useEnduragentStore.getState().chat, hydrationHasLater: true },
      });
    });

    await user.click(screen.getByRole("button", { name: "Jump to latest" }));

    expect(subject.loadTimelineWindow).toHaveBeenCalledWith({ kind: "latest" });
  });
});
