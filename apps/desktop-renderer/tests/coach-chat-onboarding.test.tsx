import type { ChatState, TimelinePageItem } from "@enduragent/coach-contract";
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatRows, rowSource } from "../src/coach-chat/rows";
import { EMPTY_CHAT } from "../src/coach-chat/state";
import type { CoachReceipt } from "../src/onboarding/coach-setup";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { chatState, startChatOnScreen, turnItem } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import { TEST_LLM_CONFIGURATION } from "./onboarding-harness";

const MONDAY = 1;
const AT_8 = Date.parse("2031-05-14T08:00:00.000Z");

const turnAt = (seq: number, completedAt: string): TimelinePageItem => {
  const item = turnItem(seq);
  return { ...item, entry: { ...item.entry, completedAt } as TimelinePageItem["entry"] };
};

const aiReceipt = (occurredAtMs: number | null): CoachReceipt => ({
  kind: "ai",
  provider: "deepseek",
  occurredAtMs,
  state: "connected",
});

const keysOf = (values: Partial<ChatState>, receipts: readonly CoachReceipt[]) => {
  const source = rowSource({ ...EMPTY_CHAT, link: "open", state: chatState(values) });
  return source === null
    ? []
    : chatRows(source, MONDAY, receipts)
        .filter(({ kind }) => kind !== "week" && kind !== "day")
        .map(({ key }) => key);
};

const WAITING: ChatState["waiting"] = [
  { kind: "message", submissionId: "m1", text: "Hi", attachments: [], answersQuestionId: null },
];

describe("where the setup lines stand (ADR-0095, EC-11)", () => {
  it("a setup line stands after the last entry that came before it", () => {
    const items = [turnAt(1, "2031-05-14T07:00:00.000Z"), turnAt(2, "2031-05-14T09:00:00.000Z")];
    expect(keysOf({ items }, [aiReceipt(AT_8)])).toEqual([
      "turn:turn-1",
      "setup:ai",
      "turn:turn-2",
    ]);
  });

  it("a setup line made after every entry stands above the message that waits", () => {
    const items = [turnAt(1, "2031-05-14T07:00:00.000Z")];
    expect(keysOf({ items, waiting: WAITING }, [aiReceipt(AT_8)])).toEqual([
      "turn:turn-1",
      "setup:ai",
      "message:m1",
    ]);
    expect(keysOf({ waiting: WAITING }, [aiReceipt(null)])).toEqual(["setup:ai", "message:m1"]);
  });

  it("a setup line made today after yesterday's last entry stands under Today", () => {
    const yesterday = { ...turnAt(1, "2031-05-13T07:00:00.000Z"), localDay: "2031-05-13" };
    const source = rowSource({
      ...EMPTY_CHAT,
      link: "open",
      state: chatState({ items: [yesterday], today: "2031-05-14" }),
    });
    const rows = source === null ? [] : chatRows(source, MONDAY, [aiReceipt(null)]);
    expect(rows.map(({ kind }) => kind)).toEqual(["week", "day", "entry", "day", "setup"]);
    expect(rows.at(-2)).toMatchObject({ kind: "day", day: "2031-05-14" });
  });

  it("a setup line older than the loaded entries waits until the start is loaded", () => {
    const items = [turnAt(5, "2031-05-14T09:00:00.000Z")];
    expect(keysOf({ items, reachedStart: false }, [aiReceipt(AT_8)])).toEqual(["turn:turn-5"]);
    expect(keysOf({ items, reachedStart: true }, [aiReceipt(AT_8)])).toEqual([
      "setup:ai",
      "turn:turn-5",
    ]);
  });
});

