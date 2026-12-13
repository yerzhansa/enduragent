import { describe, expect, it, onTestFinished } from "vitest";
import { type ChatChange, ChatPlanSchema, type PlanChangeModel } from "@enduragent/coach-contract";
import { chatWatchNotification } from "../src/daemon/chat-rpc.js";
import { chatPlan } from "../src/desktop-chat/plan.js";
import { changeIdAt, changeOfEveryWorkout, NO_PLAN } from "./helpers/desktop-chat-ports.js";
import { planWithChanges } from "./helpers/plan-with-changes.js";

const ID = changeIdAt("1998-03-03T08:30:00Z");
const whole = changeOfEveryWorkout(ID);
const [row] = whole.diff;
if (row?.before == null || row.after === null) throw new Error("The change has no workout.");
const { before, after } = row;

const decidedOf = async (content: Partial<PlanChangeModel>) => {
  const t = await planWithChanges({ lightPlanList: true });
  onTestFinished(() => t.close());
  const changeId = await t.seedCanceled(content);
  const plan = chatPlan(await t.creation["plan.list"]({}));
  expect(ChatPlanSchema.parse(plan)).toEqual(plan);
  const change: ChatChange = { kind: "plan", plan, planPlaces: [] };
  const sent = chatWatchNotification(1, { kind: "change", epoch: "e", seq: 1, change });
  expect(JSON.parse(sent).params.event.change).toStrictEqual(change);
  expect(plan.decided).toMatchObject([{ changeId, status: "cancelled" }]);
  return plan.decided[0];
};

describe("the Plan that the desktop Chat gets", () => {
  it("a waiting change is whole", () => {
    const pending = changeOfEveryWorkout(ID, "pending");
    expect(chatPlan({ ...NO_PLAN, changes: [pending] })).toMatchObject({
      pending: [pending],
      decided: [],
    });
  });

  it("a decided change of many workouts is one line, with how many it changed", async () => {
    const { title, intent } = whole;
    expect(await decidedOf({})).toEqual({
      changeId: expect.any(String),
      status: "cancelled",
      title,
      intent,
      resultRevisionNumber: null,
      undo: null,
      changedWorkouts: 72,
      shortDiff: [],
      eventSource: null,
    });
  });

  it("a decided change of one workout has its name, day and minutes, and goes out to the Chat window", async () => {
    const { name, kind, date } = before;
    expect((await decidedOf({ diff: [row] }))?.shortDiff).toEqual([
      {
        before: { name, kind, date, minutes: 60 },
        after: { name, kind, date, minutes: 45 },
      },
    ]);
  });

  it("a decided change of another race has its race and its source, so the window can list the other races", async () => {
    const { content: _content, ...workout } = after;
    const event = { ...workout, kind: "event", supportingEventId: "event-1" } as const;
    const eventSource = {
      providerId: "provider-1",
      sourceRevision: "b".repeat(64),
      name: "Hill race",
      date: "1998-03-21",
      category: "RACE_B",
    } as const;
    const decided = await decidedOf({
      diff: [...whole.diff, { workoutId: "event-1", before: null, after: event }],
      premises: [{ id: "event-source", label: "Race", source: "Calendar", value: eventSource }],
    });
    expect(decided).toMatchObject({
      changedWorkouts: 73,
      shortDiff: [{ before: null, after: { supportingEventId: "event-1" } }],
      eventSource,
    });
  });
});
