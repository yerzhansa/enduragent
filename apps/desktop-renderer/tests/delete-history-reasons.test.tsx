import type {
  ConversationHistoryRpcResult,
  DeleteHistoryRefusal,
} from "@enduragent/coach-contract";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createConversationHistoryController } from "../src/settings/conversation-history-controller";
import { CONVERSATION_HISTORY_START } from "../src/state/conversation-history-slice";
import { useEnduragentStore } from "../src/state/store";
import { ConversationHistoryRow } from "../src/ui/settings/ConversationHistory";
import { renderLocalized as render } from "./language-harness";

const REASONS = [
  [
    "reply-running",
    "Wait for the coach to finish replying",
    "Wait for the coach to finish replying, then try again.",
  ],
  [
    "message-waiting",
    "Remove the waiting message, or wait until it is sent",
    "Remove the waiting message, or wait until it is sent, then try again.",
  ],
  [
    "reply-stopped",
    "Choose Retry or Discard in Chat first",
    "Choose Retry or Discard in Chat, then try again.",
  ],
  [
    "option-waiting",
    "Skip the question, or wait until your choice is sent",
    "Skip the question, or wait until your choice is sent, then try again.",
  ],
  [
    "workout-sending",
    "Wait until the workout is sent",
    "Wait until the workout is sent to intervals.icu, then try again.",
  ],
] as const satisfies readonly (readonly [DeleteHistoryRefusal, string, string])[];

const button = () => screen.getByRole("button", { name: "Delete history…" });
const row = () => screen.getByText("Conversation history").closest("[data-conversation-history]")!;

describe("the Settings row and the dialog name the reason", () => {
  let refusal: ConversationHistoryRpcResult["refusal"];
  let shown = true;
  const read = vi.fn(async () => ({
    schemaVersion: 1 as const,
    messages: 4,
    firstLocalDay: "1998-03-02",
    ...(refusal === undefined ? {} : { refusal }),
  }));
  const erase = vi.fn(async () =>
    refusal
      ? { schemaVersion: 2 as const, status: "refused" as const, reason: refusal }
      : { schemaVersion: 1 as const, status: "deleted" as const, deletedEntries: 4 },
  );
  let controller: ReturnType<typeof createConversationHistoryController>;

  beforeEach(() => {
    vi.useFakeTimers();
    read.mockClear();
    shown = true;
    const store = useEnduragentStore.getState();
    store.setConversationHistory(CONVERSATION_HISTORY_START);
    controller = createConversationHistoryController({
      read,
      erase,
      afterErase: async () => undefined,
      publish: (next) => act(() => store.setConversationHistory(next)),
      shown: () => shown,
    });
    store.bindConversationHistoryActions(controller);
  });
  afterEach(() => {
    controller.dispose();
    useEnduragentStore.getState().bindConversationHistoryActions(null);
    vi.useRealTimers();
  });

  const open = async () => {
    render(<ConversationHistoryRow />);
    controller.refresh();
    await act(() => vi.advanceTimersByTimeAsync(0));
  };

  it.each(REASONS)("the Settings row names the reason %s", async (reason, text) => {
    refusal = reason;
    await open();
    expect(within(row() as HTMLElement).getByRole("status")).toHaveTextContent(text);
    expect(button()).toBeDisabled();
  });

  it.each(REASONS)("the dialog names the reason %s", async (reason, text, dialogText) => {
    refusal = null;
    await open();
    fireEvent.click(button());
    refusal = reason;
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("alert")).toHaveTextContent(dialogText);
    expect(within(dialog).getByRole("button", { name: "Delete" })).toBeEnabled();
    expect(row()).toHaveTextContent(text);

    refusal = null;
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("the reason goes away by itself while Settings is open, and nothing reads while it is closed", async () => {
    refusal = "reply-running";
    await open();
    refusal = null;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(button()).toBeEnabled();
    expect(row()).not.toHaveTextContent("Wait for the coach");
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(read).toHaveBeenCalledTimes(2);

    refusal = "message-waiting";
    shown = false;
    controller.refresh();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("with the old Chat the window itself says that the coach works", async () => {
    refusal = undefined;
    const { chat } = useEnduragentStore.getState();
    useEnduragentStore.setState({ chat: { ...chat, status: "streaming" } });
    await open();
    expect(row()).toHaveTextContent("Wait for the coach to finish");
    expect(button()).toBeDisabled();
    act(() => useEnduragentStore.setState({ chat }));
    expect(button()).toBeEnabled();
  });
});
