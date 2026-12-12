import { describe, expect, it } from "vitest";
import { ChatPlanSchema, type PlanChangeModel } from "@enduragent/coach-contract";
import { chatPlan } from "../src/desktop-chat/plan.js";
import {
  changeIdAt,
  changeOfEveryWorkout,
  NO_PLAN,
  planChange,
} from "./helpers/desktop-chat-ports.js";

const ID = changeIdAt("1998-03-03T08:30:00Z");
const whole = changeOfEveryWorkout(ID);
const [row] = whole.diff;
if (row?.before == null || row.after === null) throw new Error("The change has no workout.");
const { before, after } = row;

const decidedOf = (change: PlanChangeModel) => {
  const plan = chatPlan({ ...NO_PLAN, changes: [change] });
  expect(ChatPlanSchema.parse(plan)).toEqual(plan);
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

  it("a decided change of many workouts is one line, with how many it changed", () => {
    const { title, intent, undo } = whole;
    const receipt = { kind: "life-happened-undone", date: "1998-03-03" } as const;
    expect(decidedOf({ ...whole, receipt })).toEqual({
      changeId: ID,
      status: "applied",
      title,
      intent,
      resultRevisionNumber: null,
      undo,
      receipt,
      changedWorkouts: 72,
      shortDiff: [],
      eventSource: null,
    });
  });

  it("a decided change of one workout has its name, day and minutes, and says if it kept an edit", () => {
    const { name, kind, date } = before;
    const keptEdit = {
      planWorkoutId: "workout-0",
      basis: "a".repeat(64),
      edit: "moved",
      editedAt: null,
      updated: false,
    } as const;
    for (const edit of [undefined, keptEdit]) {
      const diff = [{ ...row, ...(edit === undefined ? {} : { keptEdit: edit }) }];
      expect(decidedOf({ ...whole, diff })?.shortDiff).toEqual([
        {
          before: { name, kind, date, minutes: 60 },
          after: { name, kind, date, minutes: 45 },
          keptEdit: edit !== undefined,
        },
      ]);
    }
  });

  it("a decided change of another race has its race and its source, so the window can list the other races", () => {
    const race = { ...after, kind: "event", content: undefined, supportingEventId: "event-1" };
    const { content: _content, ...event } = race;
    const eventSource = {
      providerId: "provider-1",
      sourceRevision: "b".repeat(64),
      name: "Hill race",
      date: "1998-03-21",
      category: "RACE_B",
    } as const;
    const change = {
      ...planChange(ID, "applied"),
      undo: { eligible: true },
      resultRevisionNumber: 2,
      diff: [...whole.diff, { workoutId: "event-1", before: null, after: event }],
      premises: [{ id: "event-source", label: "Race", source: "Calendar", value: eventSource }],
    } as PlanChangeModel;
    expect(decidedOf(change)).toMatchObject({
      resultRevisionNumber: 2,
      changedWorkouts: 73,
      shortDiff: [{ before: null, after: { supportingEventId: "event-1" }, keptEdit: false }],
      eventSource,
    });
  });
});
