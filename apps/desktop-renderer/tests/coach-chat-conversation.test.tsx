import type {
  ChatPlan,
  ChatState,
  RunningReply,
  StoppedReply,
  TimelinePageItem,
} from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { chatRows, weekOf } from "../src/coach-chat/rows";
import { chatState, turnItem } from "./coach-chat-harness";

const MONDAY = 1;
const rowsOf = (values: Partial<ChatState>, sending: Parameters<typeof chatRows>[1] = []) =>
  chatRows(chatState(values), sending, MONDAY);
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

  it("a day and a week start once, and a new day starts with the first message of it", () => {
    const yesterday = { ...turnItem(1), localDay: "2031-05-11" };
    const sending = [{ submissionId: "now", text: "Hi", files: [] }];
    const kinds = rowsOf({ items: [yesterday], today: "2031-05-12" }, sending).map(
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
