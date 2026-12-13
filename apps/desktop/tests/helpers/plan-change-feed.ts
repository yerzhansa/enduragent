import type { Page } from "@playwright/test";
import type { ChatPlan, ChatState, PlanChangeModel } from "@enduragent/coach-contract";
import { rpcReply, type ChatRpcRequest } from "./hidden-chat-app.js";
import { turnItem, type NewChatFeed } from "./new-chat-feed.js";

export const PLAN_ID = "01J00000000000000000000PAN";
export const CHANGE_ID = "01J00000000000000000000CHG";
export const ASK = "Wednesdays at most 30 minutes please";
export const REPLY = "I can do that. Your Plan stays as it is until you apply it.";

const ride = (id: string, date: string, minutes: number, name = "Endurance ride") => ({
  id,
  name,
  kind: "endurance" as const,
  date,
  minutes,
  pinned: false,
  guidance: "Steady",
  power: null,
});

export const CHANGE: PlanChangeModel = {
  changeId: CHANGE_ID,
  planId: PLAN_ID,
  baseRevisionNumber: 1,
  status: "pending",
  title: "Limit weekday duration",
  intent: { kind: "weekday-duration", day: 3, minutes: 30 },
  diff: [
    { workoutId: "w1", before: ride("w1", "1998-09-02", 100), after: ride("w1", "1998-09-02", 30) },
    { workoutId: "w2", before: ride("w2", "1998-09-09", 110), after: ride("w2", "1998-09-09", 30) },
  ],
  totals: {
    before: {
      plan: 600,
      weeks: [
        { number: 1, minutes: 200 },
        { number: 2, minutes: 200 },
        { number: 3, minutes: 200 },
      ],
    },
    after: {
      plan: 450,
      weeks: [
        { number: 1, minutes: 200 },
        { number: 2, minutes: 130 },
        { number: 3, minutes: 120 },
      ],
    },
  },
  supersedes: null,
  supersededBy: null,
  resultRevisionNumber: null,
  undo: null,
  confidence: "Moderate confidence",
  premises: [],
};

export const ONE_RIDE: PlanChangeModel = {
  ...CHANGE,
  title: "Shorter Friday",
  diff: [
    {
      workoutId: "w3",
      before: ride("w3", "1998-08-28", 45, "Easy ride"),
      after: ride("w3", "1998-08-28", 30, "Easy ride"),
    },
  ],
};

export function plan(values: Partial<ChatPlan> = {}): ChatPlan {
  return {
    calendarConnected: false,
    changesPaused: null,
    creation: null,
    active: {
      planId: PLAN_ID,
      version: 3,
      name: "General fitness",
      start: "1998-08-24",
      end: "1998-09-20",
      weeks: 4,
      status: "active",
      closeReason: null,
      closedAt: null,
      activatedAt: "1998-08-20",
      creationId: null,
      calendar: { status: "not-connected", window: null, currentThrough: null, error: null },
      todayChoice: null,
    },
    pending: [],
    decided: [],
    ...values,
  };
}

export const withCard = (
  change: PlanChangeModel,
  values: Partial<ChatPlan> = {},
): Partial<ChatState> => ({
  items: [turnItem(1, ASK, REPLY), turnItem(2, "Thanks", "You are welcome.")],
  plan: plan({ pending: [change], ...values }),
  planPlaces: [{ changeId: change.changeId, afterSeq: 1 }],
  waitingCards: [{ seq: null, card: "plan-change" }],
});

const short = ({
  name,
  kind,
  date,
  minutes,
}: NonNullable<PlanChangeModel["diff"][number]["before"]>) => ({
  name,
  kind,
  date,
  minutes,
});

export const card = (page: Page, name = CHANGE.title) => page.getByRole("region", { name });

export function applying(feed: NewChatFeed, requests: ChatRpcRequest[]) {
  return async (request: ChatRpcRequest) => {
    if (request.method !== "plan_change.apply") return undefined;
    requests.push(request);
    const applied = { ...CHANGE, status: "applied" as const, undo: { eligible: true as const } };
    feed.show({
      plan: plan({
        decided: [
          {
            changeId: CHANGE_ID,
            status: "applied",
            title: applied.title,
            intent: applied.intent,
            resultRevisionNumber: 2,
            undo: { eligible: true },
            changedWorkouts: 2,
            shortDiff: applied.diff.map(({ before, after }) => ({
              before: before && short(before),
              after: after && short(after),
            })),
            eventSource: null,
          },
        ],
      }),
      waitingCards: [],
    });
    return rpcReply({
      status: "applied",
      changeId: CHANGE_ID,
      revisionNumber: 2,
      version: 4,
      intervals: { status: "not-connected" },
    });
  };
}