describe("the setup lines, the rides chip and the starters of the new Chat", () => {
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

  const show = async (trainingData: boolean, values: Partial<ChatState> = {}) => {
    useEnduragentStore.setState({
      onboarding: {
        ...READY_ONBOARDING,
        readiness: { provider: true, trainingData },
        configuration: {
          ...TEST_LLM_CONFIGURATION,
          active: { provider: "deepseek", model: "deepseek-chat", kind: "listed" },
        },
      } as never,
      coachSetupConnectedAt: { ai: AT_8, training: trainingData ? AT_8 + 1 : null },
      ridesChipDismissed: false,
    });
    await act(() => chat.show(chatState(values)));
    return renderLocalized(<ChatView />);
  };

  const starters = () => document.querySelector<HTMLElement>("[data-starter-prompts]");

  it("with an AI and no rides: the AI line, the rides chip, and starters that need no rides", async () => {
    const requestIntervalsSignIn = vi.fn();
    useEnduragentStore.setState({ requestIntervalsSignIn });
    await show(false);
    const log = screen.getByRole("log");
    const line = log.querySelector('[data-coach-card-receipt="setup-ai"]');
    expect(line?.textContent).toBe("Coach AI connected: DeepSeek");
    expect(line?.getAttribute("data-receipt-state")).toBe("connected");
    expect(
      log.firstElementChild?.classList.contains("justify-end"),
      "setup lines are not messages: the empty conversation starts at the top (B17)",
    ).toBe(false);
    expect(starters()?.dataset["starterPrompts"]).toBe("without-rides");
    expect(
      within(starters()!)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Build a training plan", "What should I ride today?", "How do I find my FTP?"]);
    const chip = log.querySelector<HTMLElement>('[data-coach-card="rides-chip"]')!;
    await userEvent.click(within(chip).getByRole("button", { name: "Connect intervals.icu" }));
    expect(requestIntervalsSignIn).toHaveBeenCalledOnce();
    await userEvent.click(within(chip).getByRole("button", { name: "Dismiss" }));
    expect(log.querySelector('[data-coach-card="rides-chip"]')).toBeNull();
    expect(document.activeElement?.id).toBe("message");
  });

  it("once rides are added the chip leaves, a training line shows, and the starters use the rides", async () => {
    await show(true);
    const log = screen.getByRole("log");
    expect(log.querySelector('[data-coach-card="rides-chip"]')).toBeNull();
    expect(log.querySelector('[data-coach-card-receipt="setup-training"]')?.textContent).toBe(
      "Training data added: ride files",
    );
    expect(starters()?.dataset["starterPrompts"]).toBe("with-rides");
    expect(
      within(starters()!)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Review my latest ride", "Build a training plan", "How’s my form this week?"]);
  });

  it("a starter pressed twice at once sends one message", async () => {
    await show(true);
    const starter = screen.getByRole("button", { name: "Review my latest ride" });

    act(() => {
      fireEvent.click(starter);
      fireEvent.click(starter);
    });
    await act(async () => {});

    expect(chat.coach.actions.filter(({ kind }) => kind === "send")).toEqual([
      expect.objectContaining({ text: "Review my latest ride" }),
    ]);
    expect(starters()).toBeNull();
  });

  it("a starter pressed with the keyboard sends once and leaves the message box focused (WCAG 2.4.3)", async () => {
    await show(true);
    screen.getByRole("button", { name: "Review my latest ride" }).focus();

    await userEvent.keyboard("{Enter}");

    expect(chat.coach.actions.filter(({ kind }) => kind === "send")).toEqual([
      expect.objectContaining({ text: "Review my latest ride" }),
    ]);
    expect(starters()).toBeNull();
    expect(document.activeElement?.id).toBe("message");
  });

  it("a key that stopped working says so on its line, and no chip or starters show", async () => {
    await show(false, {
      waiting: WAITING,
      sending: { kind: "ai-refused", failure: "auth", provider: "deepseek" },
    });
    const line = screen.getByRole("log").querySelector('[data-coach-card-receipt="setup-ai"]');
    expect(line?.textContent).toBe("Coach AI: DeepSeek key not working");
    expect(line?.getAttribute("data-receipt-state")).toBe("key-failed");
    expect(document.querySelector('[data-coach-card="rides-chip"]')).toBeNull();
    expect(starters()).toBeNull();
  });
});
