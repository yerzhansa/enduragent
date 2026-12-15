import type {
  ChatPlan,
  ChatState,
  RunningReply,
  StoppedReply,
  TimelinePageItem,
  WorkoutCardView,
} from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatRows, rowSource, weekOf } from "../src/coach-chat/rows";
import { EMPTY_CHAT } from "../src/coach-chat/state";
import { useEnduragentStore } from "../src/state/store";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { chatState, startChatOnScreen, turnItem } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";

const MONDAY = 1;
const rowsOf = (values: Partial<ChatState>) => {
  const source = rowSource({ ...EMPTY_CHAT, link: "open", state: chatState(values) });
  return source === null ? [] : chatRows(source, MONDAY, []);
};
const keysOf = (...args: Parameters<typeof rowsOf>) =>
  rowsOf(...args)
    .filter(({ kind }) => kind !== "week" && kind !== "day")
    .map(({ key }) => key);
const planOf = (values: object) =>
  ({ active: null, pending: [], decided: [], ...values }) as unknown as ChatPlan;

const REPLY: RunningReply = {
  turnId: "turn-9",
  messages: [{ messageId: "one", text: "How far?", attachments: [] }],
  text: "",
  activity: "thinking",
  stopError: false,
};
const STOPPED: StoppedReply = { ...REPLY, reason: "stopped" };

describe("the order of the conversation", () => {
  it("a card stands after the entry that its place names, and a card with no place yet stands below the reply", () => {
    const planPlaces = [
      { changeId: "early", afterSeq: 1 },
      { changeId: "first", afterSeq: 0 },
      { changeId: "now", afterSeq: null },
    ];
    expect(keysOf({ items: [turnItem(1), turnItem(2)], planPlaces, reply: REPLY })).toEqual([
      "plan-change:first",
      "turn:turn-1",
      "plan-change:early",
      "turn:turn-2",
      "turn:turn-9",
      "plan-change:now",
    ]);
  });

  it("a workout card stands below the reply that made it, while the reply runs and while its turn is stored (FR-028)", () => {
    const workout = (entrySeq: number | null): WorkoutCardView => ({
      setId: "set-1",
      revision: 1,
      entrySeq,
      workouts: [],
      state: { kind: "ready", note: "none" },
    });
    expect(keysOf({ items: [turnItem(1)], reply: REPLY, workout: workout(null) })).toEqual([
      "turn:turn-1",
      "turn:turn-9",
      "workout:set-1",
    ]);
    const stored = turnItem(2, { athleteText: "How far?" });
    const entry = (seq: number) =>
      ({
        seq,
        localDay: stored.localDay,
        entry: { kind: "card", recordedAt: "2031-05-14T08:00:01.000Z" },
      }) as unknown as TimelinePageItem;
    const items = [
      turnItem(1),
      { ...stored, entry: { ...stored.entry, turnId: REPLY.turnId } },
      entry(3),
      entry(4),
    ];
    expect(keysOf({ items, reply: REPLY, workout: workout(3) })).toEqual([
      "turn:turn-1",
      "turn:turn-9",
      "entry:3",
      "workout:set-1",
      "entry:4",
    ]);
    const interrupted = { ...items[1]!, entry: { ...items[1]!.entry, delivery: "interrupted" } };
    expect(
      keysOf({ items: [items[0]!, interrupted as TimelinePageItem, entry(3)], reply: REPLY }),
    ).toEqual(["turn:turn-1", "entry:3", "turn:turn-9"]);
  });

  it("a card whose entry is not loaded waits for it, but a card that asks shows at the top", () => {
    const state = {
      items: [turnItem(5)],
      reachedStart: false,
      plan: planOf({ pending: [{ changeId: "asks" }] }),
      planPlaces: [
        { changeId: "asks", afterSeq: 2 },
        { changeId: "decided", afterSeq: 3 },
      ],
    };
    expect(keysOf(state)).toEqual(["plan-change:asks", "turn:turn-5"]);
    expect(keysOf({ ...state, reachedStart: true })).toEqual([
      "plan-change:asks",
      "plan-change:decided",
      "turn:turn-5",
    ]);
  });

  it("an item with the same id shows once", () => {
    const entry = { ...turnItem(9).entry, delivery: "interrupted" } as TimelinePageItem["entry"];
    const interrupted = { ...turnItem(1), entry };
    const items = [interrupted, turnItem(2), { ...turnItem(9), seq: 3 }];
    expect(keysOf({ items })).toEqual(["turn:turn-2", "turn:turn-9"]);
    expect(keysOf({ items: [interrupted], stopped: STOPPED })).toEqual(["turn:turn-9"]);
    expect(keysOf({ items: [interrupted], reply: REPLY, stopped: STOPPED })).toEqual([
      "turn:turn-9",
    ]);
  });

  it("the message of a reply that asks shows once while the reply ends", () => {
    const asks = {
      ...turnItem(2),
      entry: { kind: "decision-requested", athleteText: "How far?" },
    } as unknown as TimelinePageItem;
    expect(keysOf({ items: [turnItem(1), asks], reply: REPLY })).toEqual([
      "turn:turn-1",
      "turn:turn-9",
    ]);
    expect(keysOf({ items: [turnItem(1), asks] })).toEqual(["turn:turn-1", "entry:2"]);
  });

  it("the AI setup line stands where its time puts it, above or below the messages (FR-028)", () => {
    const at = (time: string) => ({
      kind: "ai" as const,
      provider: "DeepSeek",
      occurredAtMs: Date.parse(time),
      state: "connected" as const,
    });
    const source = rowSource({
      ...EMPTY_CHAT,
      link: "open",
      state: chatState({ items: [turnItem(1), turnItem(2)] }),
    });
    const keys = (time: string) =>
      chatRows(source!, MONDAY, [at(time)])
        .filter(({ kind }) => kind !== "week" && kind !== "day")
        .map(({ key }) => key);
    expect(keys("2031-05-14T07:00:00.000Z")).toEqual(["setup:ai", "turn:turn-1", "turn:turn-2"]);
    expect(keys("2031-05-14T09:00:00.000Z")).toEqual(["turn:turn-1", "turn:turn-2", "setup:ai"]);
  });

  it("a day and a week start once, and a new day starts with the first message of it", () => {
    const yesterday = { ...turnItem(1), localDay: "2031-05-11" };
    const waiting: ChatState["waiting"] = [
      { kind: "message", submissionId: "now", text: "", attachments: [], answersQuestionId: null },
    ];
    const kinds = rowsOf({ items: [yesterday], today: "2031-05-12", waiting }).map(
      ({ kind }) => kind,
    );
    expect(kinds).toEqual(["week", "day", "entry", "week", "day", "waiting"]);
    expect(rowsOf({ items: [yesterday], today: "2031-05-12" })).toHaveLength(3);
  });
});

