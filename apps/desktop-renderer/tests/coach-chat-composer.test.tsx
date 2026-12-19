import type { ChatState } from "@enduragent/coach-contract";
import { MAX_CHAT_TURN_TEXT_BYTES } from "@enduragent/coach-contract";
import { act, cleanup, createEvent, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { Composer } from "../src/ui/coach-chat/Composer";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";

const REPLY: ChatState["reply"] = {
  turnId: "turn",
  messages: [],
  text: "",
  activity: "thinking",
  stopError: false,
};

const withFile = (status: "preprocessing" | "ready"): ChatState["composer"] =>
  ({
    draft: {
      text: "",
      attachments: [
        {
          attachmentId: "file",
          displayName: "notes.txt",
          kind: "document",
          extension: "txt",
          byteSize: 1_024,
          status,
          preview: { kind: "document", extractedTextChars: 10, visualPageCount: 0 },
        },
      ],
    },
  }) as unknown as ChatState["composer"];

const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message your coach" });
const send = () => screen.getByRole<HTMLButtonElement>("button", { name: "Send message" });

describe("the text box", () => {
  let chat: ReturnType<typeof startChatOnScreen>;
  const newest = vi.fn();

  beforeEach(() => {
    chat = startChatOnScreen();
    renderLocalized(<Composer onNewest={newest} />);
  });
  afterEach(() => chat.close());

  const show = (values: Partial<ChatState> = {}) => act(() => chat.show(chatState(values)));

  it("Send is off only when empty or while a file is not ready", async () => {
    expect(send().disabled).toBe(true);
    await userEvent.type(box(), "  ");
    expect(send().disabled).toBe(true);
    await userEvent.type(box(), "Hi");
    expect(send().disabled).toBe(false);
    await show({ composer: withFile("preprocessing") });
    expect(send().disabled).toBe(true);
    await show({ composer: withFile("ready") });
    expect(send().disabled).toBe(false);
  });

  it("a message that is too long stays in the text box and is not sent", async () => {
    await show();
    const long = "é".repeat(MAX_CHAT_TURN_TEXT_BYTES / 2 + 1);
    fireEvent.change(box(), { target: { value: long } });
    expect(screen.getByRole("alert").textContent).toBe(
      "This message is too long, so make it shorter or send it in parts.",
    );
    expect(send().disabled).toBe(false);
    await userEvent.click(send());
    expect(box().getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
    expect(box().value).toBe(long);
    expect(send().disabled).toBe(false);
    expect(chat.coach.actions).toEqual([]);

    fireEvent.change(box(), { target: { value: long.slice(2) } });
    expect(screen.queryByRole("alert")).toBeNull();
    await userEvent.click(send());
    expect(box().value).toBe("");
    await vi.waitFor(() => expect(chat.coach.actions).toHaveLength(1));
  });

  it("a busy card does not turn off the text box", async () => {
    await show({
      question: { questionId: "q", entrySeq: 1, answer: "option-waiting", optionId: "a" },
    });
    act(() => {
      const { showCoachChat, coachChat } = useEnduragentStore.getState();
      const actions = { ...coachChat.actions, "plan-change:one": "busy", "question:q": "busy" };
      showCoachChat({ actions: actions as typeof coachChat.actions });
    });
    await userEvent.type(box(), "Still works{Enter}");
    expect(chat.coach.actions).toMatchObject([{ kind: "send", text: "Still works" }]);
    expect(box().disabled).toBe(false);
  });

  it("the text box grows and Send is off when empty", () => {
    expect(send().disabled).toBe(true);
    expect(box().className).toContain("field-sizing-content");
    expect(box().className).toContain("max-h-[140px]");
    expect(box().placeholder).toBe("Message your coach");
  });

  it("Stop stays next to Send while the athlete types during a reply", async () => {
    await show({ reply: REPLY });
    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
    await userEvent.type(box(), "And Sunday?");
    await userEvent.click(send());
    await userEvent.click(screen.getByRole("button", { name: "Stop responding" }));
    expect(chat.coach.actions.map(({ kind }) => kind)).toEqual(["send", "stop"]);
    expect(newest).toHaveBeenCalled();
  });

  it("keeps its usual hint while the coach replies", async () => {
    await show({ reply: REPLY });
    expect(box().placeholder).toBe("Message your coach");
  });

  it("keeps the Draft hint while the coach replies at the Draft", async () => {
    const plan = {
      active: null,
      pending: [],
      decided: [],
      creation: { step: "draft" },
    } as unknown as ChatState["plan"];
    await show({ plan });
    expect(box().placeholder).toBe("Ask your coach to change this Draft");
    await show({ plan, reply: REPLY });
    expect(box().placeholder).toBe("Ask your coach to change this Draft");
  });

  it("Enter sends, but Shift with Enter and Enter of an input method do not", async () => {
    await userEvent.type(box(), "One{Shift>}{Enter}{/Shift}two");
    const composing = createEvent.keyDown(box(), { key: "Enter", isComposing: true });
    fireEvent(box(), composing);
    expect(composing.defaultPrevented).toBe(false);
    expect(box().value).toBe("One\ntwo");
    await userEvent.type(box(), "{Enter}");
    expect(box().value).toBe("");
  });

  it("added text goes below unsent text, with the cursor after it", async () => {
    await userEvent.type(box(), "Unsent");
    box().setSelectionRange(0, 0);
    act(() => useEnduragentStore.getState().requestComposerPrefill("About Friday: "));
    expect(box().value).toBe("Unsent\n\nAbout Friday: ");
    expect(box().selectionStart).toBe(box().value.length);
    expect(document.activeElement).toBe(box());
  });

  it("after a restart of the window, the cursor is after the unsent text", async () => {
    await userEvent.type(box(), "How was my");
    cleanup();
    act(() => chat.close());
    renderLocalized(<Composer onNewest={newest} />);
    box().blur();
    expect(document.activeElement).not.toBe(box());
    act(() => void (chat = startChatOnScreen(chat.storage)));
    expect(document.activeElement).toBe(box());
    await userEvent.keyboard(" ride?");
    expect(box().value).toBe("How was my ride?");
  });

  it("a message that the coach process refuses comes back into the text box with an error", async () => {
    await show();
    chat.coach.act = () => ({ status: "refused", reason: "failed" });
    await userEvent.type(box(), "Keep me{Enter}");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(box().value).toBe("Keep me");
  });
});

describe("the text box when Chat opens", () => {
  let chat: ReturnType<typeof startChatOnScreen>;

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    chat = startChatOnScreen();
  });
  afterEach(() => {
    chat.close();
    vi.unstubAllGlobals();
  });

  it("takes the focus when Chat opens on screen", async () => {
    await act(() => chat.show(chatState()));
    renderLocalized(<ChatView />);
    expect(screen.getByRole("textbox", { name: "Message your coach" })).toHaveFocus();
  });

  it("says outside the text box what the coach is doing while it replies", async () => {
    await act(() => chat.show(chatState({ reply: REPLY })));
    renderLocalized(<ChatView />);
    const log = screen.getByRole("log");
    expect(within(log).getByRole("status").textContent).toBe("Coach is replying…");
    await act(() => chat.show(chatState({ reply: { ...REPLY, activity: "reading-data" } })));
    expect(within(log).getByRole("status").textContent).toBe("Checking your training data…");
  });

  it("stays unfocused when the app opens on another page", async () => {
    useEnduragentStore.setState({ activeView: "calendar" });
    await act(() => chat.show(chatState()));
    renderLocalized(<ChatView />);
    expect(screen.getByRole("textbox", { name: "Message your coach" })).not.toHaveFocus();
  });
});
