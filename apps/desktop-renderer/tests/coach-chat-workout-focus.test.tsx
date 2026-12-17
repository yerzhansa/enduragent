import type {
  ChatState,
  TimelinePageItem,
  WorkoutCardItem,
  WorkoutCardView,
} from "@enduragent/coach-contract";
import { act, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { ActionRow } from "../src/ui/kit-next/card-rows";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";

const RIDE: WorkoutCardItem = {
  id: "workout-1",
  change: "create",
  sport: "cycling",
  before: null,
  after: {
    name: "Easy spin",
    date: "1998-12-09",
    durationSeconds: 3_000,
    trainingLoad: null,
    description: null,
    power: null,
    steps: [],
  },
  mismatch: null,
  delivery: "not-tried",
};
const READY = { kind: "ready", note: "none" } as const;
const SENDING = { kind: "sending", done: 0 } as const;
const view = (
  state: WorkoutCardView["state"],
  workouts: WorkoutCardItem[] = [RIDE],
): WorkoutCardView => ({ setId: "set-1", revision: 1, entrySeq: null, workouts, state });

const decided = (answer: "workout-sent" | "workout-canceled", sent: boolean): TimelinePageItem =>
  ({
    seq: 9,
    localDay: "1998-12-08",
    entry: {
      kind: "card-resolved",
      recordedAt: "1998-12-08T08:00:00.000Z",
      cardId: "card:workout:set-1",
      resolution: {
        answer,
        workouts: [
          { change: "create", name: "Easy spin", date: "1998-12-09", durationS: 3_000, sent },
        ],
      },
    },
  }) as TimelinePageItem;

describe("keyboard focus on the workout card", () => {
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
    renderLocalized(<ChatView />);
  });
  afterEach(() => {
    chat.close();
    vi.unstubAllGlobals();
  });

  const show = (values: Partial<ChatState>) =>
    act(() => chat.show(chatState({ today: "1998-12-08", workout: null, ...values })));
  const card = () => {
    const found = document.querySelector<HTMLElement>('[data-coach-card="workout"]');
    if (found === null) throw new Error("no workout card on the screen");
    return found;
  };
  const press = (name: string) => {
    const button = within(card()).getByRole("button", { name });
    button.focus();
    fireEvent.click(button);
    return button as HTMLButtonElement;
  };
  const sentLine = () =>
    document.querySelector<HTMLElement>('[data-workout-line="card:workout:set-1"]');
  const watchFocus = () => {
    const moves: Element[] = [];
    const record = (event: FocusEvent) => {
      if (event.target instanceof Element) moves.push(event.target);
    };
    document.addEventListener("focusin", record);
    return {
      moves,
      stop: () => document.removeEventListener("focusin", record),
    };
  };
  const pressAgain = async (name: string) => {
    const button = within(card()).getByRole("button", { name });
    button.focus();
    const watch = watchFocus();
    fireEvent.click(button);
    await act(async () => undefined);
    return { button, watch };
  };
  const held = () => {
    let answer: (value: { status: "accepted" }) => void = () => undefined;
    chat.coach.act = () => new Promise((resolve) => (answer = resolve));
    return () => act(async () => answer({ status: "accepted" }));
  };

  it("keeps focus on the pressed button while the send waits, and a second press does nothing", async () => {
    let answer: (value: { status: "accepted" }) => void = () => undefined;
    chat.coach.act = () => new Promise((resolve) => (answer = resolve));
    await show({ workout: view(READY) });
    const send = press("Send to intervals.icu");
    expect(document.activeElement).toBe(send);
    expect(send.getAttribute("aria-disabled")).toBe("true");
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    await act(async () => undefined);
    expect(chat.coach.actions).toHaveLength(1);
    await act(async () => answer({ status: "accepted" }));
    await show({ workout: view(SENDING) });
    expect(document.activeElement).toBe(send);
    expect(send.textContent).toBe("Sending to intervals.icu…");
    expect(send.getAttribute("aria-disabled")).toBe("true");
  });

  it("moves focus to the Sent line when the card closes after the Sent line arrived", async () => {
    await show({ workout: view(READY) });
    const send = press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    await show({ workout: view(SENDING), items: [decided("workout-sent", true)] });
    expect(document.activeElement).toBe(send);
    await show({ items: [decided("workout-sent", true)] });
    expect(document.activeElement).toBe(sentLine());
    expect(sentLine()?.textContent).toContain("Easy spin");
  });

  it("moves focus to the Sent line when the card and the line change together", async () => {
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    await show({ items: [decided("workout-sent", true)] });
    expect(document.activeElement).toBe(sentLine());
    expect(sentLine()?.tabIndex).toBe(-1);
    expect(sentLine()?.className).toContain("focus:outline-none");
  });

  it("moves focus to the line that arrives after the card closed", async () => {
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    await show({});
    const log = document.querySelector('[role="log"]');
    expect(document.activeElement).toBe(log);
    expect(log?.hasAttribute("data-focus-hold")).toBe(true);
    expect(log?.className).toContain("data-focus-hold:focus-visible:inset-ring-0");
    await show({ items: [decided("workout-sent", true)] });
    expect(document.activeElement).toBe(sentLine());
    expect(log?.hasAttribute("data-focus-hold")).toBe(false);
  });

  it("moves focus to the Not sent line after Cancel", async () => {
    await show({ workout: view(READY) });
    press("Cancel");
    await act(async () => undefined);
    await show({ items: [decided("workout-canceled", false)] });
    expect(document.activeElement).toBe(sentLine());
    expect(sentLine()?.textContent).toContain("Not sent");
  });

  it("moves focus to the line that says why, when intervals.icu refuses the send", async () => {
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    await show({ workout: view({ kind: "partial", done: 0 }, [{ ...RIDE, delivery: "refused" }]) });
    const active = document.activeElement as HTMLElement;
    expect(active.getAttribute("data-outcome")).toBe("");
    expect(active.textContent).toContain("intervals.icu");
    expect(active.className).toContain("focus:outline-none");
  });

  it("moves focus to the line that says why, when intervals.icu does not answer", async () => {
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    await show({ workout: view({ kind: "ready", note: "unreachable" }) });
    expect((document.activeElement as HTMLElement).getAttribute("data-outcome")).toBe("");
  });

  it("moves focus to the alert when the press itself fails", async () => {
    chat.coach.act = () => ({ status: "refused", reason: "failed" });
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    expect(document.activeElement).toBe(within(card()).getByRole("alert"));
  });

  it("moves focus to the Sent line when focus dropped to the page while the send ran", async () => {
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    await show({ items: [decided("workout-sent", true)] });
    expect(document.activeElement).toBe(sentLine());
  });

  it("moves focus to the Sent line that arrives after the card closed when focus dropped to the page", async () => {
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    (document.activeElement as HTMLElement).blur();
    await show({});
    await show({ items: [decided("workout-sent", true)] });
    expect(document.activeElement).toBe(sentLine());
  });

  it("leaves focus on a sidebar item the athlete moved to before the card closed and the line came", async () => {
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    const nav = document.body.appendChild(document.createElement("nav"));
    const item = nav.appendChild(document.createElement("button"));
    item.focus();
    const watch = watchFocus();
    await show({});
    expect(document.querySelector('[role="log"]')?.hasAttribute("data-focus-hold")).toBe(false);
    await show({ items: [decided("workout-sent", true)] });
    watch.stop();
    nav.remove();
    expect(watch.moves).toEqual([]);
  });

  it("leaves focus alone when the athlete moved away before the card closed", async () => {
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    const box = document.getElementById("message") as HTMLTextAreaElement;
    box.focus();
    await show({ items: [decided("workout-sent", true)] });
    expect(document.activeElement).toBe(box);
  });

  it("leaves focus in the text box when the athlete Tabbed there while the send ran", async () => {
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    const box = document.getElementById("message") as HTMLTextAreaElement;
    box.focus();
    await show({ workout: view({ kind: "partial", done: 0 }, [{ ...RIDE, delivery: "refused" }]) });
    expect(document.activeElement).toBe(box);
  });

  it("leaves focus on another control of the card the athlete moved to while the send ran", async () => {
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    const info = within(card()).getByRole("button", { name: "How sending works" });
    info.focus();
    await show({ workout: view({ kind: "ready", note: "changed" }) });
    expect(document.activeElement).toBe(info);
  });

  it("moves focus to the line that says intervals.icu is not connected", async () => {
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view({ kind: "ready", note: "not-connected" }) });
    const active = document.activeElement as HTMLElement;
    expect(active.getAttribute("data-outcome")).toBe("");
    expect(active.textContent).toContain("Connect intervals.icu");
  });

  it("moves focus to the line that says the workout just changed", async () => {
    chat.coach.act = () => ({ status: "refused", reason: "changed" });
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    const active = document.activeElement as HTMLElement;
    expect(active.getAttribute("data-outcome")).toBe("");
    expect(active.textContent).toContain("just changed");
  });

  it("moves focus to the list of what was sent when two of three went", async () => {
    const three = ["a", "b", "c"].map((id) => ({ ...RIDE, id }));
    await show({ workout: view(READY, three) });
    press("Send 3 workouts");
    await act(async () => undefined);
    await show({ workout: view(SENDING, three) });
    const delivered = three.map((item, index) => ({
      ...item,
      delivery: index < 2 ? ("sent" as const) : ("refused" as const),
    }));
    await show({ workout: view({ kind: "partial", done: 2 }, delivered) });
    const active = document.activeElement as HTMLElement;
    expect(active.tagName).toBe("UL");
    expect(active.getAttribute("data-outcome")).toBe("");
    expect(active.className).toContain("focus:outline-none");
  });

  it("moves focus to the decided line after Dismiss on a refused send", async () => {
    await show({ workout: view({ kind: "partial", done: 0 }, [{ ...RIDE, delivery: "refused" }]) });
    press("Dismiss");
    await act(async () => undefined);
    await show({ items: [decided("workout-canceled", false)] });
    expect(document.activeElement).toBe(sentLine());
  });

  it("moves focus to the line that says why when it arrives before the press is answered", async () => {
    await show({ workout: view(READY) });
    const accept = held();
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({
      workout: view({ kind: "ready", note: "unreachable" }, [{ ...RIDE, delivery: "unreachable" }]),
    });
    await accept();
    const line = document.activeElement as HTMLElement;
    expect(line.getAttribute("data-outcome")).toBe("");
    expect(line.textContent).toContain("intervals.icu");
  });

  it("keeps focus on Try again through a second try after the first one failed", async () => {
    await show({
      workout: view({ kind: "ready", note: "unreachable" }, [{ ...RIDE, delivery: "unreachable" }]),
    });
    chat.coach.act = () => ({ status: "refused", reason: "failed" });
    press("Try again");
    await act(async () => undefined);
    expect(document.activeElement).toBe(within(card()).getByRole("alert"));
    const accept = held();
    const { button, watch } = await pressAgain("Try again");
    expect(document.activeElement).toBe(button);
    await accept();
    expect(document.activeElement).toBe(button);
    await show({ workout: view(SENDING) });
    expect(document.activeElement).toBe(button);
    watch.stop();
    expect(watch.moves).toEqual([]);
    await show({
      workout: view({ kind: "ready", note: "unreachable" }, [{ ...RIDE, delivery: "unreachable" }]),
    });
    const line = document.activeElement as HTMLElement;
    expect(line.getAttribute("data-outcome")).toBe("");
    expect(line.textContent).toContain("intervals.icu");
  });

  it("keeps focus on the line that says why when its words change", async () => {
    const unsure = (checking: "check-again" | null) =>
      view({ kind: "unsure", cause: "answer-lost", checking }, [{ ...RIDE, delivery: "unknown" }]);
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    await show({ workout: unsure(null) });
    const line = document.activeElement as HTMLElement;
    expect(line.getAttribute("data-outcome")).toBe("");
    const before = line.textContent;
    await show({ workout: unsure("check-again") });
    expect(document.activeElement).toBe(line);
    expect(line.textContent).not.toBe(before);
  });

  it("keeps focus on Send through a second send after the workout just changed", async () => {
    chat.coach.act = () => ({ status: "refused", reason: "changed" });
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view({ kind: "ready", note: "changed" }) });
    expect((document.activeElement as HTMLElement).textContent).toContain("just changed");
    const accept = held();
    const { button, watch } = await pressAgain("Send to intervals.icu");
    expect(document.activeElement).toBe(button);
    await show({ workout: view(SENDING) });
    expect(document.activeElement).toBe(button);
    await accept();
    expect(document.activeElement).toBe(button);
    watch.stop();
    expect(watch.moves).toEqual([]);
  });

  it("keeps focus on Check and try again through a second check after the first one failed", async () => {
    const unsure = (checking: "check-again" | null) =>
      view({ kind: "unsure", cause: "answer-lost", checking }, [{ ...RIDE, delivery: "unknown" }]);
    await show({ workout: unsure(null) });
    chat.coach.act = () => ({ status: "refused", reason: "failed" });
    press("Check and try again");
    await act(async () => undefined);
    expect(document.activeElement).toBe(within(card()).getByRole("alert"));
    chat.coach.act = () => ({ status: "accepted" });
    const { button, watch } = await pressAgain("Check and try again");
    expect(document.activeElement).toBe(button);
    await show({ workout: unsure("check-again") });
    expect(document.activeElement).toBe(button);
    watch.stop();
    expect(watch.moves).toEqual([]);
  });

  it("keeps the line that says why in focus when a refused retry is followed by a new card state", async () => {
    await show({
      workout: view({ kind: "ready", note: "unreachable" }, [{ ...RIDE, delivery: "unreachable" }]),
    });
    chat.coach.act = () => ({ status: "refused", reason: "changed" });
    press("Try again");
    await act(async () => undefined);
    const line = document.activeElement as HTMLElement;
    expect(line.getAttribute("data-outcome")).toBe("");
    expect(line.textContent).toContain("just changed");
    await show({ workout: view({ kind: "ready", note: "changed" }) });
    expect(document.activeElement).toBe(line);
  });

  it("never moves focus off the text box, even for a moment, when the card closes", async () => {
    await show({ workout: view(READY) });
    press("Send to intervals.icu");
    await act(async () => undefined);
    await show({ workout: view(SENDING) });
    const box = document.getElementById("message") as HTMLTextAreaElement;
    box.focus();
    const watch = watchFocus();
    await show({});
    expect(document.querySelector('[role="log"]')?.hasAttribute("data-focus-hold")).toBe(false);
    await show({ items: [decided("workout-sent", true)] });
    watch.stop();
    expect(document.activeElement).toBe(box);
    expect(watch.moves).toEqual([]);
  });

  it("does not take focus for a line nobody pressed for", async () => {
    await show({ items: [decided("workout-sent", true)] });
    expect(document.activeElement).not.toBe(sentLine());
    expect(useEnduragentStore.getState().coachChat.state?.workout).toBeNull();
  });
});

describe("keyboard focus: the shared action row", () => {
  const row = (disabled: boolean, onClick = vi.fn()) => (
    <ActionRow actions={[{ id: "go", label: "Go", onClick, disabled }]} />
  );

  it("keeps a focused button focusable when it turns off, and ignores presses", () => {
    const onClick = vi.fn();
    const { rerender, getByRole } = render(row(false, onClick));
    const button = getByRole("button") as HTMLButtonElement;
    button.focus();
    rerender(row(true, onClick));
    expect(document.activeElement).toBe(button);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.className).toContain("aria-disabled:opacity-64");
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    act(() => button.blur());
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-disabled")).toBeNull();
  });

  it("keeps an unfocused off button out of the Tab order", () => {
    const { getByRole } = render(row(true));
    const button = getByRole("button") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-disabled")).toBeNull();
  });
});