describe("the week of a day", () => {
  const plan = planOf({ active: { name: "Base", weeks: 4, start: "2031-05-14" } });

  it.each([
    [20310512, "before", 20310512, 20310513],
    [20310514, { week: 1, name: "Base" }, 20310514, 20310520],
    [20310610, { week: 4, name: "Base" }, 20310604, 20310610],
    [20310611, "none", 20310611, 20310615],
  ] as const)("%i", (day, expected, start, end) => {
    expect(weekOf(day, plan, MONDAY)).toEqual({ plan: expected, start, end });
  });

  it("says only the dates when the Plan could not be read", () => {
    expect(weekOf(20310514, null, MONDAY)).toMatchObject({ plan: "unread", start: 20310512 });
  });
});

const UNREAD_QUEUE = "Some messages couldn’t be loaded yet and may be waiting to send.";
const UNREAD_CARDS = "Some cards couldn’t be loaded yet and may be waiting for you.";

describe("the window", () => {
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

  const show = (values: Partial<ChatState> = {}) => act(() => chat.show(chatState(values)));
  const message = (id: string): ChatState["waiting"][number] => ({
    kind: "message",
    submissionId: id,
    text: `Text ${id}`,
    attachments: [],
    answersQuestionId: null,
  });

  it("an unread queue does not look like nothing waits, and the text goes when it is read", async () => {
    await show({ reply: REPLY, unread: ["queue"] });
    const frame = () => screen.getByRole("region", { name: /^Queued messages/u });
    expect(within(frame()).getByRole("status").textContent).toBe(UNREAD_QUEUE);
    expect(frame().getAttribute("aria-label")).toBe("Queued messages");
    await show({ reply: REPLY, unread: ["queue"], waiting: [message("a")] });
    expect(within(frame()).getByText("Text a")).toBeTruthy();
    expect(within(frame()).getByRole("button", { name: "Remove queued message 1" })).toBeTruthy();
    await show({ reply: REPLY, waiting: [message("a"), message("b")] });
    expect(screen.queryByText(UNREAD_QUEUE)).toBeNull();
    expect(frame().getAttribute("aria-label")).toBe("Queued messages, 2");
    expect(within(frame()).getByRole("status").textContent).toBe("Sends after this reply.");
    await show({ reply: REPLY });
    expect(screen.queryByRole("region", { name: /^Queued messages/u })).toBeNull();
  });

  it("the waiting line says when it could not check all cards", async () => {
    const line = () => screen.queryByRole("region", { name: "Waiting for you" });
    const waitingCards: ChatState["waitingCards"] = [{ seq: 1, card: "question" }];
    await show();
    expect(line()).toBeNull();
    await show({ unread: ["waiting-cards"] });
    expect(line()?.textContent).toBe(UNREAD_CARDS);
    await show({ unread: ["waiting-cards"], waitingCards });
    expect(line()?.textContent).toBe(UNREAD_CARDS);
    await show({ waitingCards });
    expect(line()?.textContent).toBe("1 waiting·Review");
  });

  it("the conversation says that it opens, that it could not open, and that the app must restart", async () => {
    const log = screen.getByRole("log", { name: "Coach conversation" });
    expect(log.textContent).toBe("Loading chat…");
    const link = (next: "failed" | "wrong-version") =>
      act(() => useEnduragentStore.getState().showCoachChat({ link: next }));
    link("failed");
    expect(log.textContent).toBe("Couldn’t load earlier messages.Try again");
    link("wrong-version");
    expect(log.textContent).toBe("Chat couldn’t start. Quit and reopen Enduragent.");
    await show();
    expect(log.textContent).toContain("Try asking");
  });

  it("a saved entry with no Coach text shows nothing in its place", async () => {
    await show({ items: [turnItem(1, { coachText: "" })] });
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });

  it("a reply that is not saved yet keeps its whole text in the conversation", async () => {
    await show({
      stopped: { ...STOPPED, text: "**All** of it", reason: "not-saved" },
      sending: { kind: "no-ai" },
    });
    expect(screen.getByRole("log").textContent).toContain("How far?");
    expect(screen.getByText("All").tagName).toBe("STRONG");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Retry" }).disabled).toBe(false);
  });

  it("a list marker with no text yet does not show in a running reply", async () => {
    await show({ reply: { ...REPLY, text: "- Coffee stop\n-" } });
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("list").parentElement?.textContent).toBe("Coffee stop");
    await show({ reply: { ...REPLY, text: "-" } });
    expect(screen.getByRole("log").textContent).toContain("Coach is replying…");
  });

  it("a finished reply keeps its message, its text, its day and the focus in place (FR-028)", async () => {
    const coachText = "Ride [the guide](https://example.test/guide) easy.";
    const yesterday = { ...turnItem(1), localDay: "2031-05-13" };
    await show({ items: [yesterday], reply: { ...REPLY, text: coachText } });
    const log = screen.getByRole("log");
    const asked = within(log).getByText("How far?");
    const link = within(log).getByRole("link", { name: "the guide" });
    const today = within(log).getByText(/^Today/u);
    link.focus();
    const added: string[] = [];
    const watcher = new MutationObserver((records) => {
      for (const { addedNodes } of records)
        for (const node of addedNodes) added.push(node.textContent ?? "");
    });
    watcher.observe(log, { childList: true, subtree: true });
    const saved = turnItem(2, { athleteText: "How far?", coachText });
    const entry = { ...saved.entry, turnId: REPLY.turnId } as TimelinePageItem["entry"];
    await show({ items: [yesterday, { ...saved, entry }] });
    watcher.disconnect();
    expect(log.querySelector("[data-chat-reply]")).toBeNull();
    expect(within(log).getByText("How far?")).toBe(asked);
    expect(within(log).getByRole("link", { name: "the guide" })).toBe(link);
    expect(within(log).getByText(/^Today/u)).toBe(today);
    expect(document.activeElement).toBe(link);
    expect(added).toEqual([]);
  });

  const watchLog = () => {
    const log = screen.getByRole("log");
    const added: string[] = [];
    const watcher = new MutationObserver((records) => {
      for (const { addedNodes } of records)
        for (const node of addedNodes) added.push(node.textContent ?? "");
    });
    watcher.observe(log, { childList: true, subtree: true });
    return {
      added: () => {
        for (const { addedNodes } of watcher.takeRecords())
          for (const node of addedNodes) added.push(node.textContent ?? "");
        return added;
      },
    };
  };
  const asked = () => within(screen.getByRole("log")).getByText("How far?");
  const waitsAgain: ChatState["waiting"] = [
    {
      kind: "message",
      submissionId: "one",
      text: "How far?",
      attachments: [],
      answersQuestionId: null,
    },
  ];
  const savedReply = (seq: number, values: object = {}): TimelinePageItem => {
    const item = turnItem(seq, { athleteText: "How far?", coachText: "Two hours." });
    return {
      ...item,
      entry: { ...item.entry, turnId: REPLY.turnId, ...values } as TimelinePageItem["entry"],
    };
  };

  it("a sent message stays the same message while the Coach replies and when the reply is saved (WCAG 4.1.3)", async () => {
    await show({ items: [turnItem(1)], waiting: waitsAgain });
    const message = asked();
    const log = watchLog();
    await show({ items: [turnItem(1)], reply: REPLY });
    expect(asked()).toBe(message);
    await show({ items: [turnItem(1), savedReply(2)] });
    expect(asked()).toBe(message);
    expect(log.added().filter((text) => text.includes("How far?"))).toEqual([]);
  });

  it("Retry keeps the message and its day in place and takes the stopped part away (FR-006)", async () => {
    const interrupted = savedReply(2, { coachText: "Partly", delivery: "interrupted" });
    await show({ items: [turnItem(1), interrupted], stopped: STOPPED });
    const message = asked();
    const today = within(screen.getByRole("log")).getByText(/^Today/u);
    const log = watchLog();
    await show({ items: [turnItem(1), interrupted], waiting: waitsAgain });
    expect(asked()).toBe(message);
    expect(screen.getByRole("log").textContent).not.toContain("Partly");
    expect(screen.getByRole("log").textContent).toContain("Sent");
    await show({ items: [turnItem(1), interrupted], reply: REPLY });
    expect(asked()).toBe(message);
    const retried = savedReply(2, { coachText: "Partly", delivery: "retried" });
    await show({ items: [turnItem(1), retried, savedReply(3)] });
    expect(asked()).toBe(message);
    expect(within(screen.getByRole("log")).getByText(/^Today/u)).toBe(today);
    expect(log.added().filter((text) => /How far\?|Today|Partly/u.test(text))).toEqual([]);
  });

  it("an earlier page that fails to load says so, and Try again loads it", async () => {
    await show({ items: [turnItem(5)], reachedStart: false });
    const asked: number[] = [];
    chat.answerPages(async () => {
      asked.push(asked.length);
      return asked.length === 1
        ? { schemaVersion: 1, status: "restart-required" }
        : {
            schemaVersion: 1,
            status: "page",
            items: [turnItem(1)],
            reachedStart: true,
            reachedEnd: false,
          };
    });
    await act(async () => useEnduragentStore.getState().coachChatActions?.loadOlder());
    const log = screen.getByRole("log");
    expect(within(log).getByText("Couldn’t load earlier messages.")).toBeTruthy();
    await act(async () => within(log).getByRole("button", { name: "Try again" }).click());
    expect(asked).toHaveLength(2);
    expect(within(log).queryByText("Couldn’t load earlier messages.")).toBeNull();
    expect(within(log).getByText("Start of your conversation with your coach")).toBeTruthy();
  });

  it("a reply that asks a question keeps the message in place when the question shows", async () => {
    const asks = {
      seq: 2,
      localDay: "2031-05-14",
      entry: {
        kind: "decision-requested",
        recordedAt: "2031-05-14T08:01:00.000Z",
        athleteText: "How far?",
        decision: {
          status: "unanswered",
          decisionId: "q1",
          chatId: "desktop",
          messageId: "one",
          question: "Which ride?",
          options: [
            {
              id: "a",
              label: "Long",
              description: "Long.",
              recommended: true,
              consequence: "Long.",
            },
            {
              id: "b",
              label: "Short",
              description: "Short.",
              recommended: false,
              consequence: "Short.",
            },
          ],
        },
      },
    } as TimelinePageItem;
    await show({ items: [turnItem(1), asks], reply: REPLY });
    const message = asked();
    const log = watchLog();
    await show({
      items: [turnItem(1), asks],
      question: { questionId: "q1", entrySeq: 2, answer: "open", optionId: null },
    });
    expect(screen.getByRole("region", { name: "Which ride?" })).toBeTruthy();
    expect(asked()).toBe(message);
    expect(log.added().filter((text) => text.includes("How far?"))).toEqual([]);
  });

  it("an ended sign-in with a provider that is not read yet shows no sentence with a gap", async () => {
    await show({ stopped: { ...STOPPED, reason: "subscription-signed-out" } });
    expect(screen.getByText("The coach couldn’t respond.")).toBeTruthy();
  });
});
